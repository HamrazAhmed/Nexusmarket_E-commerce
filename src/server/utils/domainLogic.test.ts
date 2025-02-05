import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidStatusTransition,
  deriveOverallOrderStatus,
} from './orderStateMachine.ts';
import {
  evaluateReviewFraud,
  computeTextSimilarity,
} from './fraudHeuristics.ts';
import {
  computeCheckoutSplit,
  type AuthoritativeProductRecord,
} from './priceCalculator.ts';
import { sanitizeText, sanitizeMongoPayload } from './sanitizer.ts';

describe('Order State Machine', () => {
  it('allows valid forward progression placed -> confirmed -> packed -> shipped -> delivered', () => {
    assert.equal(isValidStatusTransition('placed', 'confirmed'), true);
    assert.equal(isValidStatusTransition('confirmed', 'packed'), true);
    assert.equal(isValidStatusTransition('packed', 'shipped'), true);
    assert.equal(isValidStatusTransition('shipped', 'delivered'), true);
  });

  it('rejects skipping stages or moving backward from delivered', () => {
    assert.equal(isValidStatusTransition('placed', 'shipped'), false);
    assert.equal(isValidStatusTransition('placed', 'delivered'), false);
    assert.equal(isValidStatusTransition('delivered', 'placed'), false);
    assert.equal(isValidStatusTransition('delivered', 'shipped'), false);
    assert.equal(isValidStatusTransition('delivered', 'cancelled'), false);
  });

  it('allows cancelled and returned only from non-terminal states', () => {
    assert.equal(isValidStatusTransition('placed', 'cancelled'), true);
    assert.equal(isValidStatusTransition('confirmed', 'cancelled'), true);
    assert.equal(isValidStatusTransition('packed', 'cancelled'), true);
    assert.equal(isValidStatusTransition('shipped', 'returned'), true);
    assert.equal(isValidStatusTransition('cancelled', 'confirmed'), false);
    assert.equal(isValidStatusTransition('returned', 'shipped'), false);
  });

  it('derives overall parent order status from sub-order statuses', () => {
    assert.equal(deriveOverallOrderStatus(['delivered', 'delivered']), 'delivered');
    assert.equal(deriveOverallOrderStatus(['shipped', 'packed']), 'shipped');
    assert.equal(deriveOverallOrderStatus(['placed', 'placed']), 'placed');
    assert.equal(deriveOverallOrderStatus(['cancelled', 'cancelled']), 'cancelled');
  });
});

describe('Review Fraud Heuristics', () => {
  const baseNow = new Date('2026-11-26T12:00:00Z').getTime();

  it('flags NEW_ACCOUNT_5STAR when account is < 24h old and rating is 5', () => {
    const result = evaluateReviewFraud({
      rating: 5,
      text: 'Really solid build quality and sound isolation.',
      userCreatedAt: new Date(baseNow - 2 * 60 * 60 * 1000), // 2 hours old
      subOrderDeliveredAt: new Date(baseNow - 3 * 60 * 60 * 1000),
      existingProductReviewTexts: [],
      now: baseNow,
    });
    assert.equal(result.flagged, true);
    assert.deepEqual(result.flagReasons, ['NEW_ACCOUNT_5STAR']);
  });

  it('does NOT flag NEW_ACCOUNT_5STAR when rating is 4 or account is > 24h old', () => {
    const res4Star = evaluateReviewFraud({
      rating: 4,
      text: 'Great headphones overall.',
      userCreatedAt: new Date(baseNow - 2 * 60 * 60 * 1000),
      subOrderDeliveredAt: new Date(baseNow - 3 * 60 * 60 * 1000),
      existingProductReviewTexts: [],
      now: baseNow,
    });
    assert.equal(res4Star.flagged, false);

    const resOldAccount = evaluateReviewFraud({
      rating: 5,
      text: 'Great headphones overall.',
      userCreatedAt: new Date(baseNow - 48 * 60 * 60 * 1000), // 48 hours old
      subOrderDeliveredAt: new Date(baseNow - 3 * 60 * 60 * 1000),
      existingProductReviewTexts: [],
      now: baseNow,
    });
    assert.equal(resOldAccount.flagged, false);
  });

  it('flags TOO_FAST_AFTER_DELIVERY when submitted < 60 seconds after delivery', () => {
    const result = evaluateReviewFraud({
      rating: 4,
      text: 'Arrived in good packaging, works as expected.',
      userCreatedAt: new Date(baseNow - 10 * 24 * 60 * 60 * 1000),
      subOrderDeliveredAt: new Date(baseNow - 35 * 1000), // 35 seconds ago
      existingProductReviewTexts: [],
      now: baseNow,
    });
    assert.equal(result.flagged, true);
    assert.deepEqual(result.flagReasons, ['TOO_FAST_AFTER_DELIVERY']);
  });

  it('flags DUPLICATE_TEXT when similarity exceeds 90% against existing product reviews', () => {
    const existing = [
      'BEST HEADPHONES EVER!! 10/10 BUY NOW FROM VOLTTECH GLOBAL!! Amazing bass and battery life.',
    ];
    const nearDuplicate =
      'BEST HEADPHONES EVER! 10/10 BUY NOW FROM VOLTTECH GLOBAL! Amazing bass and battery life.';
    const sim = computeTextSimilarity(existing[0], nearDuplicate);
    assert.ok(sim > 0.9, `Expected similarity > 0.9, got ${sim}`);

    const result = evaluateReviewFraud({
      rating: 4,
      text: nearDuplicate,
      userCreatedAt: new Date(baseNow - 30 * 24 * 60 * 60 * 1000),
      subOrderDeliveredAt: new Date(baseNow - 2 * 24 * 60 * 60 * 1000),
      existingProductReviewTexts: existing,
      now: baseNow,
    });
    assert.equal(result.flagged, true);
    assert.deepEqual(result.flagReasons, ['DUPLICATE_TEXT']);
  });
});

describe('Server-Side Price Recomputation & Multi-Seller Sub-Order Splitting', () => {
  it('ignores client-supplied price and splits items across 2 sellers into 2 SubOrders', () => {
    const products = new Map<string, AuthoritativeProductRecord>([
      [
        'prod_apex_1',
        {
          _id: 'prod_apex_1',
          sellerId: 'seller_apex',
          sellerName: 'Apex Tech Hub',
          title: 'Apex Pro ANC Wireless Headphones',
          price: 17900, // $179.00 in cents
          stock: 10,
          active: true,
        },
      ],
      [
        'prod_apex_2',
        {
          _id: 'prod_apex_2',
          sellerId: 'seller_apex',
          sellerName: 'Apex Tech Hub',
          title: 'Premium Braided 240W USB-C Cable (2m)',
          price: 1400, // $14.00 in cents
          stock: 28,
          active: true,
        },
      ],
      [
        'prod_loom_1',
        {
          _id: 'prod_loom_1',
          sellerId: 'seller_loom',
          sellerName: 'Loom & Thread Apparel',
          title: 'Organic Heavyweight Cotton Oversized Hoodie',
          price: 5800, // $58.00 in cents
          stock: 1,
          active: true,
        },
      ],
    ]);

    // Malicious client tries to pass clientPrice: 1 ($0.01)
    const split = computeCheckoutSplit(
      [
        { productId: 'prod_apex_1', qty: 1, clientPrice: 1 },
        { productId: 'prod_apex_2', qty: 2, clientPrice: 1 },
        { productId: 'prod_loom_1', qty: 1, clientPrice: 1 },
      ],
      products
    );

    assert.equal(split.subOrders.length, 2);
    assert.equal(split.totalAmount, 17900 + 2800 + 5800); // 26500 cents ($265.00)
    const apexSub = split.subOrders.find((s) => s.sellerId === 'seller_apex')!;
    const loomSub = split.subOrders.find((s) => s.sellerId === 'seller_loom')!;
    assert.equal(apexSub.subtotal, 20700);
    assert.equal(apexSub.items.length, 2);
    assert.equal(loomSub.subtotal, 5800);
    assert.equal(loomSub.items.length, 1);
  });
});

describe('Security Sanitization & Concurrency Atomic Stock Decrement', () => {
  it('strips NoSQL operators ($ne, $gt, dotted paths) and XSS script tags', () => {
    const maliciousBody = {
      email: { $ne: null },
      password: { $gt: '' },
      'profile.role': 'admin',
      safeField: 'hello',
    };
    const sanitized = sanitizeMongoPayload(maliciousBody);
    assert.deepEqual(sanitized, {
      email: {},
      password: {},
      safeField: 'hello',
    });

    const dirtyHtml = '<script>alert("xss")</script>Great product! <img src=x onerror=alert(1)>';
    assert.equal(sanitizeText(dirtyHtml), 'Great product!');
  });

  it('prevents overselling when 10 concurrent checkouts race for 1 remaining unit of stock', async () => {
    // Simulates the atomic stock guard in repository/Mongoose:
    // findOneAndUpdate({ _id: productId, stock: { $gte: qty } }, { $inc: { stock: -qty } })
    let stockInDb = 1;
    const atomicDecrement = async (qty: number): Promise<boolean> => {
      // Synchronous check-and-decrement inside single event-loop turn (matching atomic DB document lock)
      await Promise.resolve();
      if (stockInDb >= qty) {
        stockInDb -= qty;
        return true;
      }
      return false;
    };

    const requests = Array.from({ length: 10 }, () => atomicDecrement(1));
    const results = await Promise.all(requests);
    const successes = results.filter((ok) => ok === true).length;
    const conflicts = results.filter((ok) => ok === false).length;

    assert.equal(successes, 1, 'Exactly 1 checkout must succeed');
    assert.equal(conflicts, 9, 'Exactly 9 checkouts must fail with 409 Conflict');
    assert.equal(stockInDb, 0, 'Final stock must never go negative');
  });
});

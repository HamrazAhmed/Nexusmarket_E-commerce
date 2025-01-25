/**
 * Server-Side Price Recomputation & Multi-Seller Sub-Order Splitter
 * (03_SYSTEM-DESIGN.md §4.2, 04_TRD.md §4.3, 05_DATABASE-SCHEMA.md §1 & §3.3-3.4)
 *
 * CRITICAL SECURITY INVARIANT:
 * - Client-supplied unit prices or totals are NEVER trusted.
 * - All monetary values are stored and computed as integers in the smallest currency unit (cents/paisa).
 * - Multi-vendor cart items are grouped by product.sellerId into independent SubOrder payloads.
 */

export interface AuthoritativeProductRecord {
  _id: string;
  sellerId: string;
  sellerName?: string;
  title: string;
  price: number; // integer cents/paisa
  stock: number;
  active: boolean;
  images?: string[];
}

export interface CartOrderRequestItem {
  productId: string;
  qty: number;
  variantLabel?: string;
  // Note: even if a malicious client sends `price` or `unitPrice`, it is ignored.
  clientPrice?: number;
}

export interface ComputedOrderLineItem {
  productId: string;
  sellerId: string;
  titleSnapshot: string;
  unitPriceSnapshot: number; // authoritative DB price
  qty: number;
  lineTotal: number;
  imageSnapshot?: string;
}

export interface ComputedSubOrderGroup {
  sellerId: string;
  sellerName?: string;
  items: ComputedOrderLineItem[];
  subtotal: number;
}

export interface ComputedCheckoutSplit {
  lineItems: ComputedOrderLineItem[];
  subOrders: ComputedSubOrderGroup[];
  totalAmount: number;
}

export function computeCheckoutSplit(
  cartItems: CartOrderRequestItem[],
  productMap: Map<string, AuthoritativeProductRecord>
): ComputedCheckoutSplit {
  if (!cartItems || cartItems.length === 0) {
    throw new Error('EMPTY_CART');
  }

  const lineItems: ComputedOrderLineItem[] = [];
  const sellerGroups = new Map<string, ComputedSubOrderGroup>();
  let totalAmount = 0;

  for (const item of cartItems) {
    if (!Number.isInteger(item.qty) || item.qty < 1) {
      throw new Error(`INVALID_QTY:${item.productId}`);
    }
    const product = productMap.get(item.productId);
    if (!product || !product.active) {
      throw new Error(`PRODUCT_NOT_FOUND:${item.productId}`);
    }

    const authoritativePrice = Math.round(product.price);
    const lineTotal = authoritativePrice * item.qty;

    const lineItem: ComputedOrderLineItem = {
      productId: product._id,
      sellerId: product.sellerId,
      titleSnapshot: product.title,
      unitPriceSnapshot: authoritativePrice,
      qty: item.qty,
      lineTotal,
      imageSnapshot: product.images?.[0],
    };

    lineItems.push(lineItem);
    totalAmount += lineTotal;

    const existingGroup = sellerGroups.get(product.sellerId);
    if (existingGroup) {
      existingGroup.items.push(lineItem);
      existingGroup.subtotal += lineTotal;
    } else {
      sellerGroups.set(product.sellerId, {
        sellerId: product.sellerId,
        sellerName: product.sellerName,
        items: [lineItem],
        subtotal: lineTotal,
      });
    }
  }

  return {
    lineItems,
    subOrders: Array.from(sellerGroups.values()),
    totalAmount,
  };
}

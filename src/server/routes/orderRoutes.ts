import { Router, type Response } from 'express';
import { db, type OrderDoc, type SubOrderDoc } from '../config/db.ts';
import {
  verifyJWT,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware.ts';
import { requireRole } from '../middleware/rbacMiddleware.ts';
import {
  isValidStatusTransition,
  deriveOverallOrderStatus,
  ORDER_STATUS_VALUES,
  type OrderStatus,
} from '../utils/orderStateMachine.ts';
import { sendSubOrderStatusEmail } from '../services/emailService.ts';

export const orderRouter = Router();
export const sellerOrderRouter = Router();

async function enrichSubOrder(so: SubOrderDoc) {
  const [seller, buyer, products] = await Promise.all([
    db.getUserById(so.sellerId),
    db.getUserById(so.buyerId),
    Promise.all(so.items.map((item) => db.getProductById(item.productId))),
  ]);
  return {
    _id: so._id,
    parentOrderId: so.parentOrderId,
    buyerId: so.buyerId,
    buyerName: buyer?.name || 'Verified Buyer',
    buyerEmail: buyer?.email || 'buyer@example.com',
    sellerId: so.sellerId,
    sellerName:
      seller?.sellerProfile?.storeName ||
      seller?.name ||
      'Verified Merchant',
    items: so.items.map((item, idx) => {
      const prod = products[idx];
      return {
        ...item,
        imageSnapshot: item.imageSnapshot || prod?.images[0] || '',
        sku: prod?.sku || `SKU-${item.productId.slice(-6).toUpperCase()}`,
      };
    }),
    subtotal: so.subtotal,
    status: so.status,
    deliveredAt: so.deliveredAt,
    statusHistory: so.statusHistory,
    createdAt: so.createdAt,
    updatedAt: so.updatedAt,
  };
}

async function enrichOrder(order: OrderDoc) {
  const rawSubOrders = await db.listSubOrders({ parentOrderId: order._id });
  const subOrders = await Promise.all(rawSubOrders.map(enrichSubOrder));

  return {
    _id: order._id,
    buyerId: order.buyerId,
    items: order.items,
    totalAmount: order.totalAmount,
    shippingAddress: order.shippingAddress,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paymentProviderRef: order.paymentProviderRef,
    overallStatus: order.overallStatus,
    subOrderIds: subOrders.map((s) => s._id),
    subOrders,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

async function syncParentOrderOverallStatus(parentOrderId: string, now: Date): Promise<void> {
  const parentOrder = await db.getOrderById(parentOrderId);
  if (!parentOrder) return;

  const siblings = await db.listSubOrders({ parentOrderId: parentOrder._id });
  const siblingStatuses = siblings.map((so) => so.status);
  const overallStatus = deriveOverallOrderStatus(siblingStatuses);

  await db.updateOrder(parentOrder._id, { overallStatus, updatedAt: now });
}

// GET /api/orders — Buyer's own order history
orderRouter.get('/', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const buyerId = req.user!.id;
  const orders = await db.listOrders({ buyerId });
  orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const myOrders = await Promise.all(orders.map(enrichOrder));

  res.status(200).json({ items: myOrders, total: myOrders.length });
});

// GET /api/orders/:id — Parent order + all SubOrders (Enforces buyer ownership!)
orderRouter.get('/:id', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const order = await db.getOrderById(req.params.id);
  if (!order) {
    res.status(404).json({ error: 'ORDER_NOT_FOUND' });
    return;
  }

  // Buyer Tenant Isolation (04_TRD.md §4.4): 403 { error: "NOT_YOUR_ORDER" }
  if (order.buyerId !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'NOT_YOUR_ORDER' });
    return;
  }

  const enriched = await enrichOrder(order);
  res.status(200).json({
    order: enriched,
    subOrders: enriched.subOrders,
  });
});

// POST /api/orders/:orderId/suborders/:subOrderId/cancel — Buyer-initiated sub-order cancellation (while placed or confirmed)
orderRouter.post(
  '/:orderId/suborders/:subOrderId/cancel',
  verifyJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const { orderId, subOrderId } = req.params;
    const order = await db.getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }

    if (order.buyerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_ORDER' });
      return;
    }

    const subOrder = await db.getSubOrderById(subOrderId);
    if (!subOrder || subOrder.parentOrderId !== orderId) {
      res.status(404).json({ error: 'SUBORDER_NOT_FOUND' });
      return;
    }

    if (subOrder.status !== 'placed' && subOrder.status !== 'confirmed') {
      res.status(400).json({
        error: 'INVALID_TRANSITION',
        from: subOrder.status,
        to: 'cancelled',
        message: 'Buyer cancellation is only allowed while sub-order is placed or confirmed.',
      });
      return;
    }

    const previousStatus = subOrder.status;
    const now = new Date();
    const updatedHistory = [
      ...subOrder.statusHistory,
      {
        status: 'cancelled' as const,
        at: now,
        actorId: req.user!.id,
      },
    ];

    const updatedSubOrder =
      (await db.updateSubOrder(subOrder._id, {
        status: 'cancelled',
        statusHistory: updatedHistory,
        updatedAt: now,
      })) || subOrder;

    // Restore atomic stock for every item in the cancelled sub-order
    for (const item of subOrder.items) {
      await db.atomicRestoreStock(item.productId, item.qty);
    }

    await syncParentOrderOverallStatus(orderId, now);

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'buyer',
      action: 'ORDER_STATUS_CHANGE',
      targetType: 'SubOrder',
      targetId: subOrder._id,
      metadata: {
        from: previousStatus,
        to: 'cancelled',
        parentOrderId: orderId,
        reason: req.body?.reason || 'Buyer cancelled sub-order prior to packing',
        stockRestored: true,
      },
    });

    const latestOrder = (await db.getOrderById(orderId)) || order;
    const enriched = await enrichOrder(latestOrder);
    res.status(200).json({
      order: enriched,
      subOrder: await enrichSubOrder(updatedSubOrder),
    });
  }
);

// POST /api/orders/:orderId/suborders/:subOrderId/return — Buyer-initiated return request (after delivered or shipped)
orderRouter.post(
  '/:orderId/suborders/:subOrderId/return',
  verifyJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const { orderId, subOrderId } = req.params;
    const order = await db.getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }

    if (order.buyerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_ORDER' });
      return;
    }

    const subOrder = await db.getSubOrderById(subOrderId);
    if (!subOrder || subOrder.parentOrderId !== orderId) {
      res.status(404).json({ error: 'SUBORDER_NOT_FOUND' });
      return;
    }

    if (subOrder.status !== 'delivered' && subOrder.status !== 'shipped') {
      res.status(400).json({
        error: 'INVALID_TRANSITION',
        from: subOrder.status,
        to: 'returned',
        message: 'Return requests are only eligible for delivered or shipped sub-orders.',
      });
      return;
    }

    const previousStatus = subOrder.status;
    const now = new Date();
    const updatedHistory = [
      ...subOrder.statusHistory,
      {
        status: 'returned' as const,
        at: now,
        actorId: req.user!.id,
      },
    ];

    const updatedSubOrder =
      (await db.updateSubOrder(subOrder._id, {
        status: 'returned',
        statusHistory: updatedHistory,
        updatedAt: now,
      })) || subOrder;

    // Restore atomic stock for returned items
    for (const item of subOrder.items) {
      await db.atomicRestoreStock(item.productId, item.qty);
    }

    await syncParentOrderOverallStatus(orderId, now);

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'buyer',
      action: 'ORDER_STATUS_CHANGE',
      targetType: 'SubOrder',
      targetId: subOrder._id,
      metadata: {
        from: previousStatus,
        to: 'returned',
        parentOrderId: orderId,
        reason: req.body?.reason || 'Buyer requested post-delivery return',
        stockRestored: true,
      },
    });

    const latestOrder = (await db.getOrderById(orderId)) || order;
    const enriched = await enrichOrder(latestOrder);
    res.status(200).json({
      order: enriched,
      subOrder: await enrichSubOrder(updatedSubOrder),
    });
  }
);

// ============================================================================
// Seller Order & Fulfillment Routes (/api/seller/orders)
// CRITICAL SECURITY INVARIANT (03_SYSTEM-DESIGN.md §3.2):
// Every query MUST filter by { sellerId: req.user.id } server-side.
// ============================================================================

// GET /api/seller/orders — Lists ONLY SubOrders where sellerId === req.user.id
sellerOrderRouter.get(
  '/',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const sellerId = req.user!.id;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';

    const mySubOrders = await db.listSubOrders({
      sellerId,
      ...(statusFilter && statusFilter !== 'all' ? { status: statusFilter as OrderStatus } : {}),
    });
    mySubOrders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const enriched = await Promise.all(
      mySubOrders.map(async (so) => {
        const [base, parent] = await Promise.all([
          enrichSubOrder(so),
          db.getOrderById(so.parentOrderId),
        ]);
        return {
          ...base,
          shippingAddress: parent?.shippingAddress,
          paymentStatus: parent?.paymentStatus || 'paid',
        };
      })
    );

    res.status(200).json({
      items: enriched,
      total: enriched.length,
    });
  }
);

// GET /api/seller/orders/:id — Single SubOrder detail scoped strictly to { _id, sellerId: req.user.id }
sellerOrderRouter.get(
  '/:id',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const subOrderId = req.params.id;
    const subOrder = await db.getSubOrderById(subOrderId);
    if (!subOrder) {
      res.status(404).json({ error: 'SUBORDER_NOT_FOUND' });
      return;
    }

    // Tenant Isolation Ownership Filter (03_SYSTEM-DESIGN.md §3.2)
    if (subOrder.sellerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_SUBORDER' });
      return;
    }

    const [base, parent] = await Promise.all([
      enrichSubOrder(subOrder),
      db.getOrderById(subOrder.parentOrderId),
    ]);
    res.status(200).json({
      subOrder: {
        ...base,
        shippingAddress: parent?.shippingAddress,
        paymentStatus: parent?.paymentStatus || 'paid',
        paymentMethod: parent?.paymentMethod || 'stripe',
      },
    });
  }
);

// PATCH /api/seller/orders/:id/status — Advances sub-order status along state machine (TRD §4.5 accepts { nextStatus })
sellerOrderRouter.patch(
  '/:id/status',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const subOrderId = req.params.id;
    const nextStatus = req.body?.nextStatus as OrderStatus | undefined;

    if (!nextStatus || !ORDER_STATUS_VALUES.includes(nextStatus)) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        fields: { nextStatus: `nextStatus must be one of: ${ORDER_STATUS_VALUES.join(', ')}` },
      });
      return;
    }

    const subOrder = await db.getSubOrderById(subOrderId);
    if (!subOrder) {
      res.status(404).json({ error: 'SUBORDER_NOT_FOUND' });
      return;
    }

    // Tenant Isolation Ownership Filter (03_SYSTEM-DESIGN.md §3.2 & 04_TRD.md §4.4)
    if (subOrder.sellerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_SUBORDER' });
      return;
    }

    const currentStatus = subOrder.status;
    if (!isValidStatusTransition(currentStatus, nextStatus)) {
      res.status(400).json({
        error: 'INVALID_TRANSITION',
        from: currentStatus,
        to: nextStatus,
      });
      return;
    }

    const now = new Date();
    const deliveredAt = nextStatus === 'delivered' ? now : subOrder.deliveredAt;
    const updatedHistory = [
      ...subOrder.statusHistory,
      {
        status: nextStatus,
        at: now,
        actorId: req.user!.id,
      },
    ];

    const updatedSubOrder =
      (await db.updateSubOrder(
        subOrderId,
        {
          status: nextStatus,
          ...(deliveredAt ? { deliveredAt } : {}),
          statusHistory: updatedHistory,
          updatedAt: now,
        },
        req.user!.id
      )) || subOrder;

    // If seller cancels or marks returned, restore atomic stock
    if (nextStatus === 'cancelled' || nextStatus === 'returned') {
      for (const item of subOrder.items) {
        await db.atomicRestoreStock(item.productId, item.qty);
      }
    }

    // Recompute parent order overallStatus from all sibling sub-orders
    await syncParentOrderOverallStatus(subOrder.parentOrderId, now);

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'seller',
      action: 'ORDER_STATUS_CHANGE',
      targetType: 'SubOrder',
      targetId: subOrder._id,
      metadata: {
        from: currentStatus,
        to: nextStatus,
        parentOrderId: subOrder.parentOrderId,
      },
    });

    if (nextStatus === 'shipped' || nextStatus === 'delivered') {
      try {
        const buyer = await db.getUserById(subOrder.buyerId);
        if (buyer) {
          await sendSubOrderStatusEmail(
            buyer.email,
            buyer.name,
            subOrder._id,
            subOrder.parentOrderId,
            nextStatus
          );
        }
      } catch (err) {
        console.error('[Email] Sub-order status email failed:', (err as Error).message);
      }
    }

    res.status(200).json({
      subOrder: await enrichSubOrder(updatedSubOrder),
    });
  }
);

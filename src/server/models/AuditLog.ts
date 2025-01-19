import mongoose, { Schema, type Document } from 'mongoose';

const SYSTEM_ACTOR_IDS = new Set(['payment_webhook', 'system', 'concurrency_test']);

function isValidActorId(val: unknown): boolean {
  if (val instanceof mongoose.Types.ObjectId) return true;
  if (typeof val === 'string') {
    return SYSTEM_ACTOR_IDS.has(val) || mongoose.Types.ObjectId.isValid(val);
  }
  return false;
}

export interface IAuditLog extends Document {
  actorId: mongoose.Types.ObjectId | string;
  actorRole: 'buyer' | 'seller' | 'admin' | 'system';
  action:
  | 'ORDER_STATUS_CHANGE'
  | 'REVIEW_APPROVED'
  | 'REVIEW_REMOVED'
  | 'SELLER_SUSPENDED'
  | 'SELLER_REINSTATED'
  | 'PRODUCT_DELETED'
  | 'PAYMENT_WEBHOOK_CONFIRMED'
  | 'PAYMENT_WEBHOOK_FAILED_STOCK_RESTORED';
  targetType: 'SubOrder' | 'Order' | 'Review' | 'User' | 'Product';
  targetId: mongoose.Types.ObjectId;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    actorId: {
      type: Schema.Types.Mixed,
      required: true,
      index: true,
      validate: {
        validator: isValidActorId,
        message: 'actorId must be a valid ObjectId or recognized system actor',
      },
    },
    actorRole: {
      type: String,
      enum: ['buyer', 'seller', 'admin', 'system'],
      required: true,
    },
    action: {
      type: String,
      enum: [
        'ORDER_STATUS_CHANGE',
        'REVIEW_APPROVED',
        'REVIEW_REMOVED',
        'SELLER_SUSPENDED',
        'SELLER_REINSTATED',
        'PRODUCT_DELETED',
        'PAYMENT_WEBHOOK_CONFIRMED',
        'PAYMENT_WEBHOOK_FAILED_STOCK_RESTORED',
      ],
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: ['SubOrder', 'Order', 'Review', 'User', 'Product'],
      required: true,
    },
    targetId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

AuditLogSchema.index({ createdAt: -1 });

export const AuditLogModel =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

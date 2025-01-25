import mongoose, { Schema, type Document } from 'mongoose';
import type { IOrderLineItem } from './Order.ts';

const SYSTEM_ACTOR_IDS = new Set(['payment_webhook', 'system', 'concurrency_test']);

function isValidActorId(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (val instanceof mongoose.Types.ObjectId) return true;
  if (typeof val === 'string') {
    return SYSTEM_ACTOR_IDS.has(val) || mongoose.Types.ObjectId.isValid(val);
  }
  return false;
}

export interface IStatusHistoryEntry {
  status:
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned';
  at: Date;
  actorId?: mongoose.Types.ObjectId | string;
}

export interface ISubOrder extends Document {
  parentOrderId: mongoose.Types.ObjectId;
  buyerId: mongoose.Types.ObjectId;
  sellerId: mongoose.Types.ObjectId;
  items: IOrderLineItem[];
  subtotal: number;
  status:
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned';
  deliveredAt?: Date;
  statusHistory: IStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const OrderLineItemSchema = new Schema<IOrderLineItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    titleSnapshot: { type: String, required: true },
    unitPriceSnapshot: { type: Number, required: true, min: 1 },
    qty: { type: Number, required: true, min: 1 },
    imageSnapshot: { type: String },
    variant: {
      name: { type: String },
      value: { type: String },
      priceModifier: { type: Number },
    },
  },
  { _id: false }
);

const SubOrderSchema = new Schema<ISubOrder>(
  {
    parentOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    items: {
      type: [OrderLineItemSchema],
      required: true,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'],
      default: 'placed',
      index: true,
    },
    deliveredAt: {
      type: Date,
    },
    statusHistory: [
      {
        status: {
          type: String,
          enum: ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'],
          required: true,
        },
        at: { type: Date, default: Date.now },
        actorId: {
          type: Schema.Types.Mixed,
          validate: {
            validator: isValidActorId,
            message: 'actorId must be a valid ObjectId or recognized system actor',
          },
        },
      },
    ],
  },
  { timestamps: true }
);

SubOrderSchema.index({ sellerId: 1, status: 1, createdAt: -1 });
SubOrderSchema.index({ buyerId: 1, status: 1, 'items.productId': 1 });

export const SubOrderModel =
  mongoose.models.SubOrder || mongoose.model<ISubOrder>('SubOrder', SubOrderSchema);

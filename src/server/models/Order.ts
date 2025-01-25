import mongoose, { Schema, type Document } from 'mongoose';

export interface IOrderLineItem {
  productId: mongoose.Types.ObjectId;
  sellerId: mongoose.Types.ObjectId;
  titleSnapshot: string;
  unitPriceSnapshot: number;
  qty: number;
  imageSnapshot?: string;
  variant?: {
    name?: string;
    value?: string;
    priceModifier?: number;
  };
}

export interface IShippingAddress {
  fullName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  country: string;
}

export interface IOrder extends Document {
  buyerId: mongoose.Types.ObjectId;
  items: IOrderLineItem[];
  totalAmount: number;
  shippingAddress: IShippingAddress;
  paymentMethod: 'stripe' | 'jazzcash' | 'easypaisa';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentProviderRef?: string;
  overallStatus:
  | 'placed'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned';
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

const ShippingAddressSchema = new Schema<IShippingAddress>(
  {
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    line1: { type: String, required: true, trim: true },
    line2: { type: String, trim: true },
    city: { type: String, required: true, trim: true },
    postalCode: { type: String, required: true, trim: true },
    country: { type: String, required: true, trim: true, maxlength: 2 },
  },
  { _id: false }
);

const OrderSchema = new Schema<IOrder>(
  {
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    items: {
      type: [OrderLineItemSchema],
      required: true,
      validate: [(v: IOrderLineItem[]) => v.length >= 1, 'Order must contain at least one item'],
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 1,
    },
    shippingAddress: {
      type: ShippingAddressSchema,
      required: true,
    },
    paymentMethod: {
      type: String,
      enum: ['stripe', 'jazzcash', 'easypaisa'],
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'paid', 'failed', 'refunded'],
      default: 'pending',
      index: true,
    },
    paymentProviderRef: {
      type: String,
      index: true,
      sparse: true,
    },
    overallStatus: {
      type: String,
      enum: ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'],
      default: 'placed',
    },
  },
  { timestamps: true }
);

OrderSchema.index({ buyerId: 1, createdAt: -1 });

export const OrderModel =
  mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);

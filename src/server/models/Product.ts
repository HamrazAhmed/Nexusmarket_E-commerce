import mongoose, { Schema, type Document } from 'mongoose';

export interface IProductVariant {
  label: string;
  name?: string;
  value: string;
  priceModifier?: number;
  stock?: number;
}

export interface IProduct extends Document {
  sellerId: mongoose.Types.ObjectId;
  sellerName?: string;
  title: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  images: string[];
  variants: IProductVariant[];
  avgRating: number;
  reviewCount: number;
  active: boolean;
  sku?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ProductSchema = new Schema<IProduct>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sellerName: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      required: true,
      maxlength: 5000,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    price: {
      type: Number,
      required: true,
      min: 1,
    },
    stock: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    images: {
      type: [String],
      validate: [(v: string[]) => v.length <= 8, 'Max 8 images per product'],
    },
    variants: [
      {
        label: { type: String, required: true, trim: true },
        name: { type: String, trim: true },
        value: { type: String, required: true, trim: true },
        priceModifier: { type: Number, default: 0 },
        stock: { type: Number, min: 0 },
      },
    ],
    avgRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    reviewCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    sku: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

ProductSchema.index({ title: 'text', description: 'text' });
ProductSchema.index({ active: 1, category: 1, price: 1 });
ProductSchema.index({ active: 1, avgRating: -1 });
ProductSchema.index({ sellerId: 1, createdAt: -1 });

export const ProductModel =
  mongoose.models.Product || mongoose.model<IProduct>('Product', ProductSchema);

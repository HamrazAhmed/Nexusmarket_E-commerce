import mongoose, { Schema, type Document } from 'mongoose';

export interface IReview extends Document {
  productId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  subOrderId: mongoose.Types.ObjectId;
  rating: number;
  text: string;
  flagged: boolean;
  flagReasons: ('NEW_ACCOUNT_5STAR' | 'TOO_FAST_AFTER_DELIVERY' | 'DUPLICATE_TEXT')[];
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new Schema<IReview>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    subOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'SubOrder',
      required: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    flagged: {
      type: Boolean,
      default: false,
      index: true,
    },
    flagReasons: {
      type: [String],
      enum: ['NEW_ACCOUNT_5STAR', 'TOO_FAST_AFTER_DELIVERY', 'DUPLICATE_TEXT'],
      default: [],
    },
  },
  { timestamps: true }
);

ReviewSchema.index({ productId: 1, userId: 1 }, { unique: true });
ReviewSchema.index({ productId: 1, createdAt: -1 });
ReviewSchema.index({ flagged: 1, createdAt: -1 });

export const ReviewModel =
  mongoose.models.Review || mongoose.model<IReview>('Review', ReviewSchema);

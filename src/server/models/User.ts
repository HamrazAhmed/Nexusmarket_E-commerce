import mongoose, { Schema, type Document } from 'mongoose';

export interface ISellerProfile {
  storeName: string;
  description?: string;
}

export interface ISavedAddress {
  _id: string;
  fullName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  country: string;
}

export interface IUser extends Document {
  email: string;
  passwordHash: string;
  name: string;
  role: 'buyer' | 'seller' | 'admin';
  suspended: boolean;
  sellerProfile?: ISellerProfile;
  savedAddresses?: ISavedAddress[];
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    role: {
      type: String,
      enum: ['buyer', 'seller', 'admin'],
      required: true,
      default: 'buyer',
      index: true,
    },
    suspended: {
      type: Boolean,
      default: false,
      index: true,
    },
    sellerProfile: {
      storeName: { type: String, trim: true, maxlength: 120 },
      description: { type: String, trim: true, maxlength: 1000 },
    },
    savedAddresses: [
      {
        _id: { type: String, required: true, trim: true },
        fullName: { type: String, required: true, trim: true, maxlength: 120 },
        phone: { type: String, required: true, trim: true, maxlength: 40 },
        line1: { type: String, required: true, trim: true, maxlength: 200 },
        line2: { type: String, trim: true, maxlength: 200 },
        city: { type: String, required: true, trim: true, maxlength: 100 },
        postalCode: { type: String, required: true, trim: true, maxlength: 30 },
        country: { type: String, required: true, trim: true, maxlength: 40 },
      },
    ],
  },
  { timestamps: true }
);

export const UserModel =
  mongoose.models.User || mongoose.model<IUser>('User', UserSchema);

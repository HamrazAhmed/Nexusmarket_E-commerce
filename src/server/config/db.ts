import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { UserModel } from '../models/User.ts';
import { ProductModel } from '../models/Product.ts';
import { OrderModel } from '../models/Order.ts';
import { SubOrderModel } from '../models/SubOrder.ts';
import { ReviewModel } from '../models/Review.ts';
import { AuditLogModel } from '../models/AuditLog.ts';
import type { OrderStatus } from '../utils/orderStateMachine.ts';
import type { FraudReason } from '../utils/fraudHeuristics.ts';

/**
 * Unified Database Repository Layer (03_SYSTEM-DESIGN.md & 05_DATABASE-SCHEMA.md)
 *
 * Connects to MongoDB via Mongoose when MONGO_URI is provided.
 * When MONGO_URI is unset (such as in zero-config preview environments), it operates
 * against an authoritative in-memory collection engine pre-seeded with realistic
 * NexusMarket accounts, products, orders, sub-orders, and flagged reviews while
 * enforcing the exact same Mongoose schema invariants:
 * - Atomic stock decrement: findOneAndUpdate({ _id, stock: { $gte: qty } }, { $inc: { stock: -qty } })
 * - Seller ownership filters: { _id, sellerId: req.user.id }
 * - Integer monetary storage in cents/paisa
 */

export interface UserDoc {
  _id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: 'buyer' | 'seller' | 'admin';
  suspended: boolean;
  sellerProfile?: {
    storeName: string;
    description?: string;
  };
  savedAddresses?: ShippingAddressDoc[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductVariantDoc {
  label: string;
  name?: string;
  value: string;
  priceModifier?: number;
  stock?: number;
}

export interface ProductDoc {
  _id: string;
  sellerId: string;
  sellerName?: string;
  title: string;
  description: string;
  category: string;
  price: number; // integer cents
  stock: number;
  images: string[];
  variants: ProductVariantDoc[];
  avgRating: number;
  reviewCount: number;
  active: boolean;
  sku?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderLineItemDoc {
  productId: string;
  sellerId: string;
  titleSnapshot: string;
  unitPriceSnapshot: number;
  qty: number;
  imageSnapshot?: string;
  variant?: {
    name: string;
    value: string;
    priceModifier?: number;
  };
}

export interface ShippingAddressDoc {
  _id?: string;
  fullName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  country: string;
}

export interface OrderDoc {
  _id: string;
  buyerId: string;
  items: OrderLineItemDoc[];
  totalAmount: number;
  shippingAddress: ShippingAddressDoc;
  paymentMethod: 'stripe' | 'jazzcash' | 'easypaisa';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentProviderRef?: string;
  overallStatus: OrderStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubOrderDoc {
  _id: string;
  parentOrderId: string;
  buyerId: string;
  sellerId: string;
  items: OrderLineItemDoc[];
  subtotal: number;
  status: OrderStatus;
  deliveredAt?: Date;
  statusHistory: {
    status: OrderStatus;
    at: Date;
    actorId?: string;
  }[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewDoc {
  _id: string;
  productId: string;
  userId: string;
  subOrderId: string;
  rating: number;
  text: string;
  flagged: boolean;
  flagReasons: FraudReason[];
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogDoc {
  _id: string;
  actorId: string;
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
  targetId: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

function toId(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toString' in val) {
    return (val as { toString(): string }).toString();
  }
  return '';
}

function normalizeUser(doc: any): UserDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    savedAddresses: Array.isArray(doc.savedAddresses)
      ? doc.savedAddresses.map((a: any) => ({ ...a, _id: toId(a._id) }))
      : undefined,
  };
}

function normalizeProduct(doc: any): ProductDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    sellerId: toId(doc.sellerId),
  };
}

function normalizeLineItem(item: any): OrderLineItemDoc {
  return {
    ...item,
    productId: toId(item.productId),
    sellerId: toId(item.sellerId),
  };
}

function normalizeOrder(doc: any): OrderDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    buyerId: toId(doc.buyerId),
    items: Array.isArray(doc.items) ? doc.items.map(normalizeLineItem) : [],
  };
}

function normalizeSubOrder(doc: any): SubOrderDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    parentOrderId: toId(doc.parentOrderId),
    buyerId: toId(doc.buyerId),
    sellerId: toId(doc.sellerId),
    items: Array.isArray(doc.items) ? doc.items.map(normalizeLineItem) : [],
    statusHistory: Array.isArray(doc.statusHistory)
      ? doc.statusHistory.map((h: any) => ({
          ...h,
          actorId: h.actorId !== undefined && h.actorId !== null ? toId(h.actorId) : undefined,
        }))
      : [],
  };
}

function normalizeReview(doc: any): ReviewDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    productId: toId(doc.productId),
    userId: toId(doc.userId),
    subOrderId: toId(doc.subOrderId),
  };
}

function normalizeAuditLog(doc: any): AuditLogDoc {
  return {
    ...doc,
    _id: toId(doc._id),
    actorId: toId(doc.actorId),
    targetId: toId(doc.targetId),
  };
}

class DatabaseEngine {
  public useMongoose = false;
  public users = new Map<string, UserDoc>();
  public products = new Map<string, ProductDoc>();
  public orders = new Map<string, OrderDoc>();
  public subOrders = new Map<string, SubOrderDoc>();
  public reviews = new Map<string, ReviewDoc>();
  public auditLogs = new Map<string, AuditLogDoc>();
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;

    const mongoUri = process.env.MONGO_URI?.trim();
    if (mongoUri) {
      try {
        await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
        this.useMongoose = true;
        console.log('[DB] Connected to MongoDB via MONGO_URI');
      } catch (err) {
        console.error('[DB] FATAL: Failed to connect to MongoDB via MONGO_URI:', (err as Error).message);
        throw err;
      }
    }

    await this.seedInitialData();
    this.initialized = true;
  }

  generateId(): string {
    return new mongoose.Types.ObjectId().toHexString();
  }

  private async seedInitialData(): Promise<void> {
    // Deterministic IDs so deep links and demo journeys work predictably
    const buyerHamzaId = '65f000000000000000000001';
    const buyerNewSpamId = '65f000000000000000000002';
    const sellerApexId = '65f000000000000000000011';
    const sellerLoomId = '65f000000000000000000012';
    const sellerVoltId = '65f000000000000000000013';
    const sellerShadyId = '65f000000000000000000014';
    const adminId = '65f000000000000000000099';

    const defaultPasswordHash = await bcrypt.hash('Password123!', 10);
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    const seedUsers: UserDoc[] = [
      {
        _id: buyerHamzaId,
        email: 'hamza@example.com',
        passwordHash: defaultPasswordHash,
        name: 'Hamza Tariq',
        role: 'buyer',
        suspended: false,
        savedAddresses: [
          {
            _id: '65f900000000000000000901',
            fullName: 'Hamza Tariq',
            phone: '+92 300 8472910',
            line1: 'Suite 402, Block C, Gulberg Heights',
            city: 'Lahore',
            postalCode: '54660',
            country: 'PK',
          },
        ],
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: buyerNewSpamId,
        email: 'fresh.buyer99@example.com',
        passwordHash: defaultPasswordHash,
        name: 'Zainab Malik',
        role: 'buyer',
        suspended: false,
        createdAt: twoHoursAgo, // Created < 24h ago for NEW_ACCOUNT_5STAR demo
        updatedAt: twoHoursAgo,
      },
      {
        _id: sellerApexId,
        email: 'seller@apextech.com',
        passwordHash: defaultPasswordHash,
        name: 'Marcus Vance',
        role: 'seller',
        suspended: false,
        sellerProfile: {
          storeName: 'Apex Tech Hub',
          description: 'Flagship audiophile gear, GaN power systems, and low-latency wireless electronics.',
        },
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: sellerLoomId,
        email: 'studio@loomandthread.com',
        passwordHash: defaultPasswordHash,
        name: 'Elena Rostova',
        role: 'seller',
        suspended: false,
        sellerProfile: {
          storeName: 'Loom & Thread Apparel',
          description: 'Artisanal zero-waste heavyweight cotton basics and sustainable urban streetwear.',
        },
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: sellerVoltId,
        email: 'ops@volttech.io',
        passwordHash: defaultPasswordHash,
        name: 'David Chen',
        role: 'seller',
        suspended: false,
        sellerProfile: {
          storeName: 'VoltTech Global',
          description: 'Direct-from-foundry broadcast microphones, studio monitors, and acoustic accessories.',
        },
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: sellerShadyId,
        email: 'contact@shadydeals.biz',
        passwordHash: defaultPasswordHash,
        name: 'Viktor K.',
        role: 'seller',
        suspended: false,
        sellerProfile: {
          storeName: 'ShadyDeals Ltd',
          description: 'Clearance consumer electronics and bulk accessory bundles.',
        },
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: adminId,
        email: 'admin@nexusmarket.com',
        passwordHash: defaultPasswordHash,
        name: 'Amina Siddiqui (Platform Trust)',
        role: 'admin',
        suspended: false,
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
    ];

    const prod1Id = '65f100000000000000000101';
    const prod2Id = '65f100000000000000000102';
    const prod3Id = '65f100000000000000000103';
    const prod4Id = '65f100000000000000000104';
    const prod5Id = '65f100000000000000000105';
    const prod6Id = '65f100000000000000000106';
    const prod7Id = '65f100000000000000000107';
    const prod8Id = '65f100000000000000000108';

    const seedProducts: ProductDoc[] = [
      {
        _id: prod1Id,
        sellerId: sellerApexId,
        sellerName: 'Apex Tech Hub',
        title: 'Apex Pro ANC Wireless Headphones',
        description:
          'Studio-grade active noise cancellation up to -48dB with custom 40mm beryllium drivers, 40-hour battery endurance, multipoint Bluetooth 5.4, and ultra-soft memory protein ear cushions.',
        category: 'Electronics',
        price: 17900, // $179.00
        stock: 24,
        images: [
          'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=85',
          'https://images.unsplash.com/photo-1484704849700-f032a568e944?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [
          { label: 'Color', value: 'Midnight Black' },
          { label: 'Color', value: 'Titanium Silver' },
        ],
        avgRating: 4.8,
        reviewCount: 142,
        active: true,
        sku: 'APX-904-BK',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod2Id,
        sellerId: sellerApexId,
        sellerName: 'Apex Tech Hub',
        title: 'Premium Braided 240W USB-C Cable (2m)',
        description:
          'USB-IF certified PD 3.1 Extended Power Range 240W Kevlar-braided cable with E-Marker smart chip and anodized aluminum housing.',
        category: 'Electronics',
        price: 1400, // $14.00
        stock: 28,
        images: [
          'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [
          { label: 'Color', value: 'Space Gray' },
          { label: 'Length', value: '2m' },
        ],
        avgRating: 4.9,
        reviewCount: 89,
        active: true,
        sku: 'APX-CBL-240',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod3Id,
        sellerId: sellerLoomId,
        sellerName: 'Loom & Thread Apparel',
        title: 'Organic Heavyweight Cotton Oversized Hoodie',
        description:
          '500 GSM GOTS-certified organic ring-spun French terry cotton hoodie. Double-needle reinforced seams, drop-shoulder boxy silhouette, and garment-dyed vintage charcoal finish.',
        category: 'Fashion',
        price: 5800, // $58.00
        stock: 4, // Low stock (< 5) so Seller Dashboard shows low-stock alert badge!
        images: [
          'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [
          { label: 'Size', value: 'L' },
          { label: 'Color', value: 'Vintage Charcoal' },
        ],
        avgRating: 4.7,
        reviewCount: 64,
        active: true,
        sku: 'LMT-HD-500',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod4Id,
        sellerId: sellerVoltId,
        sellerName: 'VoltTech Global',
        title: 'VoiceCraft Pro XLR Dynamic Broadcast Microphone',
        description:
          'Cardioid dynamic broadcast capsule with integrated pop shield, ultra-low self-noise preamp architecture, and all-metal shockmount.',
        category: 'Electronics',
        price: 16500, // $165.00
        stock: 15,
        images: [
          'https://images.unsplash.com/photo-1590602847861-f357a9332bbc?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [{ label: 'Mount', value: 'Boom Arm Ready' }],
        avgRating: 4.9,
        reviewCount: 53,
        active: true,
        sku: 'VLT-XLR-88',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod5Id,
        sellerId: sellerApexId,
        sellerName: 'Apex Tech Hub',
        title: 'GaN 100W Fast Multi-Port Desktop Charger',
        description:
          '4-Port Gallium Nitride power station (3x USB-C PD 3.0 + 1x USB-A QC 4+) with real-time thermal monitoring and foldable prongs.',
        category: 'Electronics',
        price: 5900, // $59.00
        stock: 3, // Low stock (< 5) for Apex Tech Hub seller dashboard
        images: [
          'https://images.unsplash.com/photo-1585338107529-13afc5f02586?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [{ label: 'Color', value: 'Midnight Slate' }],
        avgRating: 4.6,
        reviewCount: 38,
        active: true,
        sku: 'APX-GAN-100',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod6Id,
        sellerId: sellerLoomId,
        sellerName: 'Loom & Thread Apparel',
        title: 'Artisan Linen-Blend Relaxed Overshirt',
        description:
          'Breathable European flax linen and organic cotton twill overshirt with corozo nut buttons and dual chest patch pockets.',
        category: 'Fashion',
        price: 7400, // $74.00
        stock: 19,
        images: [
          'https://images.unsplash.com/photo-1596755094514-f87e34085b2c?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [
          { label: 'Size', value: 'M' },
          { label: 'Color', value: 'Sandstone' },
        ],
        avgRating: 4.8,
        reviewCount: 31,
        active: true,
        sku: 'LMT-LIN-204',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod7Id,
        sellerId: sellerVoltId,
        sellerName: 'VoltTech Global',
        title: 'TimberTone Walnut Reference Open-Back Headphones',
        description:
          'Hand-turned American black walnut earcups paired with planar magnetic transducers for holographic soundstage and mastering accuracy.',
        category: 'Electronics',
        price: 32000, // $320.00
        stock: 7,
        images: [
          'https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [{ label: 'Finish', value: 'Natural Satin Walnut' }],
        avgRating: 5.0,
        reviewCount: 27,
        active: true,
        sku: 'VLT-WNT-500',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
      {
        _id: prod8Id,
        sellerId: sellerShadyId,
        sellerName: 'ShadyDeals Ltd',
        title: 'UltraBoost Generic TWS Earbuds V9',
        description:
          'Compact wireless earbuds with LED charging case and splash resistance.',
        category: 'Electronics',
        price: 1900, // $19.00
        stock: 45,
        images: [
          'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?auto=format&fit=crop&w=900&q=85',
        ],
        variants: [{ label: 'Color', value: 'Gloss White' }],
        avgRating: 3.4,
        reviewCount: 12,
        active: true,
        sku: 'SHD-TWS-09',
        createdAt: thirtyDaysAgo,
        updatedAt: now,
      },
    ];

    // Seed Orders & SubOrders
    // Order 1: Active multi-vendor order (Apex Tech Hub: shipped, Loom & Thread: packed)
    const order1Id = '65f200000000000000000201';
    const subOrder1AId = '65f300000000000000000301';
    const subOrder1BId = '65f300000000000000000302';

    // Order 2: Delivered order for Hamza on prod1Id & prod4Id (so Hamza is eligible to review!)
    const order2Id = '65f200000000000000000202';
    const subOrder2AId = '65f300000000000000000303';
    const subOrder2BId = '65f300000000000000000304';

    // Order 3: Newly placed order for SellerApex fulfillment queue testing
    const order3Id = '65f200000000000000000203';
    const subOrder3AId = '65f300000000000000000305';

    const defaultAddress: ShippingAddressDoc = {
      fullName: 'Hamza Tariq',
      phone: '+92 300 8472910',
      line1: 'Suite 402, Block C, Gulberg Heights',
      city: 'Lahore',
      postalCode: '54660',
      country: 'PK',
    };

    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);

    const seedOrders: OrderDoc[] = [
      {
        _id: order1Id,
        buyerId: buyerHamzaId,
        items: [
          {
            productId: prod1Id,
            sellerId: sellerApexId,
            titleSnapshot: 'Apex Pro ANC Wireless Headphones',
            unitPriceSnapshot: 17900,
            qty: 1,
            imageSnapshot: seedProducts[0].images[0],
          },
          {
            productId: prod2Id,
            sellerId: sellerApexId,
            titleSnapshot: 'Premium Braided 240W USB-C Cable (2m)',
            unitPriceSnapshot: 1400,
            qty: 2,
            imageSnapshot: seedProducts[1].images[0],
          },
          {
            productId: prod3Id,
            sellerId: sellerLoomId,
            titleSnapshot: 'Organic Heavyweight Cotton Oversized Hoodie',
            unitPriceSnapshot: 5800,
            qty: 1,
            imageSnapshot: seedProducts[2].images[0],
          },
        ],
        totalAmount: 26500,
        shippingAddress: defaultAddress,
        paymentMethod: 'stripe',
        paymentStatus: 'paid',
        paymentProviderRef: 'pi_3Q9NexusMultiVendor01',
        overallStatus: 'shipped',
        createdAt: threeDaysAgo,
        updatedAt: now,
      },
      {
        _id: order2Id,
        buyerId: buyerHamzaId,
        items: [
          {
            productId: prod4Id,
            sellerId: sellerVoltId,
            titleSnapshot: 'VoiceCraft Pro XLR Dynamic Broadcast Microphone',
            unitPriceSnapshot: 16500,
            qty: 1,
            imageSnapshot: seedProducts[3].images[0],
          },
          {
            productId: prod1Id,
            sellerId: sellerApexId,
            titleSnapshot: 'Apex Pro ANC Wireless Headphones',
            unitPriceSnapshot: 17900,
            qty: 1,
            imageSnapshot: seedProducts[0].images[0],
          },
        ],
        totalAmount: 34400,
        shippingAddress: defaultAddress,
        paymentMethod: 'stripe',
        paymentStatus: 'paid',
        paymentProviderRef: 'pi_3Q8NexusDelivered02',
        overallStatus: 'delivered',
        createdAt: fiveDaysAgo,
        updatedAt: threeDaysAgo,
      },
      {
        _id: order3Id,
        buyerId: buyerHamzaId,
        items: [
          {
            productId: prod5Id,
            sellerId: sellerApexId,
            titleSnapshot: 'GaN 100W Fast Multi-Port Desktop Charger',
            unitPriceSnapshot: 5900,
            qty: 1,
            imageSnapshot: seedProducts[4].images[0],
          },
        ],
        totalAmount: 5900,
        shippingAddress: defaultAddress,
        paymentMethod: 'jazzcash',
        paymentStatus: 'paid',
        paymentProviderRef: 'jc_99482104',
        overallStatus: 'placed',
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      },
    ];

    const seedSubOrders: SubOrderDoc[] = [
      {
        _id: subOrder1AId,
        parentOrderId: order1Id,
        buyerId: buyerHamzaId,
        sellerId: sellerApexId,
        items: [seedOrders[0].items[0], seedOrders[0].items[1]],
        subtotal: 20700,
        status: 'shipped',
        statusHistory: [
          { status: 'placed', at: threeDaysAgo, actorId: buyerHamzaId },
          { status: 'confirmed', at: new Date(threeDaysAgo.getTime() + 3600000), actorId: sellerApexId },
          { status: 'packed', at: new Date(threeDaysAgo.getTime() + 7200000), actorId: sellerApexId },
          { status: 'shipped', at: new Date(threeDaysAgo.getTime() + 14400000), actorId: sellerApexId },
        ],
        createdAt: threeDaysAgo,
        updatedAt: now,
      },
      {
        _id: subOrder1BId,
        parentOrderId: order1Id,
        buyerId: buyerHamzaId,
        sellerId: sellerLoomId,
        items: [seedOrders[0].items[2]],
        subtotal: 5800,
        status: 'packed',
        statusHistory: [
          { status: 'placed', at: threeDaysAgo, actorId: buyerHamzaId },
          { status: 'confirmed', at: new Date(threeDaysAgo.getTime() + 5400000), actorId: sellerLoomId },
          { status: 'packed', at: new Date(threeDaysAgo.getTime() + 18000000), actorId: sellerLoomId },
        ],
        createdAt: threeDaysAgo,
        updatedAt: now,
      },
      {
        _id: subOrder2AId,
        parentOrderId: order2Id,
        buyerId: buyerHamzaId,
        sellerId: sellerVoltId,
        items: [seedOrders[1].items[0]],
        subtotal: 16500,
        status: 'delivered',
        deliveredAt: threeDaysAgo,
        statusHistory: [
          { status: 'placed', at: fiveDaysAgo, actorId: buyerHamzaId },
          { status: 'confirmed', at: new Date(fiveDaysAgo.getTime() + 3600000), actorId: sellerVoltId },
          { status: 'packed', at: new Date(fiveDaysAgo.getTime() + 7200000), actorId: sellerVoltId },
          { status: 'shipped', at: new Date(fiveDaysAgo.getTime() + 86400000), actorId: sellerVoltId },
          { status: 'delivered', at: threeDaysAgo, actorId: sellerVoltId },
        ],
        createdAt: fiveDaysAgo,
        updatedAt: threeDaysAgo,
      },
      {
        _id: subOrder2BId,
        parentOrderId: order2Id,
        buyerId: buyerHamzaId,
        sellerId: sellerApexId,
        items: [seedOrders[1].items[1]],
        subtotal: 17900,
        status: 'delivered',
        deliveredAt: threeDaysAgo,
        statusHistory: [
          { status: 'placed', at: fiveDaysAgo, actorId: buyerHamzaId },
          { status: 'confirmed', at: new Date(fiveDaysAgo.getTime() + 3600000), actorId: sellerApexId },
          { status: 'packed', at: new Date(fiveDaysAgo.getTime() + 7200000), actorId: sellerApexId },
          { status: 'shipped', at: new Date(fiveDaysAgo.getTime() + 86400000), actorId: sellerApexId },
          { status: 'delivered', at: threeDaysAgo, actorId: sellerApexId },
        ],
        createdAt: fiveDaysAgo,
        updatedAt: threeDaysAgo,
      },
      {
        _id: subOrder3AId,
        parentOrderId: order3Id,
        buyerId: buyerHamzaId,
        sellerId: sellerApexId,
        items: [seedOrders[2].items[0]],
        subtotal: 5900,
        status: 'placed',
        statusHistory: [{ status: 'placed', at: twoHoursAgo, actorId: buyerHamzaId }],
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      },
    ];

    // Seed Reviews (including 3 flagged reviews covering all 3 fraud heuristics for Admin Moderation Queue!)
    const rev1Id = '65f400000000000000000401';
    const rev2Id = '65f400000000000000000402';
    const rev3Id = '65f400000000000000000403';
    const rev4Id = '65f400000000000000000404';

    const seedReviews: ReviewDoc[] = [
      {
        _id: rev1Id,
        productId: prod2Id,
        userId: buyerHamzaId,
        subOrderId: subOrder2BId,
        rating: 5,
        text: 'Rock-solid 240W cable. Charges my 16-inch workstation at full speed without warming up.',
        flagged: false,
        flagReasons: [],
        createdAt: threeDaysAgo,
        updatedAt: threeDaysAgo,
      },
      {
        _id: rev2Id,
        productId: prod1Id,
        userId: buyerNewSpamId,
        subOrderId: subOrder2BId,
        rating: 5,
        text: '10/10 BEST HEADPHONES ON EARTH!! BUY IMMEDIATELY FROM APEX TECH HUB!! FIVE STARS!!',
        flagged: true,
        flagReasons: ['NEW_ACCOUNT_5STAR', 'TOO_FAST_AFTER_DELIVERY'],
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      },
      {
        _id: rev3Id,
        productId: prod8Id,
        userId: buyerNewSpamId,
        subOrderId: subOrder2AId,
        rating: 5,
        text: 'Amazing sound quality and battery life, totally authentic luxury earbuds at a bargain price!',
        flagged: true,
        flagReasons: ['DUPLICATE_TEXT', 'NEW_ACCOUNT_5STAR'],
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      },
      {
        _id: rev4Id,
        productId: prod4Id,
        userId: buyerNewSpamId,
        subOrderId: subOrder2AId,
        rating: 5,
        text: 'Unbelievable microphone clarity! Submitted 14 seconds after courier scan. Must buy!',
        flagged: true,
        flagReasons: ['TOO_FAST_AFTER_DELIVERY'],
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      },
    ];

    const seedAudits: AuditLogDoc[] = [
      {
        _id: '65f500000000000000000501',
        actorId: sellerApexId,
        actorRole: 'seller',
        action: 'ORDER_STATUS_CHANGE',
        targetType: 'SubOrder',
        targetId: subOrder1AId,
        metadata: { from: 'packed', to: 'shipped', carrier: 'DHL Express Direct' },
        createdAt: new Date(now.getTime() - 3600 * 1000),
      },
      {
        _id: '65f500000000000000000502',
        actorId: adminId,
        actorRole: 'admin',
        action: 'REVIEW_APPROVED',
        targetType: 'Review',
        targetId: rev1Id,
        metadata: { note: 'Verified buyer delivery timestamp matches courier POD' },
        createdAt: new Date(now.getTime() - 7200 * 1000),
      },
    ];

    if (this.useMongoose) {
      const count = await UserModel.countDocuments();
      if (count === 0) {
        await UserModel.insertMany(seedUsers);
        await ProductModel.insertMany(seedProducts);
        await OrderModel.insertMany(seedOrders);
        await SubOrderModel.insertMany(seedSubOrders);
        await ReviewModel.insertMany(seedReviews);
        await AuditLogModel.insertMany(seedAudits);
      }
      return;
    }

    for (const u of seedUsers) this.users.set(u._id, u);
    for (const p of seedProducts) this.products.set(p._id, p);
    for (const o of seedOrders) this.orders.set(o._id, o);
    for (const so of seedSubOrders) this.subOrders.set(so._id, so);
    for (const r of seedReviews) this.reviews.set(r._id, r);
    for (const a of seedAudits) this.auditLogs.set(a._id, a);
  }

  // ==================== USER REPOSITORY ====================

  async getUserById(id: string): Promise<UserDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await UserModel.findById(id).select('+passwordHash').lean();
      return doc ? normalizeUser(doc) : null;
    }
    return this.users.get(id) ?? null;
  }

  async getUserByEmail(email: string): Promise<UserDoc | null> {
    const normalized = email.trim().toLowerCase();
    if (this.useMongoose) {
      const doc = await UserModel.findOne({ email: normalized }).select('+passwordHash').lean();
      return doc ? normalizeUser(doc) : null;
    }
    return Array.from(this.users.values()).find((u) => u.email === normalized) ?? null;
  }

  async listUsers(filter?: { role?: UserDoc['role'] }): Promise<UserDoc[]> {
    if (this.useMongoose) {
      const query: Record<string, unknown> = {};
      if (filter?.role) query.role = filter.role;
      const docs = await UserModel.find(query).lean();
      return docs.map(normalizeUser);
    }
    let list = Array.from(this.users.values());
    if (filter?.role) {
      list = list.filter((u) => u.role === filter.role);
    }
    return list;
  }

  async createUser(user: UserDoc): Promise<UserDoc> {
    if (this.useMongoose) {
      const created = await UserModel.create(user);
      return normalizeUser(created.toObject());
    }
    this.users.set(user._id, user);
    return user;
  }

  async updateUser(id: string, patch: Partial<UserDoc>): Promise<UserDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await UserModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' }
      )
        .select('+passwordHash')
        .lean();
      return updated ? normalizeUser(updated) : null;
    }
    const existing = this.users.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.users.set(id, updated);
    return updated;
  }

  // ==================== PRODUCT REPOSITORY ====================

  async getProductById(id: string): Promise<ProductDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await ProductModel.findById(id).lean();
      return doc ? normalizeProduct(doc) : null;
    }
    return this.products.get(id) ?? null;
  }

  async listProducts(filter?: { active?: boolean; sellerId?: string }): Promise<ProductDoc[]> {
    if (this.useMongoose) {
      const query: Record<string, unknown> = {};
      if (filter?.active !== undefined) query.active = filter.active;
      if (filter?.sellerId) {
        if (!mongoose.Types.ObjectId.isValid(filter.sellerId)) return [];
        query.sellerId = filter.sellerId;
      }
      const docs = await ProductModel.find(query).lean();
      return docs.map(normalizeProduct);
    }
    let list = Array.from(this.products.values());
    if (filter?.active !== undefined) {
      list = list.filter((p) => p.active === filter.active);
    }
    if (filter?.sellerId) {
      list = list.filter((p) => p.sellerId === filter.sellerId);
    }
    return list;
  }

  async searchCatalogProducts(params: {
    q?: string;
    category?: string;
    sellerId?: string;
    activeSellerIds: string[];
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    sort?: string;
    page: number;
    limit: number;
  }): Promise<{ items: ProductDoc[]; total: number }> {
    const {
      q,
      category,
      sellerId,
      activeSellerIds,
      minPrice,
      maxPrice,
      minRating,
      sort = 'newest',
      page,
      limit,
    } = params;

    if (this.useMongoose) {
      const query: Record<string, unknown> = {
        active: true,
        sellerId: { $in: activeSellerIds },
      };

      if (q) {
        query.$text = { $search: q };
      }

      if (
        category &&
        category.toLowerCase() !== 'all' &&
        category.toLowerCase() !== 'all categories'
      ) {
        const escaped = category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.category = new RegExp(`^${escaped}$`, 'i');
      }

      if (sellerId && sellerId.toLowerCase() !== 'all') {
        if (!mongoose.Types.ObjectId.isValid(sellerId) || !activeSellerIds.includes(sellerId)) {
          return { items: [], total: 0 };
        }
        query.sellerId = sellerId;
      }

      if (minPrice !== undefined && !Number.isNaN(minPrice)) {
        query.price = { ...(query.price as Record<string, unknown> | undefined), $gte: minPrice };
      }
      if (maxPrice !== undefined && !Number.isNaN(maxPrice)) {
        query.price = { ...(query.price as Record<string, unknown> | undefined), $lte: maxPrice };
      }
      if (minRating !== undefined && !Number.isNaN(minRating)) {
        query.avgRating = { $gte: minRating };
      }

      const sortSpec: Record<string, 1 | -1 | { $meta: 'textScore' }> =
        sort === 'price_asc'
          ? { price: 1 }
          : sort === 'price_desc'
          ? { price: -1 }
          : sort === 'rating'
          ? { avgRating: -1 }
          : q
          ? { score: { $meta: 'textScore' }, createdAt: -1 }
          : { createdAt: -1 };

      const projection = q ? { score: { $meta: 'textScore' } } : undefined;
      const [docs, total] = await Promise.all([
        ProductModel.find(query, projection)
          .sort(sortSpec)
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        ProductModel.countDocuments(query),
      ]);

      return { items: docs.map(normalizeProduct), total };
    }

    // In-memory fallback when MONGO_URI is unset
    const activeSellerSet = new Set(activeSellerIds);
    let items = Array.from(this.products.values()).filter(
      (p) => p.active && activeSellerSet.has(p.sellerId)
    );

    if (q) {
      const needle = q.toLowerCase();
      items = items.filter(
        (p) =>
          p.title.toLowerCase().includes(needle) ||
          p.description.toLowerCase().includes(needle) ||
          p.category.toLowerCase().includes(needle) ||
          (p.sku && p.sku.toLowerCase().includes(needle))
      );
    }

    if (
      category &&
      category.toLowerCase() !== 'all' &&
      category.toLowerCase() !== 'all categories'
    ) {
      items = items.filter((p) => p.category.toLowerCase() === category.toLowerCase());
    }

    if (sellerId && sellerId.toLowerCase() !== 'all') {
      items = items.filter((p) => p.sellerId === sellerId);
    }

    if (minPrice !== undefined && !Number.isNaN(minPrice)) {
      items = items.filter((p) => p.price >= minPrice);
    }
    if (maxPrice !== undefined && !Number.isNaN(maxPrice)) {
      items = items.filter((p) => p.price <= maxPrice);
    }
    if (minRating !== undefined && !Number.isNaN(minRating)) {
      items = items.filter((p) => p.avgRating >= minRating);
    }

    if (sort === 'price_asc') {
      items.sort((a, b) => a.price - b.price);
    } else if (sort === 'price_desc') {
      items.sort((a, b) => b.price - a.price);
    } else if (sort === 'rating') {
      items.sort((a, b) => b.avgRating - a.avgRating);
    } else {
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    const total = items.length;
    const start = (page - 1) * limit;
    return { items: items.slice(start, start + limit), total };
  }

  async createProduct(product: ProductDoc): Promise<ProductDoc> {
    if (this.useMongoose) {
      const created = await ProductModel.create(product);
      return normalizeProduct(created.toObject());
    }
    this.products.set(product._id, product);
    return product;
  }

  async updateProduct(
    id: string,
    patch: Partial<ProductDoc>,
    sellerIdFilter?: string
  ): Promise<ProductDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const query: Record<string, unknown> = { _id: id };
      if (sellerIdFilter) {
        if (!mongoose.Types.ObjectId.isValid(sellerIdFilter)) return null;
        query.sellerId = sellerIdFilter;
      }
      const updated = await ProductModel.findOneAndUpdate(
        query,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      return updated ? normalizeProduct(updated) : null;
    }
    const existing = this.products.get(id);
    if (!existing) return null;
    if (sellerIdFilter && existing.sellerId !== sellerIdFilter) return null;
    const updated = { ...existing, ...patch };
    this.products.set(id, updated);
    return updated;
  }

  async updateProductsBySeller(sellerId: string, patch: Partial<ProductDoc>): Promise<void> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(sellerId)) return;
      await ProductModel.updateMany({ sellerId }, { $set: patch });
      return;
    }
    for (const prod of this.products.values()) {
      if (prod.sellerId === sellerId) {
        Object.assign(prod, patch);
      }
    }
  }

  async deleteProductHard(id: string): Promise<void> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return;
      await ProductModel.deleteOne({ _id: id });
      return;
    }
    this.products.delete(id);
  }

  // ==================== ORDER REPOSITORY ====================

  async getOrderById(id: string): Promise<OrderDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await OrderModel.findById(id).lean();
      return doc ? normalizeOrder(doc) : null;
    }
    return this.orders.get(id) ?? null;
  }

  async getOrderByPaymentProviderRef(ref: string): Promise<OrderDoc | null> {
    if (this.useMongoose) {
      const doc = await OrderModel.findOne({ paymentProviderRef: ref }).lean();
      return doc ? normalizeOrder(doc) : null;
    }
    return Array.from(this.orders.values()).find((o) => o.paymentProviderRef === ref) ?? null;
  }

  async listOrders(filter?: { buyerId?: string }): Promise<OrderDoc[]> {
    if (this.useMongoose) {
      const query: Record<string, unknown> = {};
      if (filter?.buyerId) {
        if (!mongoose.Types.ObjectId.isValid(filter.buyerId)) return [];
        query.buyerId = filter.buyerId;
      }
      const docs = await OrderModel.find(query).lean();
      return docs.map(normalizeOrder);
    }
    let list = Array.from(this.orders.values());
    if (filter?.buyerId) {
      list = list.filter((o) => o.buyerId === filter.buyerId);
    }
    return list;
  }

  async countOrdersByBuyer(buyerId: string): Promise<number> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(buyerId)) return 0;
      return OrderModel.countDocuments({ buyerId });
    }
    let count = 0;
    for (const o of this.orders.values()) {
      if (o.buyerId === buyerId) count++;
    }
    return count;
  }

  async createOrder(order: OrderDoc): Promise<OrderDoc> {
    if (this.useMongoose) {
      const created = await OrderModel.create(order);
      return normalizeOrder(created.toObject());
    }
    this.orders.set(order._id, order);
    return order;
  }

  async updateOrder(id: string, patch: Partial<OrderDoc>): Promise<OrderDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await OrderModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      return updated ? normalizeOrder(updated) : null;
    }
    const existing = this.orders.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.orders.set(id, updated);
    return updated;
  }

  // ==================== SUBORDER REPOSITORY ====================

  async getSubOrderById(id: string): Promise<SubOrderDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await SubOrderModel.findById(id).lean();
      return doc ? normalizeSubOrder(doc) : null;
    }
    return this.subOrders.get(id) ?? null;
  }

  async listSubOrders(filter?: {
    parentOrderId?: string;
    sellerId?: string;
    buyerId?: string;
    status?: OrderStatus;
  }): Promise<SubOrderDoc[]> {
    if (this.useMongoose) {
      const query: Record<string, unknown> = {};
      if (filter?.parentOrderId) {
        if (!mongoose.Types.ObjectId.isValid(filter.parentOrderId)) return [];
        query.parentOrderId = filter.parentOrderId;
      }
      if (filter?.sellerId) {
        if (!mongoose.Types.ObjectId.isValid(filter.sellerId)) return [];
        query.sellerId = filter.sellerId;
      }
      if (filter?.buyerId) {
        if (!mongoose.Types.ObjectId.isValid(filter.buyerId)) return [];
        query.buyerId = filter.buyerId;
      }
      if (filter?.status) query.status = filter.status;
      const docs = await SubOrderModel.find(query).lean();
      return docs.map(normalizeSubOrder);
    }
    let list = Array.from(this.subOrders.values());
    if (filter?.parentOrderId) list = list.filter((so) => so.parentOrderId === filter.parentOrderId);
    if (filter?.sellerId) list = list.filter((so) => so.sellerId === filter.sellerId);
    if (filter?.buyerId) list = list.filter((so) => so.buyerId === filter.buyerId);
    if (filter?.status) list = list.filter((so) => so.status === filter.status);
    return list;
  }

  async findDeliveredSubOrderForProduct(
    buyerId: string,
    productId: string
  ): Promise<SubOrderDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(buyerId) || !mongoose.Types.ObjectId.isValid(productId)) {
        return null;
      }
      const doc = await SubOrderModel.findOne({
        buyerId,
        status: 'delivered',
        'items.productId': productId,
      }).lean();
      return doc ? normalizeSubOrder(doc) : null;
    }
    return (
      Array.from(this.subOrders.values()).find(
        (so) =>
          so.buyerId === buyerId &&
          so.status === 'delivered' &&
          so.items.some((i) => i.productId === productId)
      ) ?? null
    );
  }

  async createSubOrder(subOrder: SubOrderDoc): Promise<SubOrderDoc> {
    if (this.useMongoose) {
      const created = await SubOrderModel.create(subOrder);
      return normalizeSubOrder(created.toObject());
    }
    this.subOrders.set(subOrder._id, subOrder);
    return subOrder;
  }

  async updateSubOrder(
    id: string,
    patch: Partial<SubOrderDoc>,
    sellerIdFilter?: string
  ): Promise<SubOrderDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const query: Record<string, unknown> = { _id: id };
      if (sellerIdFilter) {
        if (!mongoose.Types.ObjectId.isValid(sellerIdFilter)) return null;
        query.sellerId = sellerIdFilter;
      }
      const updated = await SubOrderModel.findOneAndUpdate(
        query,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      return updated ? normalizeSubOrder(updated) : null;
    }
    const existing = this.subOrders.get(id);
    if (!existing) return null;
    if (sellerIdFilter && existing.sellerId !== sellerIdFilter) return null;
    const updated = { ...existing, ...patch };
    this.subOrders.set(id, updated);
    return updated;
  }

  // ==================== REVIEW REPOSITORY ====================

  async getReviewById(id: string): Promise<ReviewDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await ReviewModel.findById(id).lean();
      return doc ? normalizeReview(doc) : null;
    }
    return this.reviews.get(id) ?? null;
  }

  async findReviewByProductAndUser(productId: string, userId: string): Promise<ReviewDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(productId) || !mongoose.Types.ObjectId.isValid(userId)) {
        return null;
      }
      const doc = await ReviewModel.findOne({ productId, userId }).lean();
      return doc ? normalizeReview(doc) : null;
    }
    return (
      Array.from(this.reviews.values()).find(
        (r) => r.productId === productId && r.userId === userId
      ) ?? null
    );
  }

  async listReviews(filter?: { productId?: string; flagged?: boolean }): Promise<ReviewDoc[]> {
    if (this.useMongoose) {
      const query: Record<string, unknown> = {};
      if (filter?.productId) {
        if (!mongoose.Types.ObjectId.isValid(filter.productId)) return [];
        query.productId = filter.productId;
      }
      if (filter?.flagged !== undefined) query.flagged = filter.flagged;
      const docs = await ReviewModel.find(query).lean();
      return docs.map(normalizeReview);
    }
    let list = Array.from(this.reviews.values());
    if (filter?.productId) list = list.filter((r) => r.productId === filter.productId);
    if (filter?.flagged !== undefined) list = list.filter((r) => r.flagged === filter.flagged);
    return list;
  }

  async createReview(review: ReviewDoc): Promise<ReviewDoc> {
    if (this.useMongoose) {
      const created = await ReviewModel.create(review);
      return normalizeReview(created.toObject());
    }
    this.reviews.set(review._id, review);
    return review;
  }

  async updateReview(id: string, patch: Partial<ReviewDoc>): Promise<ReviewDoc | null> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await ReviewModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      return updated ? normalizeReview(updated) : null;
    }
    const existing = this.reviews.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.reviews.set(id, updated);
    return updated;
  }

  async deleteReview(id: string): Promise<void> {
    if (this.useMongoose) {
      if (!mongoose.Types.ObjectId.isValid(id)) return;
      await ReviewModel.deleteOne({ _id: id });
      return;
    }
    this.reviews.delete(id);
  }

  async listRecentAuditLogs(limit = 15): Promise<AuditLogDoc[]> {
    if (this.useMongoose) {
      const docs = await AuditLogModel.find().sort({ createdAt: -1 }).limit(limit).lean();
      return docs.map(normalizeAuditLog);
    }
    return Array.from(this.auditLogs.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }

  /**
   * Atomic Stock Decrement Pattern (03_SYSTEM-DESIGN.md §3.1)
   * Executes an atomic compare-and-decrement on a single product document:
   *   { _id: productId, active: true, stock: { $gte: qty } } -> { $inc: { stock: -qty } }
   * Returns the updated product if stock was sufficient, or null if stock < qty.
   */
  async atomicDecrementStock(productId: string, qty: number): Promise<ProductDoc | null> {
    if (this.useMongoose) {
      const updated = await ProductModel.findOneAndUpdate(
        { _id: productId, active: true, stock: { $gte: qty } },
        { $inc: { stock: -qty } },
        { returnDocument: 'after' }
      ).lean();
      return updated ? (updated as unknown as ProductDoc) : null;
    }

    const prod = this.products.get(productId);
    if (!prod || !prod.active || prod.stock < qty) {
      return null;
    }
    prod.stock -= qty;
    prod.updatedAt = new Date();
    return { ...prod };
  }

  async atomicRestoreStock(productId: string, qty: number): Promise<void> {
    if (this.useMongoose) {
      await ProductModel.updateOne({ _id: productId }, { $inc: { stock: qty } });
      return;
    }
    const prod = this.products.get(productId);
    if (prod) {
      prod.stock += qty;
      prod.updatedAt = new Date();
    }
  }

  async recordAuditLog(entry: Omit<AuditLogDoc, '_id' | 'createdAt'>): Promise<AuditLogDoc> {
    const doc: AuditLogDoc = {
      ...entry,
      _id: this.generateId(),
      createdAt: new Date(),
    };
    if (this.useMongoose) {
      const created = await AuditLogModel.create(doc);
      return normalizeAuditLog(created.toObject());
    }
    this.auditLogs.set(doc._id, doc);
    return doc;
  }

  async recomputeProductRating(productId: string): Promise<void> {
    const allReviews = await this.listReviews({ productId });
    const reviewCount = allReviews.length;
    const avgRating =
      reviewCount > 0
        ? Number(
            (
              allReviews.reduce((acc, r) => acc + r.rating, 0) / reviewCount
            ).toFixed(1)
          )
        : 0;

    if (this.useMongoose) {
      if (mongoose.Types.ObjectId.isValid(productId)) {
        await ProductModel.updateOne(
          { _id: productId },
          { $set: { reviewCount, avgRating } }
        );
      }
      return;
    }

    const prod = this.products.get(productId);
    if (prod) {
      prod.reviewCount = reviewCount;
      prod.avgRating = avgRating;
      prod.updatedAt = new Date();
    }
  }
}

export const db = new DatabaseEngine();

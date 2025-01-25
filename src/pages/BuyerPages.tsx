import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.ts';
import { useAppStore, formatMoney, type CartItem } from '../store/useAppStore.ts';
import { BuyerLayout, OrderStatusBadge } from '../components/MarketplaceLayout.tsx';
import type { OrderStatus } from '../server/utils/orderStateMachine.ts';

interface SubOrderRecord {
  _id: string;
  parentOrderId: string;
  buyerId: string;
  sellerId: string;
  sellerName: string;
  subtotal: number;
  status: OrderStatus;
  deliveredAt?: string;
  items: {
    productId: string;
    sellerId: string;
    titleSnapshot: string;
    unitPriceSnapshot: number;
    qty: number;
    imageSnapshot?: string;
    sku?: string;
    variant?: {
      name: string;
      value: string;
      priceModifier?: number;
    };
  }[];
  statusHistory: {
    status: OrderStatus;
    at: string;
  }[];
  createdAt: string;
}

interface OrderRecord {
  _id: string;
  buyerId: string;
  totalAmount: number;
  paymentMethod: 'stripe' | 'jazzcash' | 'easypaisa';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentProviderRef?: string;
  overallStatus: OrderStatus;
  shippingAddress: {
    fullName: string;
    phone: string;
    line1: string;
    line2?: string;
    city: string;
    postalCode: string;
    country: string;
  };
  subOrders: SubOrderRecord[];
  createdAt: string;
}

interface CheckoutConflictItem {
  productId: string;
  title: string;
  reason: 'PRICE_CHANGED' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK';
  previousPrice?: number;
  currentPrice?: number;
  requestedQty?: number;
  availableStock?: number;
}

// ============================================================================
// 5. MULTI-VENDOR SHOPPING CART (/cart — Matches Stitch code_607cb9df.html)
// ============================================================================
export function CartPage() {
  const {
    cartItems,
    cartSubtotal,
    cartLoading,
    cartError,
    currency,
    fetchCart,
    updateCartItem,
    removeCartItem,
    pushToast,
  } = useAppStore();
  const navigate = useNavigate();

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  // Group items by sellerId to display Package 1, Package 2, etc.
  const sellerGroups = useMemo(() => {
    const map = new Map<
      string,
      { sellerId: string; sellerName: string; items: CartItem[]; subtotal: number }
    >();
    for (const item of cartItems) {
      const existing = map.get(item.sellerId);
      if (existing) {
        existing.items.push(item);
        existing.subtotal += item.unitPrice * item.qty;
      } else {
        map.set(item.sellerId, {
          sellerId: item.sellerId,
          sellerName: item.sellerName,
          items: [item],
          subtotal: item.unitPrice * item.qty,
        });
      }
    }
    return Array.from(map.values());
  }, [cartItems]);

  // Identify any items where live seller stock is 0 or less than cart quantity
  const stockBlockedItems = useMemo(
    () => cartItems.filter((item) => item.stock === 0 || item.qty > item.stock),
    [cartItems]
  );
  const hasStockBlocker = stockBlockedItems.length > 0;

  const handleRestoreDemoMultiVendorCart = async () => {
    await api.post('/cart/clear');
    await updateCartItem('65f100000000000000000101', 1);
    await updateCartItem('65f100000000000000000102', 2);
    await updateCartItem('65f100000000000000000103', 1);
    pushToast({
      type: 'info',
      title: 'Populated Cart (2 Sellers)',
      detail: 'Loaded items from Apex Tech Hub and Loom & Thread Apparel.',
    });
  };

  const handleSimulateOutOfStockBlockerCart = async () => {
    await api.post('/cart/clear');
    // GaN 100W Charger has 3 units in stock; request 5 units to trigger the inline Out-of-Stock / Insufficient Stock blocker
    await updateCartItem('65f100000000000000000105', 5);
    await updateCartItem('65f100000000000000000103', 1);
    pushToast({
      type: 'warning',
      title: 'Out-of-Stock Blocker Active',
      detail:
        'GaN 100W Charger has 5 units in cart but only 3 in seller inventory. Checkout is blocked until resolved.',
    });
  };

  const handleEmptyCartSim = async () => {
    await api.post('/cart/clear');
    await fetchCart();
    pushToast({
      type: 'info',
      title: 'Empty Cart State Active',
      detail: 'All items cleared from Redis cart session.',
    });
  };

  const totalUnits = cartItems.reduce((acc, i) => acc + i.qty, 0);

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-6">
        {/* Simulation Bar matching Stitch screen_0879f121.png */}
        <div className="bg-[#EAEDFF] border border-indigo-200/80 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#131B2E]">
            <span className="material-symbols-outlined text-[18px] text-[#3710CC]">tune</span>
            <span>CART SIMULATION MODE:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreDemoMultiVendorCart}
              className="px-3 py-1.5 rounded-lg bg-[#3710CC] text-white text-xs font-semibold shadow-sm hover:bg-[#4F46E5] transition-colors inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px]">shopping_cart</span>
              <span>Populated Cart (2 Sellers)</span>
            </button>
            <button
              type="button"
              data-testid="simulate-oos-blocker-btn"
              onClick={handleSimulateOutOfStockBlockerCart}
              className="px-3 py-1.5 rounded-lg bg-white text-[#DC2626] hover:bg-red-50 text-xs font-semibold border border-slate-200 inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px]">error</span>
              <span>Out-of-Stock Alert State</span>
            </button>
            <button
              type="button"
              onClick={handleEmptyCartSim}
              className="px-3 py-1.5 rounded-lg bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold border border-slate-200 inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px]">remove_shopping_cart</span>
              <span>Empty Cart</span>
            </button>
          </div>
        </div>

        {/* Title Row */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="font-headline-lg text-slate-900">Shopping Cart</h1>
            <span className="px-3 py-1 rounded-full bg-[#E3DFFF] text-[#3710CC] text-xs font-bold">
              {totalUnits} items • {sellerGroups.length} Sellers
            </span>
          </div>
          <Link
            to="/products"
            className="text-xs font-semibold text-[#3710CC] hover:underline inline-flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[16px]">arrow_back</span>
            <span>Continue Shopping Catalog</span>
          </Link>
        </div>

        {/* Multi-Vendor Split Callout Banner */}
        <div className="bg-white rounded-xl p-4 border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#E3DFFF] text-[#3710CC] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">call_split</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Multi-Vendor Independent Fulfillment
                </h2>
                <span className="px-2 py-0.5 rounded bg-[#E3DFFF] text-[#3710CC] text-[10px] font-bold uppercase">
                  Splits at Checkout
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Your order contains items from {sellerGroups.length || 1} independent sellers. They
                will be packaged, invoiced, and delivered separately with individual status
                timelines.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F0FDF4] text-[#16A34A] text-xs font-semibold">
            <span className="material-symbols-outlined text-[16px]">verified_user</span>
            Unified Escrow Protected
          </span>
        </div>

        {/* Top-level Out-of-Stock Blocker Banner when any item exceeds available inventory */}
        {hasStockBlocker && (
          <div
            data-testid="cart-stock-blocker-banner"
            className="p-4 rounded-xl bg-[#FEF2F2] border border-red-300 flex flex-wrap items-center justify-between gap-4 text-xs text-[#DC2626]"
          >
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px]">report</span>
              <div>
                <p className="font-bold">
                  Inventory Conflict Detected ({stockBlockedItems.length}{' '}
                  {stockBlockedItems.length === 1 ? 'item requires' : 'items require'} adjustment)
                </p>
                <p className="text-[11px] text-red-700">
                  Checkout is locked until all cart quantities match live seller inventory. Adjust
                  or remove affected items below.
                </p>
              </div>
            </div>
          </div>
        )}

        {cartLoading ? (
          <div data-testid="cart-loading-skeleton" className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 space-y-4">
              {[1, 2].map((n) => (
                <div key={n} className="bg-white rounded-xl h-52 animate-pulse border border-slate-200/70" />
              ))}
            </div>
            <div className="lg:col-span-4 bg-white rounded-xl h-72 animate-pulse border border-slate-200/70" />
          </div>
        ) : cartError ? (
          <div
            data-testid="cart-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <h3 className="font-headline-sm text-slate-900">Cart Synchronization Failed</h3>
            <p className="text-xs font-semibold text-[#DC2626]">{cartError}</p>
            <button
              type="button"
              data-testid="cart-retry-btn"
              onClick={() => fetchCart()}
              className="px-5 py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : cartItems.length === 0 ? (
          <div className="bg-white rounded-xl p-12 text-center border border-slate-200/80 space-y-4">
            <span className="material-symbols-outlined text-5xl text-slate-300">
              shopping_bag
            </span>
            <h3 className="font-headline-md text-slate-900">Your Multi-Vendor Cart is Empty</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Add items from verified merchants or click &quot;Populated Cart (2 Sellers)&quot;
              above to preview a multi-seller split order.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleRestoreDemoMultiVendorCart}
                className="px-4 py-2.5 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
              >
                Load 2-Seller Demo Cart
              </button>
              <Link
                to="/products"
                className="px-4 py-2.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-semibold"
              >
                Browse Catalog
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left 8-Col Vendor Package Cards */}
            <div className="lg:col-span-8 space-y-6">
              {sellerGroups.map((group, idx) => (
                <div
                  key={group.sellerId}
                  className="bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs"
                >
                  {/* Package Header */}
                  <div className="bg-[#F3F4F5] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70">
                    <div className="flex items-center gap-3">
                      <span className="w-8 h-8 rounded-lg bg-[#E3DFFF] text-[#3710CC] font-bold text-xs flex items-center justify-center">
                        P{idx + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-headline-sm text-slate-900">
                            Package {idx + 1}: {group.sellerName}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white text-[#3710CC] text-[10px] font-bold">
                            ✓ Verified Merchant
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          Direct merchant dispatch • Creates dedicated SubOrder at checkout
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-[#F0FDF4] text-[#16A34A] text-xs font-semibold">
                      Free Express Shipping Qualified
                    </span>
                  </div>

                  {/* Line Items */}
                  <div className="divide-y divide-slate-100">
                    {group.items.map((item) => {
                      const isItemStockBlocked = item.stock === 0 || item.qty > item.stock;
                      return (
                        <div
                          key={`${item.productId}-${item.variant?.value || 'default'}`}
                          className={`p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${
                            isItemStockBlocked ? 'bg-red-50/40' : ''
                          }`}
                        >
                          <div className="flex items-start gap-4">
                            <Link
                              to={`/products/${item.productId}`}
                              className="w-20 h-20 rounded-lg bg-[#F3F4F5] overflow-hidden shrink-0 border border-slate-200/60"
                            >
                              <img
                                src={item.image}
                                alt={item.title}
                                className="w-full h-full object-cover"
                              />
                            </Link>
                            <div className="space-y-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                {item.category}
                              </span>
                              <Link
                                to={`/products/${item.productId}`}
                                className="font-headline-sm text-slate-900 hover:text-[#3710CC] block"
                              >
                                {item.title}
                              </Link>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span>SKU: {item.sku}</span>
                                {item.variant && (
                                  <>
                                    <span>•</span>
                                    <span className="px-2 py-0.5 rounded bg-[#E3DFFF]/60 text-[#3710CC] text-[11px] font-semibold">
                                      {item.variant.name}: {item.variant.value}
                                    </span>
                                  </>
                                )}
                                <span>•</span>
                                {item.stock > 0 ? (
                                  <span className="text-[#16A34A] font-semibold">
                                    ✓ In Stock ({item.stock} units available)
                                  </span>
                                ) : (
                                  <span className="text-[#DC2626] font-bold">
                                    ✕ Out of Stock (0 available)
                                  </span>
                                )}
                              </div>

                              {isItemStockBlocked ? (
                                <div
                                  data-testid={`cart-item-blocker-${item.productId}`}
                                  className="mt-1.5 p-2.5 rounded-lg bg-[#FEF2F2] border border-red-200 text-[11px] text-[#DC2626] flex flex-wrap items-center justify-between gap-2"
                                >
                                  <span className="font-bold">
                                    {item.stock === 0
                                      ? '⛔ Out of stock — remove this item to proceed to checkout.'
                                      : `⛔ Requested ${item.qty} units, but only ${item.stock} left in seller inventory.`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      item.stock > 0
                                        ? updateCartItem(item.productId, item.stock, item.variant)
                                        : removeCartItem(item.productId)
                                    }
                                    className="px-2.5 py-1 rounded bg-[#DC2626] text-white font-bold hover:bg-red-700"
                                  >
                                    {item.stock > 0
                                      ? `Cap Quantity to ${item.stock}`
                                      : 'Remove Item'}
                                  </button>
                                </div>
                              ) : (
                                item.stock < 5 && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-[#FFFBEB] text-[#D97706] text-[11px] font-semibold">
                                    ⚠ Only {item.stock} left in seller stock — checkout soon to
                                    secure
                                  </span>
                                )
                              )}
                            </div>
                          </div>

                          <div className="flex sm:flex-col items-center sm:items-end justify-between w-full sm:w-auto gap-3">
                            <div className="text-right">
                              <span className="font-price-display text-lg text-slate-900 block">
                                {formatMoney(item.unitPrice * item.qty, currency)}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                {formatMoney(item.unitPrice, currency)} each
                              </span>
                            </div>

                            <div className="flex items-center gap-3">
                              <div className="flex items-center border border-slate-200 rounded-lg bg-[#F8F9FA] h-8">
                                <button
                                  type="button"
                                  onClick={() =>
                                    item.qty > 1
                                      ? updateCartItem(item.productId, item.qty - 1, item.variant)
                                      : removeCartItem(item.productId)
                                  }
                                  className="px-2.5 text-slate-700 hover:text-[#3710CC] font-bold"
                                >
                                  −
                                </button>
                                <span className="px-2.5 text-xs font-bold">{item.qty}</span>
                                <button
                                  type="button"
                                  disabled={item.qty >= item.stock}
                                  onClick={() =>
                                    updateCartItem(
                                      item.productId,
                                      Math.min(item.stock, item.qty + 1),
                                      item.variant
                                    )
                                  }
                                  className="px-2.5 text-slate-700 hover:text-[#3710CC] disabled:opacity-40 font-bold"
                                >
                                  +
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => removeCartItem(item.productId)}
                                className="text-xs font-semibold text-slate-500 hover:text-[#DC2626] inline-flex items-center gap-1"
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  delete
                                </span>
                                <span>Remove</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Package Subtotal Footer */}
                  <div className="bg-[#F8F9FA] px-5 py-3 border-t border-slate-200/70 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600">
                      Sub-Package {idx + 1} Total ({group.items.length} line items):{' '}
                      <strong className="text-slate-900 text-sm">
                        {formatMoney(group.subtotal, currency)}
                      </strong>
                    </span>
                    <span className="text-slate-500">
                      Carrier: <strong>DHL Express Direct</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Right 4-Col Sticky Order Summary */}
            <aside className="lg:col-span-4 bg-white rounded-xl p-6 border border-slate-200/80 space-y-5 sticky top-24">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="font-headline-md text-slate-900">Order Summary</h2>
                <span className="text-xs font-semibold text-slate-500">{currency} Currency</span>
              </div>

              <div className="space-y-2.5 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Items Subtotal ({totalUnits} items)</span>
                  <span className="font-bold text-slate-900">
                    {formatMoney(cartSubtotal, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Multi-Vendor Split Packages</span>
                  <span className="font-semibold text-[#3710CC]">
                    {sellerGroups.length} Sub-Orders
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Estimated Shipping</span>
                  <span className="font-semibold text-[#16A34A]">Free</span>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#F3F4F5] flex items-baseline justify-between">
                <div>
                  <span className="text-sm font-bold text-slate-900 block">Total Due</span>
                  <span className="text-[11px] text-slate-500">Consolidated 1-step settlement</span>
                </div>
                <span className="font-price-display text-2xl text-[#3710CC]">
                  {formatMoney(cartSubtotal, currency)}
                </span>
              </div>

              <button
                type="button"
                data-testid="proceed-to-checkout-btn"
                disabled={hasStockBlocker}
                onClick={() => navigate('/checkout')}
                className="w-full py-3.5 px-4 rounded-xl bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-[18px]">
                  {hasStockBlocker ? 'block' : 'lock'}
                </span>
                <span>
                  {hasStockBlocker
                    ? 'Resolve Stock Conflict to Checkout'
                    : `Proceed to Multi-Vendor Checkout (${formatMoney(cartSubtotal, currency)})`}
                </span>
              </button>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                1 unified payment charge. Backend escrow engine atomically decrements inventory and
                distributes independent vendor sub-orders.
              </p>
            </aside>
          </div>
        )}
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 6. MULTI-VENDOR CHECKOUT (/checkout — Matches Stitch code_4697d936.html)
// ============================================================================
export function CheckoutPage() {
  const { cartItems, cartSubtotal, currency, fetchCart, clearLocalCart, pushToast } =
    useAppStore();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('Hamza Tariq');
  const [phone, setPhone] = useState('+92 300 8472910');
  const [line1, setLine1] = useState('Suite 402, Block C, Gulberg Heights');
  const [city, setCity] = useState('Lahore');
  const [postalCode, setPostalCode] = useState('54660');
  const [country, setCountry] = useState('PK');
  const [paymentMethod, setPaymentMethod] = useState<'stripe' | 'jazzcash' | 'easypaisa'>('stripe');
  const [submitting, setSubmitting] = useState(false);
  const [conflictReason, setConflictReason] = useState<string | null>(null);
  const [conflictItems, setConflictItems] = useState<CheckoutConflictItem[]>([]);
  const [genericError, setGenericError] = useState<string | null>(null);

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  const sellerGroups = useMemo(() => {
    const map = new Map<
      string,
      { sellerId: string; sellerName: string; items: CartItem[]; subtotal: number }
    >();
    for (const item of cartItems) {
      const existing = map.get(item.sellerId);
      if (existing) {
        existing.items.push(item);
        existing.subtotal += item.unitPrice * item.qty;
      } else {
        map.set(item.sellerId, {
          sellerId: item.sellerId,
          sellerName: item.sellerName,
          items: [item],
          subtotal: item.unitPrice * item.qty,
        });
      }
    }
    return Array.from(map.values());
  }, [cartItems]);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setConflictReason(null);
    setConflictItems([]);
    setGenericError(null);
    setSubmitting(true);
    try {
      const { data } = await api.post('/cart/checkout', {
        shippingAddress: {
          fullName,
          phone,
          line1,
          city,
          postalCode,
          country,
        },
        paymentMethod,
      });

      clearLocalCart();
      pushToast({
        type: 'info',
        title: 'Stock Locked & Payment Session Created',
        detail: `Order #${data.order._id.slice(-6)} created with paymentStatus: pending. Redirecting to ${paymentMethod.toUpperCase()} payment authorization...`,
      });
      // Redirect to real payment authorization session (TRD §4.4 paymentSessionUrl)
      navigate(data.paymentSessionUrl || `/checkout/payment/${data.order._id}`);
    } catch (err: unknown) {
      const resData = (
        err as {
          response?: {
            status?: number;
            data?: {
              error?: string;
              reason?: string;
              productId?: string;
              items?: CheckoutConflictItem[];
            };
          };
        }
      )?.response;

      if (resData?.status === 409 && resData.data) {
        const reason = resData.data.reason || 'INSUFFICIENT_STOCK';
        setConflictReason(reason);
        if (Array.isArray(resData.data.items) && resData.data.items.length > 0) {
          setConflictItems(resData.data.items);
        } else {
          const fallbackProd = cartItems.find((c) => c.productId === resData.data?.productId);
          setConflictItems([
            {
              productId: resData.data.productId || 'unknown',
              title: fallbackProd?.title || `Product ${resData.data.productId}`,
              reason:
                reason === 'PRICE_CHANGED'
                  ? 'PRICE_CHANGED'
                  : reason === 'OUT_OF_STOCK'
                  ? 'OUT_OF_STOCK'
                  : 'INSUFFICIENT_STOCK',
              previousPrice: fallbackProd?.unitPrice,
              currentPrice: fallbackProd?.unitPrice,
              requestedQty: fallbackProd?.qty || 1,
              availableStock: 0,
            },
          ]);
        }
        await fetchCart();
      } else {
        setGenericError('Could not complete checkout. Please check your shipping details.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-6">
        <div>
          <nav className="text-xs text-slate-500 mb-1">
            <Link to="/cart" className="hover:text-[#3710CC]">
              Cart
            </Link>{' '}
            / <span className="text-[#3710CC] font-semibold">Settlement Dispatch</span>
          </nav>
          <h1 className="font-headline-lg text-slate-900">
            Checkout — Consolidated Multi-Vendor Settlement
          </h1>
          <p className="text-xs text-slate-500">
            Single aggregated payment clearing to {sellerGroups.length || 1} independent merchant
            escrow accounts.
          </p>
        </div>

        {/* Specific 409 Conflict Banner branching on PRICE_CHANGED vs INSUFFICIENT_STOCK / OUT_OF_STOCK (TRD §4.4) */}
        {conflictReason && conflictItems.length > 0 && (
          <div
            data-testid="checkout-409-conflict-alert"
            className="p-5 rounded-xl bg-[#FEF2F2] border border-red-300 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-[#DC2626]">
                <span className="material-symbols-outlined text-[20px]">warning</span>
                <span>
                  {conflictReason === 'PRICE_CHANGED'
                    ? 'Price Change Detected at Checkout (HTTP 409 PRICE_CHANGED)'
                    : 'Inventory Concurrency Guard Triggered (HTTP 409 INSUFFICIENT_STOCK)'}
                </span>
              </div>
              <span className="px-2.5 py-0.5 rounded bg-red-100 text-[#DC2626] font-mono text-[11px] font-bold">
                409 CHECKOUT_CONFLICT
              </span>
            </div>

            <div className="space-y-2">
              {conflictItems.map((ci) => (
                <div
                  key={`${ci.productId}-${ci.reason}`}
                  className="p-3 rounded-lg bg-white border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">{ci.title}</p>
                    {ci.reason === 'PRICE_CHANGED' ? (
                      <p className="text-[#DC2626] mt-0.5">
                        Merchant updated unit price while in your cart:{' '}
                        <span className="line-through text-slate-500">
                          {formatMoney(ci.previousPrice || 0, currency)}
                        </span>{' '}
                        →{' '}
                        <strong className="font-bold">
                          {formatMoney(ci.currentPrice || 0, currency)}
                        </strong>
                        . Your cart has been synced to the latest price.
                      </p>
                    ) : (
                      <p className="text-[#DC2626] mt-0.5">
                        Requested <strong>{ci.requestedQty}</strong>{' '}
                        {ci.requestedQty === 1 ? 'unit' : 'units'}, but only{' '}
                        <strong>{ci.availableStock ?? 0}</strong>{' '}
                        {ci.availableStock === 1 ? 'unit remains' : 'units remain'} in live seller
                        stock.
                      </p>
                    )}
                  </div>
                  <Link
                    to="/cart"
                    className="px-3 py-1.5 rounded-lg bg-[#DC2626] text-white font-semibold hover:bg-red-700"
                  >
                    Review Updated Cart
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}

        {genericError && (
          <div className="p-4 rounded-xl bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px]">error</span>
            <span>{genericError}</span>
          </div>
        )}

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left 7-Col Shipping & Payment */}
          <div className="lg:col-span-7 space-y-6">
            {/* Section 1: Shipping Destination */}
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-[#3710CC] text-white text-xs font-bold flex items-center justify-center">
                    1
                  </span>
                  <div>
                    <h2 className="font-headline-sm text-slate-900">
                      Consolidated Shipping Destination
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Applied automatically to all sub-order courier manifests
                    </p>
                  </div>
                </div>
                <span className="material-symbols-outlined text-[#16A34A]">check_circle</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Recipient Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Contact Mobile Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Street &amp; Building Address *
                </label>
                <input
                  type="text"
                  required
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Postal / ZIP Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Country (ISO-2) *
                  </label>
                  <select
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  >
                    <option value="PK">Pakistan (PK)</option>
                    <option value="US">United States (US)</option>
                    <option value="GB">United Kingdom (GB)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section 2: Consolidated Payment Clearing */}
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-[#3710CC] text-white text-xs font-bold flex items-center justify-center">
                    2
                  </span>
                  <div>
                    <h2 className="font-headline-sm text-slate-900">
                      Consolidated Payment Clearing (Provider-Agnostic PaymentService)
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Creates pending Order + placed SubOrders, then redirects to payment gateway
                    </p>
                  </div>
                </div>
                <span className="text-xs text-[#16A34A] font-semibold">HMAC-SHA256 Verified</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('stripe')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    paymentMethod === 'stripe'
                      ? 'bg-[#E3DFFF]/50 border-[#3710CC] text-[#3710CC]'
                      : 'bg-[#F8F9FA] border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="material-symbols-outlined">credit_card</span>
                    {paymentMethod === 'stripe' && (
                      <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    )}
                  </div>
                  <p className="text-xs font-bold mt-2">Stripe Test Checkout</p>
                  <p className="text-[11px] opacity-80">Visa / Mastercard 4242</p>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentMethod('jazzcash')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    paymentMethod === 'jazzcash'
                      ? 'bg-[#E3DFFF]/50 border-[#3710CC] text-[#3710CC]'
                      : 'bg-[#F8F9FA] border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="material-symbols-outlined">account_balance_wallet</span>
                    {paymentMethod === 'jazzcash' && (
                      <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    )}
                  </div>
                  <p className="text-xs font-bold mt-2">JazzCash Wallet</p>
                  <p className="text-[11px] opacity-80">Mobile PIN Adapter</p>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentMethod('easypaisa')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    paymentMethod === 'easypaisa'
                      ? 'bg-[#E3DFFF]/50 border-[#3710CC] text-[#3710CC]'
                      : 'bg-[#F8F9FA] border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="material-symbols-outlined">smartphone</span>
                    {paymentMethod === 'easypaisa' && (
                      <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    )}
                  </div>
                  <p className="text-xs font-bold mt-2">Easypaisa Direct</p>
                  <p className="text-[11px] opacity-80">PKR Instant Escrow</p>
                </button>
              </div>
            </div>
          </div>

          {/* Right 5-Col Order Settlement Summary */}
          <div className="lg:col-span-5">
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-5 sticky top-24">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-headline-md text-slate-900">Order Settlement</h2>
                  <p className="text-xs text-slate-500">
                    {sellerGroups.length} Packages • {cartItems.length} Line Items
                  </p>
                </div>
                <Link to="/cart" className="text-xs font-semibold text-[#3710CC] hover:underline">
                  Edit Cart
                </Link>
              </div>

              <div className="space-y-3">
                {sellerGroups.map((group) => (
                  <div
                    key={group.sellerId}
                    className="p-3.5 rounded-xl bg-[#F8F9FA] border border-slate-200/70 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-[#3710CC]">
                          storefront
                        </span>
                        {group.sellerName}
                      </span>
                      <span className="text-[#16A34A] font-semibold">Free Shipping</span>
                    </div>

                    {group.items.map((item) => (
                      <div key={item.productId} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={item.image}
                            alt={item.title}
                            className="w-10 h-10 rounded bg-white object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800 truncate">
                              {item.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Qty: {item.qty}
                              {item.variant ? ` • ${item.variant.name}: ${item.variant.value}` : ''}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-slate-900 shrink-0">
                          {formatMoney(item.unitPrice * item.qty, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-slate-200/80 flex items-baseline justify-between">
                <div>
                  <span className="text-sm font-bold text-slate-900 block">Total Payable</span>
                  <span className="text-[11px] text-slate-500">
                    Authoritative server-recomputed price
                  </span>
                </div>
                <span className="font-price-display text-2xl text-[#3710CC]">
                  {formatMoney(cartSubtotal, currency)}
                </span>
              </div>

              <button
                type="submit"
                data-testid="authorize-place-order-btn"
                disabled={submitting || cartItems.length === 0}
                className="w-full py-3.5 px-4 rounded-xl bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-[18px]">lock</span>
                <span>
                  {submitting
                    ? 'Atomically Locking Stock & Creating Payment Session...'
                    : `Proceed to ${paymentMethod.toUpperCase()} Payment (${formatMoney(
                        cartSubtotal,
                        currency
                      )})`}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 6B. STRIPE TEST CHECKOUT / PAYMENT SESSION GATEWAY (/checkout/payment/:id)
// Implements 03_SYSTEM-DESIGN.md §6 & 04_TRD.md §4.4 paymentSessionUrl flow:
// Order starts in paymentStatus: 'pending', SubOrders in status: 'placed'.
// Only after signed HMAC-SHA256 webhook confirmation does it flip to 'paid' / 'confirmed'
// and redirect to /orders/:id/confirmation. Declined payments roll back stock!
// ============================================================================
export function PaymentGatewayPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { currency, pushToast } = useAppStore();

  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [processingAction, setProcessingAction] = useState<'paid' | 'failed' | null>(null);
  const [failedStateMsg, setFailedStateMsg] = useState<string | null>(null);

  const provider = searchParams.get('provider') || order?.paymentMethod || 'stripe';
  const sessionRef =
    searchParams.get('ref') || order?.paymentProviderRef || `cs_test_${id?.slice(-10)}`;

  const fetchPendingOrder = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const { data } = await api.get(`/orders/${id}`);
      setOrder(data.order);
    } catch {
      setOrder(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchPendingOrder();
  }, [fetchPendingOrder]);

  const handleConfirmWebhook = async (outcome: 'paid' | 'failed') => {
    if (!order) return;
    setProcessingAction(outcome);
    setFailedStateMsg(null);
    try {
      const { data } = await api.post('/payments/confirm-test-session', {
        orderId: order._id,
        status: outcome,
      });

      if (outcome === 'paid') {
        pushToast({
          type: 'success',
          title: 'HMAC-SHA256 Webhook Verified — Payment Confirmed!',
          detail: `Order #${order._id.slice(-6)} paymentStatus → PAID, ${
            order.subOrders.length
          } Sub-Orders advanced to CONFIRMED.`,
        });
        navigate(`/orders/${order._id}/confirmation`);
      } else {
        await fetchPendingOrder();
        setFailedStateMsg(
          `Payment Declined: Signed webhook set Order #${order._id.slice(
            -6
          )} to CANCELLED (paymentStatus: ${data.paymentStatus}) and atomically restored stock for all ${
            order.subOrders.length
          } sub-orders.`
        );
        pushToast({
          type: 'warning',
          title: 'Payment Declined — Atomic Stock Rolled Back',
          detail: 'All reserved inventory units were restored to seller stock.',
        });
      }
    } catch {
      pushToast({
        type: 'error',
        title: 'Payment Webhook Verification Error',
      });
    } finally {
      setProcessingAction(null);
    }
  };

  if (loading) {
    return (
      <BuyerLayout>
        <div className="max-w-3xl mx-auto px-4 py-12">
          <div className="bg-white rounded-2xl h-96 animate-pulse" />
        </div>
      </BuyerLayout>
    );
  }

  if (!order) {
    return (
      <BuyerLayout>
        <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
          <h1 className="font-headline-lg text-slate-900">Payment Session Not Found</h1>
          <Link
            to="/orders"
            className="inline-block px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
          >
            View My Orders
          </Link>
        </div>
      </BuyerLayout>
    );
  }

  return (
    <BuyerLayout>
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <div className="bg-white rounded-2xl p-8 border border-slate-200/90 shadow-xs space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-[#E3DFFF] text-[#3710CC] flex items-center justify-center">
                <span className="material-symbols-outlined text-2xl">encrypted</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#3710CC]">
                    {provider.toUpperCase()} Test Mode Checkout Session
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-[#855300] text-[10px] font-bold uppercase">
                    paymentStatus: {order.paymentStatus}
                  </span>
                </div>
                <h1 className="font-headline-lg text-slate-900 mt-0.5">
                  Authorize Multi-Vendor Escrow Payment
                </h1>
                <p className="text-xs text-slate-500 font-mono">
                  Session Ref: {sessionRef} • Order #{order._id.slice(-8).toUpperCase()}
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="text-xs text-slate-500 block">Escrow Total</span>
              <span className="font-price-display text-2xl text-[#3710CC]">
                {formatMoney(order.totalAmount, currency)}
              </span>
            </div>
          </div>

          {/* Current Order & Sub-Order State Before Webhook */}
          <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-900">
                Reserved Inventory &amp; Pending Sub-Orders ({order.subOrders.length})
              </span>
              <span className="text-[11px] text-slate-500">
                Stock atomically decremented • Awaiting webhook signature
              </span>
            </div>

            <div className="space-y-2">
              {order.subOrders.map((sub, idx) => (
                <div
                  key={sub._id}
                  className="p-3 rounded-lg bg-white border border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-900">
                      Sub-Order #{idx + 1}: {sub.sellerName}
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      {sub.items.map((i) => `${i.qty}x ${i.titleSnapshot}`).join(', ')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <OrderStatusBadge status={sub.status} />
                    <span className="font-bold text-slate-900">
                      {formatMoney(sub.subtotal, currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {failedStateMsg ? (
            <div
              data-testid="payment-declined-rollback-banner"
              className="p-5 rounded-xl bg-[#FEF2F2] border border-red-200 space-y-3 text-xs text-[#DC2626]"
            >
              <div className="flex items-center gap-2 font-bold">
                <span className="material-symbols-outlined text-[20px]">cancel</span>
                <span>Compensating Transaction Completed (Stock Restored &amp; Order Cancelled)</span>
              </div>
              <p className="text-slate-700">{failedStateMsg}</p>
              <div className="flex items-center gap-3 pt-1">
                <Link
                  to={`/orders/${order._id}`}
                  className="px-4 py-2 rounded-lg bg-[#3710CC] text-white font-semibold"
                >
                  Inspect Cancelled Order Timeline
                </Link>
                <Link
                  to="/products"
                  className="px-4 py-2 rounded-lg bg-slate-100 text-slate-800 font-semibold"
                >
                  Return to Catalog
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#EEF2FF] border border-indigo-200/80 text-xs text-slate-700 space-y-1">
                <p className="font-bold text-[#3710CC] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px]">verified_user</span>
                  Cryptographic HMAC-SHA256 Webhook Lifecycle (03_SYSTEM-DESIGN.md §6)
                </p>
                <p>
                  Clicking <strong>Complete Payment</strong> signs a{' '}
                  <code>stripe-signature</code> HMAC-SHA256 webhook payload and dispatches it to{' '}
                  <code>POST /api/payments/webhook</code>, transitioning{' '}
                  <code>paymentStatus: &apos;pending&apos; → &apos;paid&apos;</code> and advancing
                  all Sub-Orders from <code>placed → confirmed</code> before redirecting to{' '}
                  <code>/orders/{order._id.slice(-6)}/confirmation</code>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  data-testid="confirm-stripe-payment-btn"
                  disabled={processingAction !== null}
                  onClick={() => handleConfirmWebhook('paid')}
                  className="py-3.5 px-5 rounded-xl bg-[#16A34A] hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs shadow-sm transition-colors flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">check_circle</span>
                  <span>
                    {processingAction === 'paid'
                      ? 'Verifying HMAC Webhook...'
                      : `Complete Payment (${formatMoney(order.totalAmount, currency)})`}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="simulate-failed-payment-btn"
                  disabled={processingAction !== null}
                  onClick={() => handleConfirmWebhook('failed')}
                  className="py-3.5 px-5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 text-[#DC2626] font-semibold text-xs transition-colors flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">credit_card_off</span>
                  <span>
                    {processingAction === 'failed'
                      ? 'Rolling Back Stock...'
                      : 'Simulate Declined Card (Roll Back Stock)'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 7. ORDER CONFIRMATION (/orders/:id/confirmation — Matches Stitch code_a84c2939.html)
// ============================================================================
export function OrderConfirmationPage() {
  const { id } = useParams<{ id: string }>();
  const { currency } = useAppStore();
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    api
      .get(`/orders/${id}`)
      .then(({ data }) => {
        setOrder(data.order);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <BuyerLayout>
        <div className="max-w-4xl mx-auto px-4 py-12">
          <div className="bg-white rounded-xl h-80 animate-pulse" />
        </div>
      </BuyerLayout>
    );
  }

  if (!order) {
    return (
      <BuyerLayout>
        <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-4">
          <h1 className="font-headline-lg text-slate-900">Order Not Found</h1>
          <Link
            to="/orders"
            className="inline-block px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
          >
            View My Orders
          </Link>
        </div>
      </BuyerLayout>
    );
  }

  return (
    <BuyerLayout>
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <div className="bg-white rounded-2xl p-8 border border-slate-200/80 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#F0FDF4] text-[#16A34A] flex items-center justify-center">
                <span className="material-symbols-outlined text-3xl">check_circle</span>
              </div>
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#16A34A]">
                  Escrow Settlement Confirmed
                </span>
                <h1 className="font-headline-lg text-slate-900">
                  Thank you! Your order has been split across {order.subOrders.length} sellers.
                </h1>
                <p className="text-xs text-slate-500">
                  Parent Order ID: <strong className="font-mono">#{order._id.slice(-8)}</strong> •
                  Payment Status:{' '}
                  <strong data-testid="confirmation-payment-status" className="uppercase">
                    {order.paymentStatus}
                  </strong>
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="text-xs text-slate-500 block">Total Settled</span>
              <span className="font-price-display text-2xl text-[#3710CC]">
                {formatMoney(order.totalAmount, currency)}
              </span>
            </div>
          </div>

          {/* Sub-Orders Breakdown */}
          <div className="space-y-4">
            <h2 className="font-headline-sm text-slate-900">
              Independent Merchant Sub-Orders ({order.subOrders.length})
            </h2>
            {order.subOrders.map((sub, idx) => (
              <div
                key={sub._id}
                className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-[#3710CC]">
                      Sub-Order #{idx + 1} • {sub.sellerName}
                    </span>
                    <span className="block text-[11px] text-slate-500 font-mono">
                      SubOrder ID: {sub._id}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <OrderStatusBadge status={sub.status} />
                    <span className="font-bold text-sm text-slate-900">
                      {formatMoney(sub.subtotal, currency)}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-200/60">
                  {sub.items.map((item) => (
                    <div
                      key={item.productId}
                      className="py-2 flex items-center justify-between text-xs"
                    >
                      <span className="font-medium text-slate-800">
                        {item.qty}x {item.titleSnapshot}
                        {item.variant ? ` (${item.variant.name}: ${item.variant.value})` : ''}
                      </span>
                      <span className="text-slate-600">
                        {formatMoney(item.unitPriceSnapshot * item.qty, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-100">
            <Link
              to={`/orders/${order._id}`}
              className="px-5 py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold transition-colors inline-flex items-center gap-2"
            >
              <span className="material-symbols-outlined text-[16px]">timeline</span>
              <span>Track Split Sub-Order Timelines</span>
            </Link>
            <Link
              to="/orders"
              className="px-5 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors"
            >
              View All Orders
            </Link>
          </div>
        </div>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 8. BUYER ORDER HISTORY (/orders — Matches Stitch code_4a4168ec.html)
// ============================================================================
export function OrderHistoryPage() {
  const { currency } = useAppStore();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'active' | 'delivered'>('all');

  const loadOrders = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get('/orders')
      .then(({ data }) => {
        setOrders(data.items || []);
        setLoading(false);
      })
      .catch(() => {
        setError('Could not load order history.');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const filteredOrders = orders.filter((o) => {
    if (filterTab === 'active')
      return (
        o.overallStatus !== 'delivered' &&
        o.overallStatus !== 'cancelled' &&
        o.overallStatus !== 'returned'
      );
    if (filterTab === 'delivered') return o.overallStatus === 'delivered';
    return true;
  });

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#3710CC]">
              Consolidated Multi-Vendor Fulfillment
            </span>
            <h1 className="font-headline-lg text-slate-900">My Orders &amp; Purchases</h1>
            <p className="text-xs text-slate-500">
              Track package timelines, manage vendor-split sub-orders, and review delivered items.
            </p>
          </div>

          <div className="flex items-center gap-2 bg-white p-1 rounded-xl border border-slate-200">
            {[
              { key: 'all', label: `All Orders (${orders.length})` },
              { key: 'active', label: 'In Progress' },
              { key: 'delivered', label: 'Delivered' },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterTab(tab.key as 'all' | 'active' | 'delivered')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  filterTab === tab.key
                    ? 'bg-[#3710CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="space-y-4">
            {[1, 2].map((n) => (
              <div key={n} className="bg-white rounded-xl h-48 animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <div
            data-testid="order-history-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="order-history-retry-btn"
              onClick={loadOrders}
              className="px-4 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="bg-white rounded-xl p-12 text-center border border-slate-200/80 space-y-3">
            <h3 className="font-headline-md text-slate-900">No orders found in this view</h3>
            <Link
              to="/products"
              className="inline-block px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
            >
              Explore Catalog
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            {filteredOrders.map((order) => (
              <div
                key={order._id}
                className="bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs"
              >
                {/* Order Header */}
                <div className="bg-[#F3F4F5] px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/70">
                  <div className="flex flex-wrap items-center gap-6 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Order Placed
                      </span>
                      <span className="font-semibold text-slate-900">
                        {new Date(order.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Total Amount
                      </span>
                      <span className="font-bold text-[#3710CC]">
                        {formatMoney(order.totalAmount, currency)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Payment
                      </span>
                      <span className="font-semibold uppercase text-slate-800">
                        {order.paymentStatus}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Order Identifier
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        #NX-{order._id.slice(-6).toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <OrderStatusBadge status={order.overallStatus} />
                    <Link
                      to={`/orders/${order._id}`}
                      className="px-3.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#3710CC] text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[15px] text-[#3710CC]">
                        timeline
                      </span>
                      <span>Live Timeline</span>
                    </Link>
                  </div>
                </div>

                {/* Split Sub-Orders List */}
                <div className="p-6 space-y-4">
                  <div className="text-xs text-slate-500 flex items-center gap-2">
                    <span className="material-symbols-outlined text-[16px] text-[#3710CC]">
                      call_split
                    </span>
                    <span>
                      This order is split across{' '}
                      <strong className="text-slate-800">
                        {order.subOrders.length} independent merchant sub-orders
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    {order.subOrders.map((sub) => (
                      <div
                        key={sub._id}
                        className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/70 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-lg bg-[#3710CC] text-white text-xs font-bold flex items-center justify-center">
                              {sub.sellerName.slice(0, 1)}
                            </span>
                            <div>
                              <span className="text-xs font-bold text-slate-900">
                                {sub.sellerName}
                              </span>
                              <span className="block text-[11px] text-slate-500 font-mono">
                                Sub-Order #{sub._id.slice(-8).toUpperCase()} • {sub.items.length}{' '}
                                items
                              </span>
                            </div>
                          </div>
                          <OrderStatusBadge status={sub.status} />
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {sub.items.map((item) => (
                            <div
                              key={item.productId}
                              className="p-3 rounded-lg bg-white border border-slate-200/60 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {item.imageSnapshot && (
                                  <img
                                    src={item.imageSnapshot}
                                    alt={item.titleSnapshot}
                                    className="w-12 h-12 rounded object-cover shrink-0 bg-slate-100"
                                  />
                                )}
                                <div className="min-w-0">
                                  <Link
                                    to={`/products/${item.productId}`}
                                    className="text-xs font-bold text-slate-900 hover:text-[#3710CC] truncate block"
                                  >
                                    {item.titleSnapshot}
                                  </Link>
                                  <span className="text-[11px] text-slate-500">
                                    Qty: {item.qty} •{' '}
                                    {formatMoney(item.unitPriceSnapshot, currency)}
                                  </span>
                                </div>
                              </div>

                              {sub.status === 'delivered' && (
                                <Link
                                  to={`/products/${item.productId}`}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#E3DFFF] text-[#3710CC] text-[11px] font-semibold shrink-0 hover:bg-[#3710CC] hover:text-white transition-colors"
                                >
                                  Write Review
                                </Link>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 9. ORDER TRACKING & MULTI-TIMELINE (/orders/:id — Matches Stitch code_bc354fcf.html)
// Handles 5 forward stages + clean cancelled/returned terminal banners +
// buyer-initiated Cancel (placed/confirmed) and Return Request (delivered/shipped).
// ============================================================================
export function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const { currency, pushToast } = useAppStore();
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingSubId, setActingSubId] = useState<string | null>(null);

  const loadOrder = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get(`/orders/${id}`);
      setOrder(data.order);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404) {
        setOrder(null);
      } else {
        setError('Unable to load real-time sub-order tracking data from the server.');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const handleBuyerCancelSubOrder = async (subOrderId: string) => {
    if (!order) return;
    setActingSubId(subOrderId);
    try {
      const { data } = await api.post(`/orders/${order._id}/suborders/${subOrderId}/cancel`, {
        reason: 'Buyer cancelled sub-order from tracking page',
      });
      setOrder(data.order);
      pushToast({
        type: 'info',
        title: 'Sub-Order Cancelled & Stock Restored',
        detail: `Sub-Order #${subOrderId.slice(-6)} cancelled and inventory returned to seller.`,
      });
    } catch {
      pushToast({
        type: 'error',
        title: 'Could not cancel sub-order',
      });
    } finally {
      setActingSubId(null);
    }
  };

  const handleBuyerReturnSubOrder = async (subOrderId: string) => {
    if (!order) return;
    setActingSubId(subOrderId);
    try {
      const { data } = await api.post(`/orders/${order._id}/suborders/${subOrderId}/return`, {
        reason: 'Buyer initiated post-delivery return request',
      });
      setOrder(data.order);
      pushToast({
        type: 'info',
        title: 'Return Processed & Stock Restored',
        detail: `Sub-Order #${subOrderId.slice(-6)} marked as RETURNED.`,
      });
    } catch {
      pushToast({
        type: 'error',
        title: 'Could not process return request',
      });
    } finally {
      setActingSubId(null);
    }
  };

  const stages: OrderStatus[] = ['placed', 'confirmed', 'packed', 'shipped', 'delivered'];

  if (loading) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-10">
          <div className="bg-white rounded-xl h-80 animate-pulse" />
        </div>
      </BuyerLayout>
    );
  }

  if (error) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-16">
          <div
            data-testid="order-tracking-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-4 max-w-lg mx-auto"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <h1 className="font-headline-md text-slate-900">Unable to Load Order Tracking</h1>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                data-testid="order-tracking-retry-btn"
                onClick={loadOrder}
                className="px-5 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
              >
                Retry
              </button>
              <Link
                to="/orders"
                className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Back to Orders
              </Link>
            </div>
          </div>
        </div>
      </BuyerLayout>
    );
  }

  if (!order) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-16 text-center space-y-4">
          <h1 className="font-headline-lg text-slate-900">Order Not Found</h1>
          <Link
            to="/orders"
            className="inline-block px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
          >
            Back to Orders
          </Link>
        </div>
      </BuyerLayout>
    );
  }

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <nav className="text-xs text-slate-500 mb-1">
              <Link to="/orders" className="hover:text-[#3710CC]">
                My Orders
              </Link>{' '}
              / <span className="text-slate-900 font-semibold">Order #{order._id.slice(-8)}</span>
            </nav>
            <h1 className="font-headline-lg text-slate-900">
              Multi-Vendor Split Order Tracking
            </h1>
            <p className="text-xs text-slate-500">
              Each vendor advances their sub-order independently through the fulfillment pipeline.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {order.paymentStatus === 'pending' && (
              <Link
                to={`/checkout/payment/${order._id}`}
                className="px-3.5 py-1.5 rounded-lg bg-[#FEA619] text-[#2A1700] text-xs font-bold"
              >
                Complete Pending Payment →
              </Link>
            )}
            <OrderStatusBadge status={order.overallStatus} />
          </div>
        </div>

        <div className="space-y-6">
          {order.subOrders.map((sub, idx) => {
            const isCancelled = sub.status === 'cancelled';
            const isReturned = sub.status === 'returned';
            const isTerminalException = isCancelled || isReturned;
            const currentStageIdx = stages.indexOf(sub.status);
            const terminalHist = sub.statusHistory.find(
              (h) => h.status === 'cancelled' || h.status === 'returned'
            );
            const canCancel = sub.status === 'placed' || sub.status === 'confirmed';
            const canReturn = sub.status === 'delivered';

            return (
              <div
                key={sub._id}
                className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-[#3710CC]">
                      Package {idx + 1} of {order.subOrders.length} • {sub.sellerName}
                    </span>
                    <h2 className="font-headline-md text-slate-900 mt-0.5">
                      Sub-Order #{sub._id.slice(-8).toUpperCase()}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {canCancel && (
                      <button
                        type="button"
                        data-testid={`buyer-cancel-suborder-${sub._id}`}
                        disabled={actingSubId === sub._id}
                        onClick={() => handleBuyerCancelSubOrder(sub._id)}
                        className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-[#DC2626] text-xs font-semibold transition-colors"
                      >
                        {actingSubId === sub._id ? 'Cancelling...' : 'Cancel Sub-Order'}
                      </button>
                    )}
                    {canReturn && (
                      <button
                        type="button"
                        data-testid={`buyer-return-suborder-${sub._id}`}
                        disabled={actingSubId === sub._id}
                        onClick={() => handleBuyerReturnSubOrder(sub._id)}
                        className="px-3 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 border border-purple-200 text-[#9333EA] text-xs font-semibold transition-colors"
                      >
                        {actingSubId === sub._id ? 'Requesting Return...' : 'Request Return'}
                      </button>
                    )}
                    <OrderStatusBadge status={sub.status} />
                    <span className="font-price-display text-lg text-slate-900">
                      {formatMoney(sub.subtotal, currency)}
                    </span>
                  </div>
                </div>

                {/* Terminal Exception Banner for Cancelled or Returned Sub-Orders */}
                {isTerminalException && (
                  <div
                    data-testid={`suborder-terminal-banner-${sub.status}`}
                    className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                      isCancelled
                        ? 'bg-[#FEF2F2] border-red-200 text-[#DC2626]'
                        : 'bg-[#FAF5FF] border-purple-200 text-[#9333EA]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-[20px]">
                        {isCancelled ? 'cancel' : 'assignment_return'}
                      </span>
                      <div>
                        <p className="font-bold uppercase">
                          Sub-Order {sub.status} — Atomic Inventory Restored
                        </p>
                        <p className="text-[11px] opacity-90">
                          {isCancelled
                            ? 'This sub-order was cancelled prior to dispatch and reserved stock was returned to seller inventory.'
                            : 'Return processed for this sub-order and returned units were restocked.'}
                        </p>
                      </div>
                    </div>
                    {terminalHist && (
                      <span className="font-mono text-[11px] font-semibold">
                        {new Date(terminalHist.at).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}

                {/* 5-Stage Progress Stepper (highlights reached stages from statusHistory even when cancelled/returned) */}
                <div className="grid grid-cols-5 gap-2">
                  {stages.map((st, sIdx) => {
                    const histEntry = sub.statusHistory.find((h) => h.status === st);
                    const reached = isTerminalException
                      ? Boolean(histEntry)
                      : currentStageIdx >= sIdx;
                    return (
                      <div
                        key={st}
                        className={`p-3 rounded-lg border text-center space-y-1 ${
                          reached
                            ? isTerminalException
                              ? 'bg-slate-100 border-slate-300 text-slate-700'
                              : 'bg-[#EEF2FF] border-[#4F46E5] text-[#3710CC]'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        <div className="text-xs font-bold uppercase">{st}</div>
                        <div className="text-[10px]">
                          {histEntry
                            ? new Date(histEntry.at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : isTerminalException
                            ? 'Stopped'
                            : 'Pending'}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Package Items */}
                <div className="space-y-2">
                  {sub.items.map((item) => (
                    <div
                      key={item.productId}
                      className="p-3 rounded-lg bg-[#F8F9FA] flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-3">
                        {item.imageSnapshot && (
                          <img
                            src={item.imageSnapshot}
                            alt={item.titleSnapshot}
                            className="w-10 h-10 rounded object-cover"
                          />
                        )}
                        <div>
                          <Link
                            to={`/products/${item.productId}`}
                            className="font-bold text-slate-900 hover:text-[#3710CC]"
                          >
                            {item.titleSnapshot}
                          </Link>
                          <p className="text-slate-500">
                            Qty: {item.qty}
                            {item.variant ? ` • ${item.variant.name}: ${item.variant.value}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {sub.status === 'delivered' && (
                          <Link
                            to={`/products/${item.productId}`}
                            className="px-2.5 py-1 rounded bg-[#E3DFFF] text-[#3710CC] text-[11px] font-semibold"
                          >
                            Write Verified Review
                          </Link>
                        )}
                        <span className="font-bold text-slate-900">
                          {formatMoney(item.unitPriceSnapshot * item.qty, currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 10. BUYER PROFILE & SECURITY (/profile — Matches Stitch code_bdbb094d.html)
// ============================================================================
interface ActiveSessionRecord {
  userId: string;
  tokenId: string;
  issuedAt: string;
  userAgent: string;
  ip?: string;
  isCurrent: boolean;
}

interface SavedShippingAddressRecord {
  _id: string;
  fullName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  country: string;
}

export function BuyerProfilePage() {
  const { user, currency, setCurrency, switchPersona, pushToast } = useAppStore();
  const [name, setName] = useState(user?.name || 'Hamza Tariq');
  const [phone, setPhone] = useState('+92 300 8472910');
  const [saving, setSaving] = useState(false);

  // Real Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Real Active Sessions state
  const [sessions, setSessions] = useState<ActiveSessionRecord[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);

  // Real Saved Shipping Addresses & Real Orders Count state
  const [addresses, setAddresses] = useState<SavedShippingAddressRecord[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(true);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [ordersCount, setOrdersCount] = useState<number>(0);
  const [memberSince, setMemberSince] = useState<string>('2025');
  const [showAddAddressForm, setShowAddAddressForm] = useState(false);
  const [addingAddress, setAddingAddress] = useState(false);
  const [addrFullName, setAddrFullName] = useState(user?.name || 'Hamza Tariq');
  const [addrPhone, setAddrPhone] = useState('+92 300 8472910');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrCity, setAddrCity] = useState('Lahore');
  const [addrPostalCode, setAddrPostalCode] = useState('54660');
  const [addrCountry, setAddrCountry] = useState('PK');
  const [addrFormError, setAddrFormError] = useState<string | null>(null);

  const navigate = useNavigate();

  useEffect(() => {
    if (user?.name) {
      setName(user.name);
      setAddrFullName(user.name);
    }
  }, [user]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const { data } = await api.get('/auth/sessions');
      setSessions(Array.isArray(data?.items) ? data.items : []);
    } catch {
      setSessionsError('Failed to load active sessions from Redis.');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadProfileData = useCallback(async () => {
    setAddressesLoading(true);
    setAddressesError(null);
    try {
      const [meRes, addrRes, ordersRes] = await Promise.all([
        api.get('/auth/me'),
        api.get('/auth/addresses'),
        api.get('/orders'),
      ]);
      const realAddresses = Array.isArray(addrRes.data?.items)
        ? addrRes.data.items
        : Array.isArray(meRes.data?.user?.savedAddresses)
        ? meRes.data.user.savedAddresses
        : [];
      setAddresses(realAddresses);
      if (realAddresses.length > 0 && realAddresses[0].phone) {
        setPhone(realAddresses[0].phone);
      }
      const countFromOrders = Array.isArray(ordersRes.data?.items)
        ? ordersRes.data.items.length
        : typeof meRes.data?.user?.ordersCount === 'number'
        ? meRes.data.user.ordersCount
        : 0;
      setOrdersCount(countFromOrders);
      if (meRes.data?.user?.createdAt) {
        setMemberSince(
          new Date(meRes.data.user.createdAt).toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          })
        );
      }
    } catch {
      setAddressesError('Failed to load saved shipping addresses and account stats.');
    } finally {
      setAddressesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadProfileData();
  }, [loadSessions, loadProfileData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put('/auth/profile', { name });
      pushToast({
        type: 'success',
        title: 'Profile Updated',
        detail: 'Your buyer identity preferences have been saved.',
      });
    } catch {
      pushToast({ type: 'error', title: 'Update Failed' });
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }

    setUpdatingPassword(true);
    try {
      const { data } = await api.patch('/auth/password', {
        currentPassword,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess(
        data?.message || 'Password updated and all active refresh sessions revoked.'
      );
      pushToast({
        type: 'success',
        title: 'Password Updated',
        detail: 'New bcrypt hash saved (cost 12) and all active refresh tokens revoked in Redis.',
      });
      await loadSessions();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { message?: string; error?: string; fields?: Record<string, string> } } })
        ?.response?.data;
      const fieldMsg = resp?.fields ? Object.values(resp.fields)[0] : undefined;
      setPasswordError(
        resp?.message || fieldMsg || resp?.error || 'Could not update password. Verify your current password.'
      );
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleRevokeSession = async (tokenId: string) => {
    setRevokingTokenId(tokenId);
    try {
      await api.delete(`/auth/sessions/${tokenId}`);
      pushToast({
        type: 'info',
        title: 'Session Revoked',
        detail: `Refresh token ${tokenId.slice(0, 8)}... removed from Redis allow-list.`,
      });
      await loadSessions();
    } catch {
      pushToast({ type: 'error', title: 'Failed to revoke session' });
    } finally {
      setRevokingTokenId(null);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddrFormError(null);
    if (addrLine1.trim().length < 3) {
      setAddrFormError('Street address must be at least 3 characters.');
      return;
    }
    setAddingAddress(true);
    try {
      const { data } = await api.post('/auth/addresses', {
        fullName: addrFullName,
        phone: addrPhone,
        line1: addrLine1,
        city: addrCity,
        postalCode: addrPostalCode,
        country: addrCountry,
      });
      setAddresses(Array.isArray(data?.items) ? data.items : []);
      setAddrLine1('');
      setShowAddAddressForm(false);
      pushToast({
        type: 'success',
        title: 'Shipping Address Saved',
        detail: 'Added to your saved dispatch locations.',
      });
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { fields?: Record<string, string>; message?: string } } })
        ?.response?.data;
      const firstFieldErr = resp?.fields ? Object.values(resp.fields)[0] : undefined;
      setAddrFormError(firstFieldErr || resp?.message || 'Failed to save shipping address.');
    } finally {
      setAddingAddress(false);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    try {
      const { data } = await api.delete(`/auth/addresses/${addressId}`);
      setAddresses(Array.isArray(data?.items) ? data.items : []);
      pushToast({
        type: 'info',
        title: 'Address Removed',
        detail: 'Saved shipping address deleted from your profile.',
      });
    } catch {
      pushToast({ type: 'error', title: 'Could not delete address' });
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-6xl mx-auto px-4 lg:px-8 py-8 space-y-6">
        {/* Multi-Role Switcher Banner matching Stitch screen_ebee0f75.png */}
        <div className="rounded-xl bg-gradient-to-r from-[#3710CC] to-[#4F46E5] text-white p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center">
              <span className="material-symbols-outlined">storefront</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold">Storefront Connected: Apex Tech Hub</h2>
                <span className="px-2 py-0.5 rounded bg-[#FEA619] text-[#2A1700] text-[10px] font-bold">
                  Top Seller
                </span>
              </div>
              <p className="text-xs text-indigo-100">
                You hold multi-role privileges. Seamlessly alternate between procurement and
                merchant operations.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await switchPersona('seller');
              navigate('/seller/dashboard');
            }}
            className="px-4 py-2 rounded-lg bg-white text-[#3710CC] text-xs font-bold hover:bg-indigo-50 transition-colors"
          >
            Switch to Seller Center Dashboard →
          </button>
        </div>

        {/* Profile Identity Banner */}
        <div className="bg-white rounded-xl p-6 border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-[#3710CC] text-white font-headline-md flex items-center justify-center">
              {(user?.name || 'Hamza Tariq').slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-headline-lg text-slate-900">{user?.name || 'Hamza Tariq'}</h1>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E3DFFF] text-[#3710CC] text-xs font-bold">
                  ✓ Verified Buyer &amp; Business Client
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {user?.email || 'hamza@example.com'} • Member Since: {memberSince}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-center">
            <div
              data-testid="buyer-profile-orders-count"
              className="px-4 py-2 rounded-lg bg-[#F8F9FA] border border-slate-200/70"
            >
              <span className="font-headline-sm text-slate-900 block">{ordersCount}</span>
              <span className="text-[10px] font-bold uppercase text-slate-400">Orders</span>
            </div>
            <div className="px-4 py-2 rounded-lg bg-[#F8F9FA] border border-slate-200/70">
              <span className="font-headline-sm text-slate-900 block">{currency}</span>
              <span className="text-[10px] font-bold uppercase text-slate-400">Billing Mode</span>
            </div>
          </div>
        </div>

        {/* Main 12-Col Profile Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 4-Col Sub-Nav & Active Devices */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white rounded-xl p-3 border border-slate-200/80 space-y-1">
              {[
                { icon: 'person', label: 'Personal Information', active: true },
                { icon: 'lock_reset', label: 'Security & Password', active: false },
                {
                  icon: 'location_on',
                  label: `Shipping Addresses (${addresses.length} Saved)`,
                  active: false,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg text-xs font-semibold ${
                    item.active
                      ? 'bg-[#E3DFFF]/60 text-[#3710CC]'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="material-symbols-outlined text-[18px]">{item.icon}</span>
                    <span>{item.label}</span>
                  </div>
                  <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                </div>
              ))}
            </div>

            {/* Real Active Sessions stored in Redis */}
            <div
              data-testid="active-sessions-card"
              className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-headline-sm text-slate-900">Active Sessions</h3>
                <span className="text-xs font-semibold text-[#16A34A]">
                  ● {sessions.length} Active in Redis
                </span>
              </div>

              {sessionsLoading ? (
                <div className="space-y-2">
                  <div className="h-14 rounded-lg bg-slate-100 animate-pulse" />
                </div>
              ) : sessionsError ? (
                <div
                  data-testid="active-sessions-error"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs space-y-2"
                >
                  <p className="text-[#DC2626] font-semibold">{sessionsError}</p>
                  <button
                    type="button"
                    onClick={loadSessions}
                    className="px-3 py-1 rounded bg-[#3710CC] text-white font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : sessions.length === 0 ? (
                <div
                  data-testid="active-sessions-empty"
                  className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200/70 text-xs text-slate-500"
                >
                  No active refresh tokens in Redis (all refresh sessions have been revoked).
                </div>
              ) : (
                <div className="space-y-2.5">
                  {sessions.map((sess) => (
                    <div
                      key={sess.tokenId}
                      data-testid={`session-item-${sess.tokenId}`}
                      className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200/70 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate" title={sess.userAgent}>
                          {sess.userAgent.length > 42
                            ? `${sess.userAgent.slice(0, 42)}...`
                            : sess.userAgent}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Started {new Date(sess.issuedAt).toLocaleString()}
                          {sess.ip ? ` • IP ${sess.ip}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {sess.isCurrent && (
                          <span className="px-2 py-0.5 rounded bg-[#F0FDF4] text-[#16A34A] text-[10px] font-bold">
                            CURRENT
                          </span>
                        )}
                        <button
                          type="button"
                          data-testid={`revoke-session-${sess.tokenId}`}
                          disabled={revokingTokenId === sess.tokenId}
                          onClick={() => handleRevokeSession(sess.tokenId)}
                          className="text-[#DC2626] font-semibold hover:underline disabled:opacity-50"
                        >
                          {revokingTokenId === sess.tokenId ? 'Revoking...' : 'Revoke'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right 8-Col Forms & Saved Addresses */}
          <div className="lg:col-span-8 space-y-6">
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="font-headline-md text-slate-900">Personal Information</h2>
                  <p className="text-xs text-slate-500">
                    Manage your legal buyer identity, verified contact avenues, and regional
                    preferences.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-[#F3F4F5] text-[11px] font-mono text-slate-600">
                  ID: #{user?.id.slice(-6).toUpperCase()}
                </span>
              </div>

              <form onSubmit={handleSave} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Phone Number (2FA &amp; SMS)
                    </label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Primary Email *
                    </label>
                    <input
                      type="email"
                      disabled
                      value={user?.email || 'hamza@example.com'}
                      className="w-full h-10 px-3 rounded-lg bg-slate-100 text-xs text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Default Platform Currency
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setCurrency('PKR')}
                        className={`h-10 rounded-lg text-xs font-semibold border ${
                          currency === 'PKR'
                            ? 'bg-[#3710CC] text-white border-[#3710CC]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        PKR (Rupee)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurrency('USD')}
                        className={`h-10 rounded-lg text-xs font-semibold border ${
                          currency === 'USD'
                            ? 'bg-[#3710CC] text-white border-[#3710CC]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        USD ($ Global)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-6 py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
                  >
                    {saving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>

            {/* Password & Authentication Section — Real PATCH /api/auth/password */}
            <form
              onSubmit={handlePasswordChange}
              className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-headline-md text-slate-900">Password &amp; Authentication</h2>
                  <p className="text-xs text-slate-500">
                    Verifies current password with bcrypt, hashes new password (cost factor 12), and
                    revokes all existing refresh tokens in Redis.
                  </p>
                </div>
                <span className="material-symbols-outlined text-[#3710CC]">lock</span>
              </div>

              {passwordError && (
                <div
                  data-testid="password-change-error"
                  className="p-3 rounded-lg bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] font-semibold"
                >
                  {passwordError}
                </div>
              )}

              {passwordSuccess && (
                <div
                  data-testid="password-change-success"
                  className="p-3 rounded-lg bg-[#F0FDF4] border border-emerald-200 text-xs text-[#16A34A] font-semibold"
                >
                  {passwordSuccess}
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Current Password *
                </label>
                <input
                  type="password"
                  data-testid="current-password-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter your current password"
                  className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    New Password *
                  </label>
                  <input
                    type="password"
                    data-testid="new-password-input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters..."
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Confirm New Password *
                  </label>
                  <input
                    type="password"
                    data-testid="confirm-password-input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  data-testid="update-password-btn"
                  disabled={updatingPassword}
                  className="px-5 py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {updatingPassword ? 'Updating Password...' : 'Update Password'}
                </button>
              </div>
            </form>

            {/* Saved Shipping Addresses — Real database addresses from user.savedAddresses */}
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline-md text-slate-900">
                    Saved Shipping Addresses ({addresses.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Real shipping destinations saved from your account and checkout orders.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="toggle-add-address-btn"
                  onClick={() => setShowAddAddressForm((prev) => !prev)}
                  className="px-3.5 py-2 rounded-lg bg-[#E3DFFF] hover:bg-indigo-200 text-[#3710CC] text-xs font-bold"
                >
                  {showAddAddressForm ? 'Cancel' : '+ Add New Address'}
                </button>
              </div>

              {showAddAddressForm && (
                <form
                  onSubmit={handleAddAddress}
                  data-testid="add-address-form"
                  className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80 space-y-3"
                >
                  {addrFormError && (
                    <p className="text-xs font-semibold text-[#DC2626]">{addrFormError}</p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Recipient Full Name *
                      </label>
                      <input
                        type="text"
                        value={addrFullName}
                        onChange={(e) => setAddrFullName(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Contact Phone *
                      </label>
                      <input
                        type="text"
                        value={addrPhone}
                        onChange={(e) => setAddrPhone(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                      Street &amp; Building Address *
                    </label>
                    <input
                      type="text"
                      data-testid="new-address-line1"
                      value={addrLine1}
                      onChange={(e) => setAddrLine1(e.target.value)}
                      placeholder="e.g. Plot 14, Clifton Block 5"
                      className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        City *
                      </label>
                      <input
                        type="text"
                        value={addrCity}
                        onChange={(e) => setAddrCity(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Postal Code *
                      </label>
                      <input
                        type="text"
                        value={addrPostalCode}
                        onChange={(e) => setAddrPostalCode(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        Country *
                      </label>
                      <input
                        type="text"
                        value={addrCountry}
                        onChange={(e) => setAddrCountry(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      data-testid="save-new-address-btn"
                      disabled={addingAddress}
                      className="px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
                    >
                      {addingAddress ? 'Saving...' : 'Save Address'}
                    </button>
                  </div>
                </form>
              )}

              {addressesLoading ? (
                <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
              ) : addressesError ? (
                <div
                  data-testid="saved-addresses-error"
                  className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs space-y-2"
                >
                  <p className="text-[#DC2626] font-semibold">{addressesError}</p>
                  <button
                    type="button"
                    onClick={loadProfileData}
                    className="px-3 py-1.5 rounded bg-[#3710CC] text-white font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : addresses.length === 0 ? (
                <div
                  data-testid="saved-addresses-empty"
                  className="p-6 rounded-xl bg-[#F8F9FA] border border-slate-200/80 text-center text-xs text-slate-500"
                >
                  No saved shipping addresses yet. Addresses used at checkout or added above will
                  appear here.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  {addresses.map((addr, idx) => (
                    <div
                      key={addr._id || `${addr.line1}-${addr.postalCode}-${idx}`}
                      data-testid={`saved-address-card-${addr._id || idx}`}
                      className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{addr.fullName}</span>
                        <div className="flex items-center gap-2">
                          {idx === 0 && (
                            <span className="px-2 py-0.5 rounded bg-[#3710CC] text-white text-[10px] font-bold">
                              Default
                            </span>
                          )}
                          <button
                            type="button"
                            data-testid={`delete-address-${addr._id}`}
                            onClick={() => handleDeleteAddress(addr._id)}
                            className="text-[#DC2626] font-semibold hover:underline"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      <p className="text-slate-600">{addr.line1}</p>
                      <p className="text-slate-500">
                        {addr.city}, {addr.postalCode} • {addr.country}
                      </p>
                      <p className="text-slate-500">{addr.phone}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </BuyerLayout>
  );
}

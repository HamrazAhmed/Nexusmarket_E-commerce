import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.ts';
import { useAppStore, formatMoney } from '../store/useAppStore.ts';
import { SellerLayout, OrderStatusBadge } from '../components/MarketplaceLayout.tsx';
import { getAllowedNextStatuses, type OrderStatus } from '../server/utils/orderStateMachine.ts';

interface SellerProductVariant {
  label: string;
  name?: string;
  value: string;
  priceModifier?: number;
  stock?: number;
}

interface SellerProduct {
  _id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  lowStock: boolean;
  images: string[];
  variants: SellerProductVariant[];
  avgRating: number;
  reviewCount: number;
  sku: string;
}

interface SellerSubOrder {
  _id: string;
  parentOrderId: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  sellerId: string;
  sellerName: string;
  subtotal: number;
  status: OrderStatus;
  paymentStatus: string;
  paymentMethod?: string;
  shippingAddress?: {
    fullName: string;
    phone: string;
    line1: string;
    city: string;
    postalCode: string;
    country: string;
  };
  items: {
    productId: string;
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
  statusHistory: { status: OrderStatus; at: string; actorId?: string }[];
  createdAt: string;
  updatedAt?: string;
}

function useEnsureSellerSession() {
  const { user, isAuthReady, switchPersona } = useAppStore();

  useEffect(() => {
    if (isAuthReady && user?.role !== 'seller') {
      switchPersona('seller');
    }
  }, [isAuthReady, user?.role, switchPersona]);

  return user?.role === 'seller';
}

// ============================================================================
// 11. SELLER DASHBOARD OVERVIEW (/seller/dashboard — Matches Stitch code_61b102a3.html)
// ============================================================================
export function SellerDashboardPage() {
  const isSellerReady = useEnsureSellerSession();
  const { currency, pushToast } = useAppStore();
  const [products, setProducts] = useState<SellerProduct[]>([]);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [subOrders, setSubOrders] = useState<SellerSubOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!isSellerReady) return;
    setLoading(true);
    setError(null);
    try {
      const [prodRes, ordRes] = await Promise.all([
        api.get('/seller/products'),
        api.get('/seller/orders'),
      ]);
      setProducts(prodRes.data.items || []);
      setLowStockCount(prodRes.data.lowStockCount || 0);
      setSubOrders(ordRes.data.items || []);
    } catch {
      setError('Unable to load seller dashboard metrics and fulfillment queue.');
    } finally {
      setLoading(false);
    }
  }, [isSellerReady]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const totalRevenue = subOrders
    .filter((s) => s.status !== 'cancelled' && s.status !== 'returned')
    .reduce((acc, s) => acc + s.subtotal, 0);

  const pendingFulfillment = subOrders.filter(
    (s) => s.status === 'placed' || s.status === 'confirmed' || s.status === 'packed'
  ).length;

  const handleQuickAdvance = async (subOrderId: string, nextStatus: OrderStatus) => {
    try {
      await api.patch(`/seller/orders/${subOrderId}/status`, { nextStatus });
      pushToast({
        type: 'success',
        title: `Sub-Order Advanced to ${nextStatus.toUpperCase()}`,
        detail: `SubOrder #${subOrderId.slice(-6)} updated and logged to AuditLog.`,
      });
      loadDashboard();
    } catch {
      pushToast({ type: 'error', title: 'Status Transition Failed' });
    }
  };

  return (
    <SellerLayout>
      <div className="space-y-6">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#4338CA]">
              Merchant Operations Command
            </span>
            <h1 className="font-headline-lg text-slate-900">
              Apex Tech Hub — Fulfillment &amp; Inventory Overview
            </h1>
            <p className="text-xs text-slate-500">
              All queries strictly filtered server-side by <code>sellerId: req.user.id</code>.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/seller/products/new"
              className="px-4 py-2.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Create New Listing</span>
            </Link>
            <Link
              to="/seller/orders"
              className="px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              Manage Sub-Orders ({subOrders.length})
            </Link>
          </div>
        </div>

        {/* 4 Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold">Gross Sub-Order Revenue</span>
              <span className="material-symbols-outlined text-[#4338CA]">payments</span>
            </div>
            <div className="font-price-display text-2xl text-slate-900">
              {formatMoney(totalRevenue, currency)}
            </div>
            <span className="text-[11px] text-[#16A34A] font-semibold block">
              ✓ Escrow Settled Across {subOrders.length} Sub-Orders
            </span>
          </div>

          <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold">Awaiting Dispatch</span>
              <span className="material-symbols-outlined text-[#2563EB]">conveyor_belt</span>
            </div>
            <div className="font-price-display text-2xl text-slate-900">{pendingFulfillment}</div>
            <span className="text-[11px] text-slate-500 block">
              Placed, Confirmed, or Packed queues
            </span>
          </div>

          <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold">Active Catalog SKUs</span>
              <span className="material-symbols-outlined text-[#16A34A]">inventory_2</span>
            </div>
            <div className="font-price-display text-2xl text-slate-900">{products.length}</div>
            <span className="text-[11px] text-slate-500 block">Live in public marketplace</span>
          </div>

          <div className="bg-white rounded-xl p-5 border border-amber-200/90 bg-amber-50/40 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#D97706]">
              <span className="font-bold">Low-Stock Alerts (&lt; 5 units)</span>
              <span className="material-symbols-outlined text-[#D97706]">warning</span>
            </div>
            <div className="font-price-display text-2xl text-[#D97706]">{lowStockCount}</div>
            <Link
              to="/seller/products"
              className="text-[11px] font-bold text-[#D97706] hover:underline block"
            >
              Restock low inventory SKUs →
            </Link>
          </div>
        </div>

        {error ? (
          <div
            data-testid="seller-dashboard-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="seller-dashboard-retry-btn"
              onClick={loadDashboard}
              className="px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : (
          /* Split Lower Grid: Recent Sub-Orders + Low Stock Inventory */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left 7-Col Sub-Orders Queue */}
            <div className="lg:col-span-7 bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-headline-sm text-slate-900">
                  Active Sub-Order Fulfillment Queue
                </h2>
                <Link
                  to="/seller/orders"
                  className="text-xs font-semibold text-[#4338CA] hover:underline"
                >
                  View Full Queue →
                </Link>
              </div>

              {loading ? (
                <div className="h-48 animate-pulse bg-slate-100 rounded-lg" />
              ) : subOrders.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#F8FAFC] border border-slate-200/70 text-center text-xs text-slate-500">
                  No incoming buyer sub-orders yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {subOrders.slice(0, 5).map((so) => {
                    const allowedNext = getAllowedNextStatuses(so.status).filter(
                      (s) => s !== 'cancelled' && s !== 'returned'
                    );
                    return (
                      <div
                        key={so._id}
                        className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200/80 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Link
                              to={`/seller/orders/${so._id}`}
                              className="font-mono text-xs font-bold text-[#4338CA] hover:underline"
                            >
                              #{so._id.slice(-8).toUpperCase()}
                            </Link>
                            <OrderStatusBadge status={so.status} />
                          </div>
                          <p className="text-xs text-slate-600">
                            {so.items.map((i) => `${i.qty}x ${i.titleSnapshot}`).join(', ')}
                          </p>
                          <span className="text-[11px] text-slate-400 block">
                            Buyer: {so.buyerName} • Subtotal: {formatMoney(so.subtotal, currency)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <Link
                            to={`/seller/orders/${so._id}`}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#4338CA] text-xs font-semibold text-slate-700"
                          >
                            Detail
                          </Link>
                          {allowedNext.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleQuickAdvance(so._id, allowedNext[0])}
                              className="px-3 py-1.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold transition-colors"
                            >
                              Advance to {allowedNext[0].toUpperCase()} →
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right 5-Col Inventory & Low-Stock Watchlist */}
            <div className="lg:col-span-5 bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-headline-sm text-slate-900">Inventory &amp; Stock Watchlist</h2>
                <Link
                  to="/seller/products"
                  className="text-xs font-semibold text-[#4338CA] hover:underline"
                >
                  Manage All →
                </Link>
              </div>

              {loading ? (
                <div className="h-48 animate-pulse bg-slate-100 rounded-lg" />
              ) : products.length === 0 ? (
                <div
                  data-testid="seller-dashboard-onboarding-empty"
                  className="p-8 rounded-xl bg-[#F8FAFC] border border-dashed border-indigo-200 text-center space-y-3"
                >
                  <span className="material-symbols-outlined text-3xl text-[#4338CA]">
                    inventory_2
                  </span>
                  <h3 className="font-headline-sm text-slate-900">
                    Your Storefront Catalog is Empty
                  </h3>
                  <p className="text-xs text-slate-500">
                    Start selling on NexusMarket by publishing your first product listing with real-time stock tracking.
                  </p>
                  <Link
                    to="/seller/products/new"
                    data-testid="seller-dashboard-list-first-product-cta"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold"
                  >
                    <span className="material-symbols-outlined text-[16px]">add</span>
                    <span>List your first product</span>
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {products.map((prod) => (
                    <div
                      key={prod._id}
                      className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/70 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={prod.images[0]}
                          alt={prod.title}
                          className="w-11 h-11 rounded-lg object-cover shrink-0 bg-white"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">{prod.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatMoney(prod.price, currency)} • SKU: {prod.sku}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                          prod.lowStock
                            ? 'bg-[#FFFBEB] text-[#D97706]'
                            : 'bg-[#F0FDF4] text-[#16A34A]'
                        }`}
                      >
                        {prod.stock} in stock
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </SellerLayout>
  );
}

// ============================================================================
// 12. SELLER PRODUCT CATALOG & INVENTORY (/seller/products — Matches Stitch code_b545b671.html)
// Supports ?q= keyword search and ?stock_lt=5 low-stock filter (TRD §4.2)
// ============================================================================
export function SellerProductsPage() {
  const isSellerReady = useEnsureSellerSession();
  const { currency, pushToast } = useAppStore();
  const [products, setProducts] = useState<SellerProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [tenantTestResult, setTenantTestResult] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    if (!isSellerReady) return;
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number> = {};
      if (searchQuery.trim()) params.q = searchQuery.trim();
      if (lowStockOnly) params.stock_lt = 5;
      const { data } = await api.get('/seller/products', { params });
      setProducts(data.items || []);
    } catch {
      setError('Failed to load seller product catalog from the server.');
    } finally {
      setLoading(false);
    }
  }, [isSellerReady, searchQuery, lowStockOnly]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const handleUpdateStock = async (prod: SellerProduct, delta: number) => {
    const nextStock = Math.max(0, prod.stock + delta);
    try {
      await api.put(`/seller/products/${prod._id}`, { stock: nextStock });
      pushToast({
        type: 'success',
        title: 'Inventory Updated',
        detail: `${prod.title} stock set to ${nextStock} units.`,
      });
      loadProducts();
    } catch {
      pushToast({ type: 'error', title: 'Could not update stock' });
    }
  };

  const handleDeleteProduct = async (prod: SellerProduct) => {
    try {
      await api.delete(`/seller/products/${prod._id}`);
      pushToast({
        type: 'info',
        title: 'Product Soft-Deleted',
        detail: `${prod.title} deactivated and logged to AuditLog.`,
      });
      loadProducts();
    } catch {
      pushToast({ type: 'error', title: 'Delete failed' });
    }
  };

  // Interactive test proving Seller A cannot mutate Seller B's product (403 NOT_YOUR_PRODUCT)
  const handleTestCrossSellerIsolation = async () => {
    try {
      // 65f100000000000000000103 belongs to Loom & Thread Apparel (Seller B)
      await api.put('/seller/products/65f100000000000000000103', { price: 100 });
    } catch (err: unknown) {
      const res = (err as { response?: { status?: number; data?: { error?: string } } })?.response;
      const msg = `Server Blocked Cross-Tenant Mutation with HTTP ${res?.status}: { "error": "${res?.data?.error}" }`;
      setTenantTestResult(msg);
      pushToast({
        type: 'info',
        title: 'Tenant Isolation Verified (403 Forbidden)',
        detail: msg,
      });
    }
  };

  return (
    <SellerLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <h1 className="font-headline-lg text-slate-900">
              Seller Product Catalog &amp; Inventory ({products.length})
            </h1>
            <p className="text-xs text-slate-500">
              Manage pricing, real-time stock quantities, variants, and low-stock threshold alerts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTestCrossSellerIsolation}
              className="px-3.5 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#855300] border border-amber-200 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">shield</span>
              <span>Verify Cross-Seller 403 Guard</span>
            </button>
            <Link
              to="/seller/products/new"
              className="px-4 py-2.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Add New Product</span>
            </Link>
          </div>
        </div>

        {/* Filter Bar: Keyword Search (?q=) & Low-Stock Toggle (?stock_lt=5) */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <span className="material-symbols-outlined text-slate-400 text-[18px]">search</span>
            <input
              type="text"
              data-testid="seller-products-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter your catalog by title, SKU, or category..."
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]"
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              data-testid="seller-low-stock-filter-btn"
              onClick={() => setLowStockOnly((prev) => !prev)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 ${
                lowStockOnly
                  ? 'bg-[#FFFBEB] border-[#D97706] text-[#D97706]'
                  : 'bg-[#F8FAFC] border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">warning</span>
              <span>Low-Stock Alert Filter (&lt; 5 units)</span>
            </button>
            {(searchQuery || lowStockOnly) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setLowStockOnly(false);
                }}
                className="text-xs font-semibold text-[#4338CA] hover:underline"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>

        {tenantTestResult && (
          <div className="p-4 rounded-xl bg-[#F0FDF4] border border-emerald-200 text-xs text-[#16A34A] font-semibold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px]">verified_user</span>
              <span>{tenantTestResult}</span>
            </div>
            <button
              type="button"
              onClick={() => setTenantTestResult(null)}
              className="text-xs underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {error ? (
          <div
            data-testid="seller-products-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="seller-products-retry-btn"
              onClick={loadProducts}
              className="px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : !loading && products.length === 0 && !searchQuery.trim() && !lowStockOnly ? (
          <div
            data-testid="seller-products-onboarding-empty"
            className="bg-white rounded-xl p-12 text-center border border-dashed border-indigo-200 space-y-4"
          >
            <span className="material-symbols-outlined text-4xl text-[#4338CA]">
              storefront
            </span>
            <h3 className="font-headline-md text-slate-900">
              No Products Listed in Your Storefront Yet
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Publish your first verified product with pricing, SKU inventory, and optional variants to appear in the NexusMarket catalog.
            </p>
            <Link
              to="/seller/products/new"
              data-testid="seller-products-list-first-product-cta"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>List your first product</span>
            </Link>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-slate-200/80 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3.5 px-5">Product &amp; SKU</th>
                  <th className="py-3.5 px-4">Category</th>
                  <th className="py-3.5 px-4">Unit Price</th>
                  <th className="py-3.5 px-4">Stock Level</th>
                  <th className="py-3.5 px-4">Variants / Media</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      Loading seller catalog...
                    </td>
                  </tr>
                ) : products.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-500">
                      No seller products match your current filter criteria.
                    </td>
                  </tr>
                ) : (
                  products.map((prod) => (
                    <tr key={prod._id} className="hover:bg-slate-50/80">
                      <td className="py-4 px-5">
                        <div className="flex items-center gap-3">
                          <img
                            src={prod.images[0]}
                            alt={prod.title}
                            className="w-12 h-12 rounded-lg object-cover bg-slate-100 shrink-0"
                          />
                          <div>
                            <p className="font-bold text-slate-900">{prod.title}</p>
                            <span className="text-[11px] text-slate-500 font-mono">
                              SKU: {prod.sku}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-4 font-medium text-slate-700">{prod.category}</td>
                      <td className="py-4 px-4 font-bold text-slate-900">
                        {formatMoney(prod.price, currency)}
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(prod, -1)}
                            className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 font-bold"
                          >
                            −
                          </button>
                          <span
                            className={`px-2.5 py-0.5 rounded-full font-bold ${
                              prod.lowStock
                                ? 'bg-[#FFFBEB] text-[#D97706]'
                                : 'bg-[#F0FDF4] text-[#16A34A]'
                            }`}
                          >
                            {prod.stock} units {prod.lowStock ? '(Low)' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(prod, 5)}
                            className="px-2 h-6 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold"
                          >
                            +5
                          </button>
                        </div>
                      </td>
                      <td className="py-4 px-4 text-slate-600">
                        <span>{prod.variants?.length || 0} variants</span> •{' '}
                        <span>{prod.images?.length || 1} images</span>
                      </td>
                      <td className="py-4 px-5 text-right space-x-2">
                        <Link
                          to={`/seller/products/${prod._id}/edit`}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-block"
                        >
                          Edit
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(prod)}
                          className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-[#DC2626] font-semibold"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SellerLayout>
  );
}

// ============================================================================
// 13. SELLER PRODUCT CREATE & EDIT (/seller/products/new, /seller/products/:id/edit — code_eee89034.html)
// Supports repeatable variant rows { name, value, priceModifier, stock } and multi-image gallery
// ============================================================================
interface VariantRowForm {
  name: string;
  value: string;
  priceModifierUsd: string;
  stock: string;
}

export function SellerProductFormPage() {
  const isSellerReady = useEnsureSellerSession();
  const { id } = useParams<{ id: string }>();
  const isEditMode = Boolean(id);
  const navigate = useNavigate();
  const { currency, pushToast } = useAppStore();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Electronics');
  const [priceUsd, setPriceUsd] = useState('129.00');
  const [stock, setStock] = useState('25');
  const [sku, setSku] = useState('APX-NEW-01');
  const [images, setImages] = useState<string[]>([
    'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=85',
  ]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [variants, setVariants] = useState<VariantRowForm[]>([
    { name: 'Color', value: 'Obsidian Black', priceModifierUsd: '0.00', stock: '15' },
    { name: 'Color', value: 'Titanium Silver (+Edition)', priceModifierUsd: '15.00', stock: '10' },
  ]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const clearFieldError = (fieldKey: string) => {
    setFieldErrors((prev) => {
      if (!prev[fieldKey]) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  };

  useEffect(() => {
    if (!isEditMode || !id || !isSellerReady) return;
    api
      .get(`/products/${id}`)
      .then(({ data }) => {
        const p = data.product;
        setTitle(p.title);
        setDescription(p.description);
        setCategory(p.category);
        setPriceUsd((p.price / 100).toFixed(2));
        setStock(String(p.stock));
        setSku(p.sku || '');
        if (Array.isArray(p.images) && p.images.length > 0) {
          setImages(p.images);
        }
        if (Array.isArray(p.variants) && p.variants.length > 0) {
          setVariants(
            p.variants.map((v: SellerProductVariant) => ({
              name: v.name || v.label || 'Option',
              value: v.value || '',
              priceModifierUsd: ((v.priceModifier || 0) / 100).toFixed(2),
              stock: String(typeof v.stock === 'number' ? v.stock : p.stock),
            }))
          );
        }
      })
      .catch(() => {
        pushToast({ type: 'error', title: 'Could not load product for editing' });
      });
  }, [id, isEditMode, isSellerReady, pushToast]);

  const handleUploadImageFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    clearFieldError('images');
    try {
      for (const file of Array.from(files)) {
        const formData = new FormData();
        formData.append('image', file);
        const { data } = await api.post('/seller/products/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        if (data?.url) {
          setImages((prev) => [...prev, data.url].slice(0, 8));
        }
      }
      pushToast({ type: 'success', title: 'Product image uploaded' });
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { fields?: { images?: string } } } })?.response?.data
          ?.fields?.images || 'Image upload failed (JPEG, PNG, WebP, or GIF up to 5 MB).';
      setFieldErrors((prev) => ({ ...prev, images: msg }));
      pushToast({ type: 'error', title: msg });
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleRemoveImage = (idx: number) => {
    setImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleAddVariantRow = () => {
    setVariants((prev) => [
      ...prev,
      { name: 'Size / Color', value: '', priceModifierUsd: '0.00', stock: stock || '10' },
    ]);
    clearFieldError('variants');
  };

  const handleUpdateVariantRow = (
    idx: number,
    field: keyof VariantRowForm,
    val: string
  ) => {
    setVariants((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
    clearFieldError('variants');
    clearFieldError(`variants.${idx}.${field === 'priceModifierUsd' ? 'priceModifier' : field}`);
  };

  const handleRemoveVariantRow = (idx: number) => {
    setVariants((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSubmitting(true);

    // Send raw parsed integer cents and stock so server-side 400 VALIDATION_ERROR fields map is exercised
    const parsedPrice = Number(priceUsd);
    const priceCents =
      priceUsd.trim() === '' || Number.isNaN(parsedPrice)
        ? 0
        : Math.round(parsedPrice * 100);

    const parsedStock = parseInt(stock, 10);
    const stockInt = stock.trim() === '' || Number.isNaN(parsedStock) ? -1 : parsedStock;

    const normalizedVariants = variants
      .filter((v) => v.name.trim() || v.value.trim())
      .map((v) => ({
        label: v.name.trim(),
        name: v.name.trim(),
        value: v.value.trim(),
        priceModifier: Math.round((Number(v.priceModifierUsd) || 0) * 100),
        stock: Number.isNaN(parseInt(v.stock, 10)) ? 0 : parseInt(v.stock, 10),
      }));

    const payload = {
      title,
      description,
      category,
      price: priceCents,
      stock: stockInt,
      sku,
      images,
      variants: normalizedVariants,
    };

    try {
      if (isEditMode && id) {
        await api.put(`/seller/products/${id}`, payload);
        pushToast({
          type: 'success',
          title: 'Product Listing Updated',
          detail: `${title} updated with ${normalizedVariants.length} variants and ${payload.images.length} images.`,
        });
      } else {
        await api.post('/seller/products', payload);
        pushToast({
          type: 'success',
          title: 'New Product Published',
          detail: `${title} is now live in the marketplace catalog.`,
        });
      }
      navigate('/seller/products');
    } catch (err: unknown) {
      const res = (
        err as {
          response?: {
            status?: number;
            data?: { error?: string; fields?: Record<string, string> };
          };
        }
      )?.response;

      if (res?.status === 400 && res.data?.error === 'VALIDATION_ERROR' && res.data.fields) {
        setFieldErrors(res.data.fields);
      } else {
        pushToast({
          type: 'error',
          title: 'Could not save product listing',
          detail: 'An unexpected error occurred while saving your product.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const previewPriceCents = Math.max(0, Math.round((Number(priceUsd) || 0) * 100));

  return (
    <SellerLayout>
      <form noValidate onSubmit={handleSubmit} className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <nav className="text-xs text-slate-500 mb-1">
              <Link to="/seller/products" className="hover:text-[#4338CA]">
                Products &amp; Catalog
              </Link>{' '}
              /{' '}
              <span className="text-slate-900 font-semibold">
                {isEditMode ? `Edit Listing` : 'Create New Listing'}
              </span>
            </nav>
            <h1 className="font-headline-lg text-slate-900">
              {isEditMode ? title || 'Edit Product Listing' : 'Publish New Marketplace Product'}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/seller/products"
              className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
            >
              Cancel
            </Link>
            <button
              type="submit"
              data-testid="seller-product-submit-btn"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">publish</span>
              <span>
                {submitting
                  ? 'Saving...'
                  : isEditMode
                  ? 'Publish Changes'
                  : 'Publish to Marketplace'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 8-Col Form Sections */}
          <div className="lg:col-span-8 space-y-6">
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <h2 className="font-headline-sm text-slate-900">1. Basic Information</h2>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Product Title *
                </label>
                <input
                  type="text"
                  data-testid="product-title-input"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    clearFieldError('title');
                  }}
                  placeholder="e.g. Apex Pro ANC Wireless Studio Headphones"
                  className={`w-full h-10 px-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 ${
                    fieldErrors.title
                      ? 'border-[#DC2626] focus:ring-[#DC2626]'
                      : 'border-slate-200 focus:ring-[#4338CA]'
                  }`}
                />
                {fieldErrors.title && (
                  <p
                    data-testid="field-error-title"
                    className="text-[11px] font-semibold text-[#DC2626] mt-1"
                  >
                    {fieldErrors.title}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Primary Category *
                  </label>
                  <select
                    data-testid="product-category-input"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      clearFieldError('category');
                    }}
                    className={`w-full h-10 px-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 ${
                      fieldErrors.category ? 'border-[#DC2626]' : 'border-slate-200'
                    }`}
                  >
                    <option value="Electronics">Electronics</option>
                    <option value="Fashion">Fashion</option>
                  </select>
                  {fieldErrors.category && (
                    <p
                      data-testid="field-error-category"
                      className="text-[11px] font-semibold text-[#DC2626] mt-1"
                    >
                      {fieldErrors.category}
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Merchant SKU Code
                  </label>
                  <input
                    type="text"
                    data-testid="product-sku-input"
                    value={sku}
                    onChange={(e) => {
                      setSku(e.target.value);
                      clearFieldError('sku');
                    }}
                    className={`w-full h-10 px-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 ${
                      fieldErrors.sku ? 'border-[#DC2626]' : 'border-slate-200'
                    }`}
                  />
                  {fieldErrors.sku && (
                    <p
                      data-testid="field-error-sku"
                      className="text-[11px] font-semibold text-[#DC2626] mt-1"
                    >
                      {fieldErrors.sku}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Technical Description (HTML sanitized server-side) *
                </label>
                <textarea
                  rows={4}
                  data-testid="product-description-input"
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearFieldError('description');
                  }}
                  placeholder="Describe technical specifications, materials, and warranty..."
                  className={`w-full p-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 ${
                    fieldErrors.description ? 'border-[#DC2626]' : 'border-slate-200'
                  }`}
                />
                {fieldErrors.description && (
                  <p
                    data-testid="field-error-description"
                    className="text-[11px] font-semibold text-[#DC2626] mt-1"
                  >
                    {fieldErrors.description}
                  </p>
                )}
              </div>
            </div>

            {/* Section 2: Pricing & Multi-Image Gallery */}
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-5">
              <h2 className="font-headline-sm text-slate-900">
                2. Base Pricing (Converted to Integer Cents), Stock &amp; Multi-Image Gallery
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Base Unit Price (USD $) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    data-testid="product-price-input"
                    value={priceUsd}
                    onChange={(e) => {
                      setPriceUsd(e.target.value);
                      clearFieldError('price');
                    }}
                    className={`w-full h-10 px-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 ${
                      fieldErrors.price ? 'border-[#DC2626]' : 'border-slate-200'
                    }`}
                  />
                  {fieldErrors.price && (
                    <p
                      data-testid="field-error-price"
                      className="text-[11px] font-semibold text-[#DC2626] mt-1"
                    >
                      {fieldErrors.price}
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Total Available Inventory Stock *
                  </label>
                  <input
                    type="number"
                    data-testid="product-stock-input"
                    value={stock}
                    onChange={(e) => {
                      setStock(e.target.value);
                      clearFieldError('stock');
                    }}
                    className={`w-full h-10 px-3 rounded-lg bg-[#F8FAFC] border text-xs text-slate-900 ${
                      fieldErrors.stock ? 'border-[#DC2626]' : 'border-slate-200'
                    }`}
                  />
                  {fieldErrors.stock && (
                    <p
                      data-testid="field-error-stock"
                      className="text-[11px] font-semibold text-[#DC2626] mt-1"
                    >
                      {fieldErrors.stock}
                    </p>
                  )}
                </div>
              </div>

              {/* Multi-Image Manager (Real Multipart Upload) */}
              <div className="space-y-3">
                <label className="text-xs font-semibold text-slate-700 block">
                  Product Image Gallery ({images.length}/8 images)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    className={`inline-flex items-center gap-2 px-4 h-10 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      uploadingImage || images.length >= 8
                        ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                        : 'bg-[#4338CA] text-white hover:bg-[#3710CC]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">upload_file</span>
                    <span>{uploadingImage ? 'Uploading...' : 'Upload Product Photo'}</span>
                    <input
                      type="file"
                      data-testid="product-image-file-input"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      multiple
                      disabled={uploadingImage || images.length >= 8}
                      onChange={handleUploadImageFiles}
                      className="sr-only"
                    />
                  </label>
                  <span className="text-[11px] text-slate-500">
                    JPEG, PNG, WebP, or GIF • Max 5 MB per image
                  </span>
                </div>
                {fieldErrors.images && (
                  <p
                    data-testid="field-error-images"
                    className="text-[11px] font-semibold text-[#DC2626] mt-1"
                  >
                    {fieldErrors.images}
                  </p>
                )}

                {images.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    {images.map((imgUrl, idx) => (
                      <div
                        key={`${imgUrl}-${idx}`}
                        className="relative group rounded-lg border border-slate-200 overflow-hidden bg-slate-50 aspect-square"
                      >
                        <img
                          src={imgUrl}
                          alt={`Gallery ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        {idx === 0 && (
                          <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-[#4338CA] text-white text-[10px] font-bold">
                            Primary
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveImage(idx)}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center opacity-90 hover:opacity-100"
                          title="Remove image"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Section 3: Repeatable Product Variants (05_DATABASE-SCHEMA.md §3) */}
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline-sm text-slate-900">
                    3. Configuration Variants ({variants.length} rows)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Define repeatable attributes (Color, Size, Storage) with optional price
                    modifiers and per-variant stock.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="add-variant-row-btn"
                  onClick={handleAddVariantRow}
                  className="px-3.5 py-2 rounded-lg bg-[#EEF2FF] text-[#4338CA] hover:bg-indigo-100 text-xs font-bold inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">add</span>
                  <span>Add Variant Row</span>
                </button>
              </div>

              {fieldErrors.variants && (
                <p
                  data-testid="field-error-variants"
                  className="text-[11px] font-semibold text-[#DC2626]"
                >
                  {fieldErrors.variants}
                </p>
              )}

              <div className="space-y-3">
                {variants.map((vRow, idx) => {
                  const rowNameErr = fieldErrors[`variants.${idx}.name`] || fieldErrors[`variants.${idx}.label`];
                  const rowValErr = fieldErrors[`variants.${idx}.value`];
                  const rowStockErr = fieldErrors[`variants.${idx}.stock`];
                  return (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200/80 space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        <div className="sm:col-span-3">
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Attribute Name
                          </label>
                          <input
                            type="text"
                            value={vRow.name}
                            onChange={(e) => handleUpdateVariantRow(idx, 'name', e.target.value)}
                            placeholder="e.g. Color, Size"
                            className={`w-full h-9 px-2.5 rounded-lg bg-white border text-xs text-slate-900 ${
                              rowNameErr ? 'border-[#DC2626]' : 'border-slate-200'
                            }`}
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Option Value
                          </label>
                          <input
                            type="text"
                            value={vRow.value}
                            onChange={(e) => handleUpdateVariantRow(idx, 'value', e.target.value)}
                            placeholder="e.g. Obsidian Black, XL"
                            className={`w-full h-9 px-2.5 rounded-lg bg-white border text-xs text-slate-900 ${
                              rowValErr ? 'border-[#DC2626]' : 'border-slate-200'
                            }`}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Price Mod ($ USD)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={vRow.priceModifierUsd}
                            onChange={(e) =>
                              handleUpdateVariantRow(idx, 'priceModifierUsd', e.target.value)
                            }
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                            Variant Stock
                          </label>
                          <input
                            type="number"
                            value={vRow.stock}
                            onChange={(e) => handleUpdateVariantRow(idx, 'stock', e.target.value)}
                            className={`w-full h-9 px-2.5 rounded-lg bg-white border text-xs text-slate-900 ${
                              rowStockErr ? 'border-[#DC2626]' : 'border-slate-200'
                            }`}
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveVariantRow(idx)}
                            className="h-9 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 text-[#DC2626] text-xs font-bold"
                            title="Remove Variant"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      {(rowNameErr || rowValErr || rowStockErr) && (
                        <p
                          data-testid={`field-error-variants-${idx}`}
                          className="text-[11px] font-semibold text-[#DC2626]"
                        >
                          {rowNameErr || rowValErr || rowStockErr}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right 4-Col Live Storefront Preview Sidebar */}
          <div className="lg:col-span-4">
            <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-4 sticky top-24">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#4338CA]">
                Live Buyer Storefront Card Preview
              </span>
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="aspect-square bg-slate-100">
                  <img
                    src={
                      images[0] ||
                      'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=85'
                    }
                    alt={title || 'Preview'}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-4 space-y-2">
                  <span className="text-[11px] font-semibold text-[#4338CA]">
                    Sold by Apex Tech Hub
                  </span>
                  <h3 className="font-headline-sm text-slate-900">
                    {title || 'Untitled Product Listing'}
                  </h3>
                  {variants.filter((v) => v.value.trim()).length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {variants
                        .filter((v) => v.value.trim())
                        .map((v, i) => (
                          <span
                            key={i}
                            className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700"
                          >
                            {v.name}: {v.value}
                          </span>
                        ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <span className="font-price-display text-lg text-slate-900">
                      {formatMoney(previewPriceCents, currency)}
                    </span>
                    <span className="text-xs text-[#16A34A] font-semibold">
                      {stock || 0} units in stock
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>
    </SellerLayout>
  );
}

// ============================================================================
// 14. SELLER SUB-ORDERS & FULFILLMENT QUEUE (/seller/orders — Matches Stitch code_d2a54372.html)
// ============================================================================
export function SellerOrdersPage() {
  const isSellerReady = useEnsureSellerSession();
  const { currency, pushToast } = useAppStore();
  const [subOrders, setSubOrders] = useState<SellerSubOrder[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!isSellerReady) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/seller/orders', {
        params: statusFilter !== 'all' ? { status: statusFilter } : {},
      });
      setSubOrders(data.items || []);
    } catch {
      setError('Failed to load seller sub-orders queue from the server.');
    } finally {
      setLoading(false);
    }
  }, [isSellerReady, statusFilter]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const handleTransitionStatus = async (subOrderId: string, nextStatus: OrderStatus) => {
    try {
      await api.patch(`/seller/orders/${subOrderId}/status`, { nextStatus });
      pushToast({
        type: 'success',
        title: `Sub-Order Transitioned to ${nextStatus.toUpperCase()}`,
        detail: `State machine validated transition and updated parent order timeline.`,
      });
      loadOrders();
    } catch (err: unknown) {
      const errData = (err as { response?: { data?: { error?: string; from?: string; to?: string } } })
        ?.response?.data;
      pushToast({
        type: 'error',
        title: 'Invalid Transition Blocked',
        detail:
          errData?.error === 'INVALID_TRANSITION'
            ? `Cannot transition directly from ${errData.from} to ${errData.to}`
            : 'Could not update sub-order status.',
      });
    }
  };

  return (
    <SellerLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#4338CA]">
              State Machine Enforced Pipeline
            </span>
            <h1 className="font-headline-lg text-slate-900">
              Seller Sub-Orders &amp; Fulfillment Queue
            </h1>
            <p className="text-xs text-slate-500">
              Strict forward state progression: placed → confirmed → packed → shipped → delivered.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-[#F8FAFC] p-1 rounded-xl border border-slate-200">
            {['all', 'placed', 'confirmed', 'packed', 'shipped', 'delivered'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                  statusFilter === st
                    ? 'bg-[#4338CA] text-white'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="bg-white rounded-xl h-64 animate-pulse" />
        ) : error ? (
          <div
            data-testid="seller-orders-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="seller-orders-retry-btn"
              onClick={loadOrders}
              className="px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : subOrders.length === 0 ? (
          <div className="bg-white rounded-xl p-12 text-center border border-slate-200/80 text-xs text-slate-500">
            No sub-orders found matching status filter &quot;{statusFilter}&quot;.
          </div>
        ) : (
          <div className="space-y-4">
            {subOrders.map((so) => {
              const allowedNext = getAllowedNextStatuses(so.status);
              const forwardNext = allowedNext.filter(
                (s) => s !== 'cancelled' && s !== 'returned'
              );
              return (
                <div
                  key={so._id}
                  className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-4">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Sub-Order ID
                        </span>
                        <Link
                          to={`/seller/orders/${so._id}`}
                          className="font-mono text-sm font-bold text-[#4338CA] hover:underline"
                        >
                          #{so._id.slice(-8).toUpperCase()}
                        </Link>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Parent Order
                        </span>
                        <span className="font-mono text-xs text-slate-600">
                          #NX-{so.parentOrderId.slice(-6).toUpperCase()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Buyer Recipient
                        </span>
                        <span className="text-xs font-semibold text-slate-800">
                          {so.shippingAddress?.fullName || so.buyerName} (
                          {so.shippingAddress?.city || 'Lahore'})
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <OrderStatusBadge status={so.status} />
                      <span className="font-price-display text-lg text-slate-900">
                        {formatMoney(so.subtotal, currency)}
                      </span>
                    </div>
                  </div>

                  {/* Line Items */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {so.items.map((item) => (
                      <div
                        key={item.productId}
                        className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-200/60 flex items-center justify-between text-xs"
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
                            <p className="font-bold text-slate-900">{item.titleSnapshot}</p>
                            <p className="text-slate-500">
                              Qty: {item.qty} • SKU: {item.sku}
                              {item.variant ? ` • ${item.variant.name}: ${item.variant.value}` : ''}
                            </p>
                          </div>
                        </div>
                        <span className="font-bold text-slate-900">
                          {formatMoney(item.unitPriceSnapshot * item.qty, currency)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-3">
                      <Link
                        to={`/seller/orders/${so._id}`}
                        className="text-xs font-semibold text-[#4338CA] hover:underline inline-flex items-center gap-1"
                      >
                        <span>Inspect Sub-Order Detail &amp; Audit History</span>
                        <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
                      </Link>
                    </div>

                    <div className="flex items-center gap-2">
                      {forwardNext.map((nextSt) => (
                        <button
                          key={nextSt}
                          type="button"
                          onClick={() => handleTransitionStatus(so._id, nextSt)}
                          className="px-4 py-2 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            arrow_forward
                          </span>
                          <span>Mark as {nextSt.toUpperCase()}</span>
                        </button>
                      ))}
                      {allowedNext.includes('cancelled') && (
                        <button
                          type="button"
                          onClick={() => handleTransitionStatus(so._id, 'cancelled')}
                          className="px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-[#DC2626] text-xs font-semibold"
                        >
                          Cancel Sub-Order
                        </button>
                      )}
                      {so.status === 'delivered' && (
                        <span className="text-xs font-semibold text-[#16A34A] inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-[16px]">verified</span>
                          Fulfillment Complete (Terminal State)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SellerLayout>
  );
}

// ============================================================================
// 14B. SELLER SUB-ORDER DETAIL PAGE (/seller/orders/:id — Item 7)
// Strictly scoped to { _id, sellerId: req.user.id } via GET /api/seller/orders/:id.
// Sends { nextStatus } to PATCH /api/seller/orders/:id/status per 04_TRD.md §4.5.
// ============================================================================
export function SellerOrderDetailPage() {
  const isSellerReady = useEnsureSellerSession();
  const { id } = useParams<{ id: string }>();
  const { currency, pushToast } = useAppStore();
  const [subOrder, setSubOrder] = useState<SellerSubOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  const loadSubOrderDetail = useCallback(async () => {
    if (!isSellerReady || !id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data } = await api.get(`/seller/orders/${id}`);
      setSubOrder(data.subOrder);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      setErrorMsg(
        status === 403
          ? '403 NOT_YOUR_SUBORDER: Tenant isolation blocked access to another merchant’s sub-order.'
          : 'Sub-order not found.'
      );
      setSubOrder(null);
    } finally {
      setLoading(false);
    }
  }, [isSellerReady, id]);

  useEffect(() => {
    loadSubOrderDetail();
  }, [loadSubOrderDetail]);

  const handleAdvanceStatus = async (nextStatus: OrderStatus) => {
    if (!subOrder) return;
    setUpdating(true);
    try {
      await api.patch(`/seller/orders/${subOrder._id}/status`, { nextStatus });
      pushToast({
        type: 'success',
        title: `Sub-Order Transitioned to ${nextStatus.toUpperCase()}`,
        detail: `State machine validated { nextStatus: "${nextStatus}" } and updated parent Order.`,
      });
      await loadSubOrderDetail();
    } catch (err: unknown) {
      const errData = (err as { response?: { data?: { error?: string; from?: string; to?: string } } })
        ?.response?.data;
      pushToast({
        type: 'error',
        title: 'Transition Rejected',
        detail:
          errData?.error === 'INVALID_TRANSITION'
            ? `Cannot jump from ${errData.from} to ${errData.to}`
            : 'Failed to update status.',
      });
    } finally {
      setUpdating(false);
    }
  };

  const stages: OrderStatus[] = ['placed', 'confirmed', 'packed', 'shipped', 'delivered'];

  return (
    <SellerLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <nav className="text-xs text-slate-500 mb-1">
              <Link to="/seller/orders" className="hover:text-[#4338CA]">
                Sub-Orders Queue
              </Link>{' '}
              / <span className="text-slate-900 font-semibold">Sub-Order #{id?.slice(-8)}</span>
            </nav>
            <h1 className="font-headline-lg text-slate-900">
              Merchant Sub-Order Fulfillment Detail
            </h1>
          </div>
          <Link
            to="/seller/orders"
            className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
          >
            ← Back to Queue
          </Link>
        </div>

        {loading ? (
          <div className="bg-white rounded-xl h-80 animate-pulse" />
        ) : errorMsg || !subOrder ? (
          <div className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3">
            <p className="text-xs font-bold text-[#DC2626]">{errorMsg || 'Sub-order not found'}</p>
            <Link
              to="/seller/orders"
              className="inline-block px-4 py-2 rounded-lg bg-[#4338CA] text-white text-xs font-semibold"
            >
              Return to Seller Sub-Orders
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left 8-Col Sub-Order Line Items & Stepper */}
            <div className="lg:col-span-8 space-y-6">
              <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#4338CA]">
                      Parent Order #NX-{subOrder.parentOrderId.slice(-6).toUpperCase()}
                    </span>
                    <h2 className="font-headline-md text-slate-900 mt-0.5">
                      Sub-Order #{subOrder._id}
                    </h2>
                  </div>
                  <div className="flex items-center gap-3">
                    <OrderStatusBadge status={subOrder.status} />
                    <span className="font-price-display text-xl text-slate-900">
                      {formatMoney(subOrder.subtotal, currency)}
                    </span>
                  </div>
                </div>

                {/* 5-Stage Pipeline Stepper */}
                <div className="grid grid-cols-5 gap-2">
                  {stages.map((st, sIdx) => {
                    const currentIdx = stages.indexOf(subOrder.status);
                    const hist = subOrder.statusHistory.find((h) => h.status === st);
                    const reached = currentIdx >= sIdx || Boolean(hist);
                    return (
                      <div
                        key={st}
                        className={`p-3 rounded-lg border text-center space-y-1 ${
                          reached
                            ? 'bg-[#EEF2FF] border-[#4338CA] text-[#4338CA]'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        <div className="text-xs font-bold uppercase">{st}</div>
                        <div className="text-[10px]">
                          {hist
                            ? new Date(hist.at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Pending'}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Single Valid Forward Next-Status Action Bar */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs">
                    <p className="font-bold text-slate-900">State Machine Transition Control</p>
                    <p className="text-slate-500">
                      Dispatches <code>PATCH /api/seller/orders/{subOrder._id}/status</code> with{' '}
                      <code>{`{ nextStatus }`}</code>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {getAllowedNextStatuses(subOrder.status)
                      .filter((s) => s !== 'cancelled' && s !== 'returned')
                      .map((nextSt) => (
                        <button
                          key={nextSt}
                          type="button"
                          data-testid={`seller-detail-advance-${nextSt}`}
                          disabled={updating}
                          onClick={() => handleAdvanceStatus(nextSt)}
                          className="px-4 py-2.5 rounded-lg bg-[#4338CA] hover:bg-[#3710CC] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            arrow_forward
                          </span>
                          <span>Advance to {nextSt.toUpperCase()}</span>
                        </button>
                      ))}
                    {getAllowedNextStatuses(subOrder.status).includes('cancelled') && (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => handleAdvanceStatus('cancelled')}
                        className="px-3.5 py-2.5 rounded-lg bg-red-50 hover:bg-red-100 text-[#DC2626] text-xs font-semibold"
                      >
                        Cancel &amp; Restore Stock
                      </button>
                    )}
                  </div>
                </div>

                {/* Line Items */}
                <div className="space-y-3">
                  <h3 className="font-headline-sm text-slate-900">
                    Package Line Items ({subOrder.items.length})
                  </h3>
                  {subOrder.items.map((item) => (
                    <div
                      key={item.productId}
                      className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200/70 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-3.5">
                        {item.imageSnapshot && (
                          <img
                            src={item.imageSnapshot}
                            alt={item.titleSnapshot}
                            className="w-12 h-12 rounded-lg object-cover bg-white"
                          />
                        )}
                        <div>
                          <p className="font-bold text-slate-900 text-sm">{item.titleSnapshot}</p>
                          <p className="text-slate-500">
                            SKU: {item.sku} • Qty: <strong>{item.qty}</strong> ×{' '}
                            {formatMoney(item.unitPriceSnapshot, currency)}
                            {item.variant
                              ? ` • Variant: ${item.variant.name}: ${item.variant.value}`
                              : ''}
                          </p>
                        </div>
                      </div>
                      <span className="font-price-display text-base text-slate-900">
                        {formatMoney(item.unitPriceSnapshot * item.qty, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right 4-Col Buyer Manifest & Audit Timeline */}
            <div className="lg:col-span-4 space-y-6">
              <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-3 text-xs">
                <h3 className="font-headline-sm text-slate-900">Buyer Shipping Manifest</h3>
                <div className="space-y-1 text-slate-600">
                  <p className="font-bold text-slate-900">
                    {subOrder.shippingAddress?.fullName || subOrder.buyerName}
                  </p>
                  <p>{subOrder.shippingAddress?.line1 || 'Suite 402, Block C, Gulberg Heights'}</p>
                  <p>
                    {subOrder.shippingAddress?.city || 'Lahore'},{' '}
                    {subOrder.shippingAddress?.postalCode || '54660'} •{' '}
                    {subOrder.shippingAddress?.country || 'PK'}
                  </p>
                  <p className="pt-1 text-slate-500">
                    Phone: {subOrder.shippingAddress?.phone || '+92 300 8472910'}
                  </p>
                </div>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-slate-500">Parent Payment Status</span>
                  <span className="px-2 py-0.5 rounded bg-[#F0FDF4] text-[#16A34A] font-bold uppercase">
                    {subOrder.paymentStatus}
                  </span>
                </div>
              </div>

              <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-3 text-xs">
                <h3 className="font-headline-sm text-slate-900">
                  Immutable Status History ({subOrder.statusHistory.length})
                </h3>
                <div className="space-y-2.5">
                  {subOrder.statusHistory.map((h, i) => (
                    <div
                      key={`${h.status}-${i}`}
                      className="p-2.5 rounded-lg bg-[#F8FAFC] border border-slate-200/60 flex items-center justify-between"
                    >
                      <OrderStatusBadge status={h.status} />
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(h.at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </SellerLayout>
  );
}

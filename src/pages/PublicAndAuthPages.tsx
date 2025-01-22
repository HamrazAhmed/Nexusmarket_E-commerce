import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.ts';
import { useAppStore, formatMoney, type SelectedVariant } from '../store/useAppStore.ts';
import { BuyerLayout } from '../components/MarketplaceLayout.tsx';

export interface ProductVariantOption {
  label: string;
  name?: string;
  value: string;
  priceModifier?: number;
  stock?: number;
}

export interface ProductItem {
  _id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  images: string[];
  variants: ProductVariantOption[];
  avgRating: number;
  reviewCount: number;
  active: boolean;
  sku: string;
}

export interface ReviewItem {
  _id: string;
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  text: string;
  flagged: boolean;
  flagReasons: string[];
  createdAt: string;
}

// ============================================================================
// 1. HOME & LANDING PAGE (/ — Matches Stitch code_f8f795e4.html)
// ============================================================================
export function HomePage() {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { currency, updateCartItem, pushToast, switchPersona } = useAppStore();
  const navigate = useNavigate();

  const loadFeatured = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get('/products?limit=8')
      .then(({ data }) => {
        setProducts(data.items || []);
        setLoading(false);
      })
      .catch(() => {
        setError('Unable to load featured marketplace products.');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadFeatured();
  }, [loadFeatured]);

  const handleQuickAdd = async (p: ProductItem) => {
    try {
      await updateCartItem(p._id, 1);
      pushToast({
        type: 'success',
        title: 'Added to Multi-Vendor Cart',
        detail: `${p.title} (${p.sellerName})`,
      });
    } catch {
      pushToast({
        type: 'error',
        title: 'Could not add item',
        detail: 'Please check stock availability.',
      });
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-10">
        {/* Hero Split Banner */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-8 rounded-xl bg-gradient-to-br from-[#3710CC] to-[#4F46E5] text-white p-8 lg:p-10 flex flex-col justify-between relative overflow-hidden shadow-sm">
            <div className="space-y-4 max-w-xl relative z-10">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-sm text-xs font-semibold">
                <span className="material-symbols-outlined text-[16px] text-[#FFB95F]">
                  bolt
                </span>
                <span>Multi-Vendor Split Checkout &amp; Atomic Inventory Engine</span>
              </div>
              <h1 className="font-headline-xl text-white leading-tight">
                One Unified Checkout. Direct Multi-Merchant Fulfillment.
              </h1>
              <p className="text-sm text-indigo-100 leading-relaxed">
                Shop verified global &amp; regional merchants in a single cart. Our escrow engine
                atomically locks stock at checkout and splits your purchase into independently
                tracked merchant sub-orders.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-6 relative z-10">
              <Link
                to="/products"
                className="px-6 py-3 rounded-lg bg-[#FEA619] hover:bg-[#FFB95F] text-[#2A1700] font-semibold text-sm transition-colors shadow-sm inline-flex items-center gap-2"
              >
                <span>Explore Verified Catalog</span>
                <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
              </Link>
              <Link
                to="/cart"
                className="px-5 py-3 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold text-sm transition-colors inline-flex items-center gap-2"
              >
                <span className="material-symbols-outlined text-[18px]">shopping_bag</span>
                <span>View Split-Vendor Cart</span>
              </Link>
            </div>
          </div>

          {/* Right 4-Col Role & Architecture Interactive Spotlight */}
          <div className="lg:col-span-4 bg-white rounded-xl p-6 border border-slate-200/80 flex flex-col justify-between space-y-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#3710CC]">
                Interactive Role Portals
              </span>
              <h2 className="font-headline-md text-slate-900 mt-1">
                Test All 3 Marketplace Personas
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Switch seamlessly between Buyer, Seller, and Admin views backed by live JWT tokens
                and strict tenant isolation.
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => navigate('/cart')}
                className="w-full p-3 rounded-lg bg-[#F8F9FA] hover:bg-[#EAEDFF] border border-slate-200/80 flex items-center justify-between text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#3710CC] text-white flex items-center justify-center">
                    <span className="material-symbols-outlined text-[18px]">shopping_cart</span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      1. Buyer Multi-Vendor Checkout
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Splits cart across Apex Tech &amp; Loom Apparel
                    </p>
                  </div>
                </div>
                <span className="material-symbols-outlined text-slate-400 text-[18px]">
                  chevron_right
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  await switchPersona('seller');
                  navigate('/seller/orders');
                }}
                className="w-full p-3 rounded-lg bg-[#F8F9FA] hover:bg-[#EAEDFF] border border-slate-200/80 flex items-center justify-between text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#0043B5] text-white flex items-center justify-center">
                    <span className="material-symbols-outlined text-[18px]">conveyor_belt</span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      2. Seller Fulfillment &amp; Inventory
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Advance Sub-Orders: placed → confirmed → shipped
                    </p>
                  </div>
                </div>
                <span className="material-symbols-outlined text-slate-400 text-[18px]">
                  chevron_right
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  await switchPersona('admin');
                  navigate('/admin/flagged-reviews');
                }}
                className="w-full p-3 rounded-lg bg-[#F8F9FA] hover:bg-[#EAEDFF] border border-slate-200/80 flex items-center justify-between text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#855300] text-white flex items-center justify-center">
                    <span className="material-symbols-outlined text-[18px]">gavel</span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      3. Admin Fraud &amp; Seller Compliance
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Moderate flagged reviews &amp; suspend sellers
                    </p>
                  </div>
                </div>
                <span className="material-symbols-outlined text-slate-400 text-[18px]">
                  chevron_right
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Featured Verified Products Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-headline-lg text-slate-900">
                Featured Multi-Vendor Products
              </h2>
              <p className="text-xs text-slate-500">
                Direct inventory from verified merchants with real-time stock counters
              </p>
            </div>
            <Link
              to="/products"
              className="text-xs font-semibold text-[#3710CC] hover:underline flex items-center gap-1"
            >
              <span>View All Products</span>
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="bg-white rounded-lg p-4 h-80 animate-pulse" />
              ))}
            </div>
          ) : error ? (
            <div
              data-testid="home-error-state"
              className="bg-white rounded-xl p-8 text-center border border-red-200 space-y-3"
            >
              <span className="material-symbols-outlined text-3xl text-[#DC2626]">
                cloud_off
              </span>
              <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
              <button
                type="button"
                data-testid="home-retry-btn"
                onClick={loadFeatured}
                className="px-4 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : products.length === 0 ? (
            <div className="bg-white rounded-xl p-8 text-center border border-slate-200/80 text-xs text-slate-500">
              No featured products are currently active.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {products.map((product) => (
                <div
                  key={product._id}
                  className="bg-white rounded-lg border border-slate-200/70 overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow"
                >
                  <div>
                    <Link
                      to={`/products/${product._id}`}
                      className="block relative aspect-square bg-[#F3F4F5] overflow-hidden"
                    >
                      <img
                        src={product.images[0]}
                        alt={product.title}
                        className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-white/90 backdrop-blur-sm text-[11px] font-semibold text-slate-800">
                        {product.category}
                      </span>
                      {product.stock < 5 && product.stock > 0 && (
                        <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded bg-[#FFFBEB] text-[#D97706] text-[11px] font-bold">
                          Only {product.stock} left in stock
                        </span>
                      )}
                    </Link>

                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-[#3710CC] truncate">
                          Sold by {product.sellerName}
                        </span>
                        <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700">
                          <span className="material-symbols-outlined text-[14px] text-[#FEA619]">
                            star
                          </span>
                          {product.avgRating.toFixed(1)} ({product.reviewCount})
                        </span>
                      </div>

                      <Link
                        to={`/products/${product._id}`}
                        className="font-headline-sm text-slate-900 hover:text-[#3710CC] line-clamp-2 block"
                      >
                        {product.title}
                      </Link>
                    </div>
                  </div>

                  <div className="px-4 pb-4 pt-2 flex items-center justify-between border-t border-slate-100">
                    <div>
                      <span className="font-price-display text-lg text-slate-900">
                        {formatMoney(product.price, currency)}
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {product.stock > 0 ? `${product.stock} units available` : 'Out of Stock'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={product.stock === 0}
                      onClick={() => handleQuickAdd(product)}
                      className="px-3 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[16px]">add_shopping_cart</span>
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 2. PRODUCT CATALOG & FILTERS PAGE (/products — Matches Stitch code_a697a8d8.html)
// ============================================================================
export function CatalogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [sellers, setSellers] = useState<{ sellerId: string; sellerName: string }[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState(searchParams.get('q') || '');
  const [category, setCategory] = useState(searchParams.get('category') || 'All');
  const [sellerId, setSellerId] = useState(searchParams.get('sellerId') || '');
  const [minRating, setMinRating] = useState(searchParams.get('minRating') || '');
  const [maxPriceUsd, setMaxPriceUsd] = useState(searchParams.get('maxPriceUsd') || '');
  const [sort, setSort] = useState(searchParams.get('sort') || 'newest');
  const [page, setPage] = useState<number>(
    Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
  );
  const limit = 6;

  const { currency, updateCartItem, pushToast } = useAppStore();

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number> = { sort, page, limit };
      if (q.trim()) params.q = q.trim();
      if (category && category !== 'All') params.category = category;
      if (sellerId) params.sellerId = sellerId;
      if (minRating) params.minRating = Number(minRating);
      if (maxPriceUsd && Number(maxPriceUsd) > 0) {
        params.maxPrice = Math.round(Number(maxPriceUsd) * 100);
      }
      const { data } = await api.get('/products', { params });
      setProducts(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
      if (Array.isArray(data.sellers)) {
        setSellers(data.sellers);
      }
    } catch {
      setError('Failed to load catalog listings. Please try again.');
      setProducts([]);
    } finally {
      setLoading(false);
    }
  }, [q, category, sellerId, minRating, maxPriceUsd, sort, page]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const syncSearchParams = (nextPage: number) => {
    const next = new URLSearchParams();
    if (q.trim()) next.set('q', q.trim());
    if (category !== 'All') next.set('category', category);
    if (sellerId) next.set('sellerId', sellerId);
    if (minRating) next.set('minRating', minRating);
    if (maxPriceUsd) next.set('maxPriceUsd', maxPriceUsd);
    if (sort !== 'newest') next.set('sort', sort);
    if (nextPage > 1) next.set('page', String(nextPage));
    setSearchParams(next);
  };

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    syncSearchParams(1);
  };

  const handleClearFilters = () => {
    setQ('');
    setCategory('All');
    setSellerId('');
    setMinRating('');
    setMaxPriceUsd('');
    setSort('newest');
    setPage(1);
    setSearchParams({});
  };

  const handlePageChange = (newPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, newPage));
    setPage(clamped);
    syncSearchParams(clamped);
  };

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200/80">
          <div>
            <nav className="text-xs text-slate-500 mb-1">
              <Link to="/" className="hover:text-[#3710CC]">
                Home
              </Link>{' '}
              / <span className="text-slate-900 font-semibold">Verified Multi-Vendor Catalog</span>
            </nav>
            <h1 className="font-headline-lg text-slate-900">
              Marketplace Catalog ({total} Active Listings)
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <label htmlFor="catalog-sort" className="text-xs font-semibold text-slate-600">
              Sort By:
            </label>
            <select
              id="catalog-sort"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
            >
              <option value="newest">Newest Arrivals</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating">Highest Customer Rating</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6">
          {/* Left 3-Col Filter Sidebar */}
          <aside className="lg:col-span-3 space-y-5">
            <form
              onSubmit={handleApplyFilters}
              className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-headline-sm text-slate-900">Filter Catalog</h2>
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="text-xs font-semibold text-[#3710CC] hover:underline"
                >
                  Reset All
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Keyword or SKU
                </label>
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="e.g. Headphones, 240W, Hoodie..."
                  className="w-full h-9 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700 block">
                  Department Category
                </label>
                {['All', 'Electronics', 'Fashion'].map((cat) => (
                  <label
                    key={cat}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="category"
                      checked={category === cat}
                      onChange={() => {
                        setCategory(cat);
                        setPage(1);
                      }}
                      className="accent-[#3710CC]"
                    />
                    <span>{cat === 'All' ? 'All Categories' : cat}</span>
                  </label>
                ))}
              </div>

              {/* Verified Merchant / Seller Filter (TRD §4.2 ?sellerId=) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="catalog-seller-filter"
                  className="text-xs font-semibold text-slate-700 block"
                >
                  Verified Merchant Store
                </label>
                <select
                  id="catalog-seller-filter"
                  data-testid="catalog-seller-select"
                  value={sellerId}
                  onChange={(e) => {
                    setSellerId(e.target.value);
                    setPage(1);
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                >
                  <option value="">All Verified Sellers</option>
                  {sellers.map((s) => (
                    <option key={s.sellerId} value={s.sellerId}>
                      {s.sellerName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Max Price (USD $)
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxPriceUsd}
                  onChange={(e) => setMaxPriceUsd(e.target.value)}
                  placeholder="e.g. 200"
                  className="w-full h-9 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700 block">
                  Minimum Verified Rating
                </label>
                {[
                  { label: 'Any Rating', val: '' },
                  { label: '4.5 Stars & Up', val: '4.5' },
                  { label: '4.0 Stars & Up', val: '4' },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="minRating"
                      checked={minRating === opt.val}
                      onChange={() => {
                        setMinRating(opt.val);
                        setPage(1);
                      }}
                      className="accent-[#3710CC]"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold transition-colors"
              >
                Apply Filters
              </button>
            </form>
          </aside>

          {/* Right 9-Col Product Grid + Pagination */}
          <div className="lg:col-span-9 space-y-6">
            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="bg-white rounded-xl h-80 animate-pulse" />
                ))}
              </div>
            ) : error ? (
              <div
                data-testid="catalog-error-state"
                className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
              >
                <span className="material-symbols-outlined text-3xl text-[#DC2626]">
                  cloud_off
                </span>
                <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
                <button
                  type="button"
                  data-testid="catalog-retry-btn"
                  onClick={loadProducts}
                  className="px-4 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
                >
                  Retry
                </button>
              </div>
            ) : products.length === 0 ? (
              <div className="bg-white rounded-xl p-12 text-center border border-slate-200/80 space-y-3">
                <span className="material-symbols-outlined text-4xl text-slate-400">
                  search_off
                </span>
                <h3 className="font-headline-md text-slate-900">
                  No products match your current filter criteria
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Try clearing your search keyword or adjusting the seller/price filter to explore
                  all active multi-vendor listings.
                </p>
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="px-4 py-2 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
                >
                  Clear All Filters
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                  {products.map((product) => (
                    <div
                      key={product._id}
                      className="bg-white rounded-xl border border-slate-200/80 overflow-hidden flex flex-col justify-between hover:shadow-md transition-all"
                    >
                      <div>
                        <Link
                          to={`/products/${product._id}`}
                          className="block relative aspect-square bg-[#F3F4F5] overflow-hidden"
                        >
                          <img
                            src={product.images[0]}
                            alt={product.title}
                            className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                          />
                          <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded bg-white/90 text-[11px] font-semibold text-slate-800">
                            {product.category}
                          </span>
                          {product.stock < 5 && product.stock > 0 && (
                            <span className="absolute bottom-3 left-3 px-2.5 py-0.5 rounded bg-[#FFFBEB] text-[#D97706] text-[11px] font-bold">
                              Low Stock: {product.stock} left
                            </span>
                          )}
                        </Link>

                        <div className="p-4 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setSellerId(product.sellerId);
                                setPage(1);
                              }}
                              className="font-semibold text-[#3710CC] hover:underline text-left"
                            >
                              {product.sellerName}
                            </button>
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                              <span className="material-symbols-outlined text-[14px] text-[#FEA619]">
                                star
                              </span>
                              {product.avgRating.toFixed(1)} ({product.reviewCount})
                            </span>
                          </div>
                          <Link
                            to={`/products/${product._id}`}
                            className="font-headline-sm text-slate-900 hover:text-[#3710CC] line-clamp-2 block"
                          >
                            {product.title}
                          </Link>
                          <p className="text-xs text-slate-500 line-clamp-2">
                            {product.description}
                          </p>
                        </div>
                      </div>

                      <div className="p-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                        <div>
                          <span className="font-price-display text-lg text-slate-900">
                            {formatMoney(product.price, currency)}
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            SKU: {product.sku} • {product.stock} in stock
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={product.stock === 0}
                          onClick={async () => {
                            await updateCartItem(product._id, 1);
                            pushToast({
                              type: 'success',
                              title: 'Added to Cart',
                              detail: `${product.title} added to your multi-vendor cart.`,
                            });
                          }}
                          className="px-3.5 py-2 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            add_shopping_cart
                          </span>
                          <span>Add to Cart</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Pagination Bar (TRD §4.2 page / limit / totalPages) */}
                <div
                  data-testid="catalog-pagination"
                  className="bg-white rounded-xl p-4 border border-slate-200/80 flex flex-wrap items-center justify-between gap-4 text-xs"
                >
                  <span className="text-slate-600">
                    Showing page <strong className="text-slate-900">{page}</strong> of{' '}
                    <strong className="text-slate-900">{totalPages}</strong> ({total} total
                    listings)
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => handlePageChange(page - 1)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700"
                    >
                      ← Previous
                    </button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                      <button
                        key={pNum}
                        type="button"
                        onClick={() => handlePageChange(pNum)}
                        className={`w-8 h-8 rounded-lg font-bold transition-colors ${
                          pNum === page
                            ? 'bg-[#3710CC] text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {pNum}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => handlePageChange(page + 1)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700"
                    >
                      Next →
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 3. PRODUCT DETAIL PAGE (/products/:id — Matches Stitch code_60fb8e9f.html)
// ============================================================================
export function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { currency, updateCartItem, pushToast } = useAppStore();

  const [product, setProduct] = useState<ProductItem | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reviewEligible, setReviewEligible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);

  // Review Form State
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [simulateNewAccount, setSimulateNewAccount] = useState(false);
  const [simulateFastDelivery, setSimulateFastDelivery] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewSubmitError, setReviewSubmitError] = useState<string | null>(null);

  const fetchDetail = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get(`/products/${id}`);
      setProduct(data.product);
      setReviews(data.reviews || []);
      setReviewEligible(Boolean(data.reviewEligible));
      setActiveImageIdx(0);
      setSelectedVariantIdx(0);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404) {
        setProduct(null);
      } else {
        setError('Unable to load product details from the server. Please check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const activeVariant: ProductVariantOption | undefined =
    product?.variants && product.variants.length > 0
      ? product.variants[selectedVariantIdx] || product.variants[0]
      : undefined;

  const effectiveUnitPrice = product
    ? Math.max(1, product.price + (activeVariant?.priceModifier || 0))
    : 0;

  const effectiveStock =
    activeVariant && typeof activeVariant.stock === 'number'
      ? activeVariant.stock
      : product?.stock || 0;

  const handleAddToCart = async (goToCart = false) => {
    if (!product) return;
    try {
      const variantPayload: SelectedVariant | undefined = activeVariant
        ? {
            name: activeVariant.name || activeVariant.label,
            value: activeVariant.value,
            priceModifier: activeVariant.priceModifier || 0,
          }
        : undefined;

      await updateCartItem(product._id, qty, variantPayload);
      pushToast({
        type: 'success',
        title: 'Added to Multi-Vendor Cart',
        detail: `${qty}x ${product.title}${
          variantPayload ? ` (${variantPayload.name}: ${variantPayload.value})` : ''
        }`,
      });
      if (goToCart) {
        navigate('/cart');
      }
    } catch {
      pushToast({
        type: 'error',
        title: 'Failed to update cart',
      });
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    setReviewSubmitError(null);
    setSubmittingReview(true);
    try {
      const { data } = await api.post('/reviews', {
        productId: product._id,
        rating,
        text: reviewText,
        simulateNewAccount,
        simulateFastDelivery,
      });
      setReviewText('');
      if (data.review.flagged) {
        pushToast({
          type: 'warning',
          title: 'Review Submitted & Flagged by Fraud Heuristics',
          detail: `Triggers: ${data.review.flagReasons.join(', ')}. Sent to Admin Flagged Reviews Queue.`,
        });
      } else {
        pushToast({
          type: 'success',
          title: 'Verified Review Published',
          detail: 'Thank you for reviewing your delivered purchase!',
        });
      }
      await fetchDetail();
    } catch (err: unknown) {
      const res = (err as { response?: { status?: number; data?: { error?: string } } })?.response;
      const errCode = res?.data?.error;
      const isDuplicate = errCode === 'DUPLICATE_REVIEW' || res?.status === 409;
      const resolvedMessage =
        errCode === 'NOT_ELIGIBLE_TO_REVIEW'
          ? 'Server verified-buyer check failed: You must have a delivered sub-order for this product.'
          : isDuplicate
          ? 'You have already reviewed this product'
          : 'Please ensure review text is at least 5 characters.';
      setReviewSubmitError(resolvedMessage);
      pushToast({
        type: 'error',
        title: isDuplicate ? 'Duplicate Review (409)' : 'Review Rejected',
        detail: resolvedMessage,
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  if (loading) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-12">
          <div className="bg-white rounded-xl h-96 animate-pulse" />
        </div>
      </BuyerLayout>
    );
  }

  if (error) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-16">
          <div
            data-testid="product-detail-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-4 max-w-lg mx-auto"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <h1 className="font-headline-md text-slate-900">Unable to Load Product Details</h1>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                data-testid="product-detail-retry-btn"
                onClick={fetchDetail}
                className="px-5 py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold"
              >
                Retry
              </button>
              <Link
                to="/products"
                className="px-4 py-2.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Return to Catalog
              </Link>
            </div>
          </div>
        </div>
      </BuyerLayout>
    );
  }

  if (!product) {
    return (
      <BuyerLayout>
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-16 text-center space-y-4">
          <h1 className="font-headline-lg text-slate-900">Product Not Found</h1>
          <p className="text-xs text-slate-500">
            This product may have been removed or its merchant account is currently suspended.
          </p>
          <Link
            to="/products"
            className="inline-block px-5 py-2.5 rounded-lg bg-[#3710CC] text-white text-xs font-semibold"
          >
            Return to Catalog
          </Link>
        </div>
      </BuyerLayout>
    );
  }

  const galleryImages = product.images?.length > 0 ? product.images : [''];
  const displayedImage = galleryImages[activeImageIdx] || galleryImages[0];

  return (
    <BuyerLayout>
      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6 space-y-10">
        {/* Breadcrumb */}
        <nav className="text-xs text-slate-500 flex items-center gap-2">
          <Link to="/" className="hover:text-[#3710CC]">
            Home
          </Link>
          <span>/</span>
          <Link to="/products" className="hover:text-[#3710CC]">
            Catalog
          </Link>
          <span>/</span>
          <span className="text-slate-900 font-semibold">{product.title}</span>
        </nav>

        {/* Product Upper Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 bg-white rounded-xl p-6 lg:p-8 border border-slate-200/80">
          {/* Left 5-Col Media Gallery + Thumbnails */}
          <div className="lg:col-span-5 space-y-3">
            <div className="aspect-square rounded-xl bg-[#F3F4F5] overflow-hidden border border-slate-200/60">
              <img
                src={displayedImage}
                alt={product.title}
                className="w-full h-full object-cover"
              />
            </div>

            {galleryImages.length > 1 && (
              <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                {galleryImages.map((imgUrl, idx) => (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => setActiveImageIdx(idx)}
                    className={`w-16 h-16 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${
                      activeImageIdx === idx
                        ? 'border-[#3710CC] ring-2 ring-[#3710CC]/20'
                        : 'border-slate-200 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={imgUrl}
                      alt={`${product.title} thumbnail ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right 7-Col Buy Box & Interactive Variants */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  to={`/products?sellerId=${product.sellerId}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E3DFFF] text-[#3710CC] text-xs font-semibold hover:bg-[#3710CC] hover:text-white transition-colors"
                >
                  <span className="material-symbols-outlined text-[15px]">storefront</span>
                  Sold &amp; Fulfilled by {product.sellerName}
                </Link>
                <span className="text-xs text-slate-500 font-mono">SKU: {product.sku}</span>
              </div>

              <h1 className="font-headline-lg text-slate-900">{product.title}</h1>

              <div className="flex items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1 font-bold text-slate-900">
                  <span className="material-symbols-outlined text-[16px] text-[#FEA619]">
                    star
                  </span>
                  {product.avgRating.toFixed(1)}
                </span>
                <span className="text-slate-500">({product.reviewCount} verified reviews)</span>
                <span className="text-slate-300">|</span>
                {effectiveStock > 0 ? (
                  <span className="text-[#16A34A] font-semibold inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px]">check_circle</span>
                    In Stock ({effectiveStock} units available)
                  </span>
                ) : (
                  <span className="text-[#DC2626] font-semibold">Out of Stock</span>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/70 flex items-baseline justify-between">
                <div>
                  <span className="text-xs text-slate-500 block">
                    Authoritative Unit Price
                    {activeVariant?.priceModifier
                      ? ` (Includes ${activeVariant.value} variant modifier)`
                      : ''}
                  </span>
                  <span className="font-price-display text-3xl text-[#3710CC]">
                    {formatMoney(effectiveUnitPrice, currency)}
                  </span>
                </div>
                <span className="text-xs text-[#16A34A] font-semibold">
                  ✓ Atomic Stock Guard &amp; Escrow Protected
                </span>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">{product.description}</p>

              {/* Interactive Variant Selection (05_DATABASE-SCHEMA.md §3) */}
              {product.variants && product.variants.length > 0 && (
                <div className="space-y-2 pt-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                    Select Configuration Variant:
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {product.variants.map((v, idx) => {
                      const isSelected = selectedVariantIdx === idx;
                      const modCents = v.priceModifier || 0;
                      const varName = v.name || v.label;
                      return (
                        <button
                          key={`${varName}-${v.value}-${idx}`}
                          type="button"
                          data-testid={`variant-option-${idx}`}
                          onClick={() => setSelectedVariantIdx(idx)}
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-all flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-[#E3DFFF] border-[#3710CC] text-[#3710CC] shadow-xs'
                              : 'bg-[#F3F4F5] border-slate-200 text-slate-700 hover:bg-slate-200/70'
                          }`}
                        >
                          <span>
                            {varName}: <strong>{v.value}</strong>
                          </span>
                          {modCents !== 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-white/80 text-[10px] font-bold">
                              {modCents > 0 ? `+${formatMoney(modCents, currency)}` : formatMoney(modCents, currency)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Quantity & CTA Buttons */}
            <div className="pt-4 border-t border-slate-200/80 flex flex-wrap items-center gap-4">
              <div className="flex items-center border border-slate-300 rounded-lg bg-white h-11">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="px-3 text-slate-700 hover:text-[#3710CC] font-bold"
                >
                  −
                </button>
                <span className="px-4 text-sm font-semibold">{qty}</span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(effectiveStock || 1, q + 1))}
                  className="px-3 text-slate-700 hover:text-[#3710CC] font-bold"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                disabled={effectiveStock === 0}
                onClick={() => handleAddToCart(false)}
                className="flex-1 h-11 px-6 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-[18px]">add_shopping_cart</span>
                <span>Add to Multi-Vendor Cart</span>
              </button>

              <button
                type="button"
                disabled={effectiveStock === 0}
                onClick={() => handleAddToCart(true)}
                className="h-11 px-6 rounded-lg bg-[#FEA619] hover:bg-[#FFB95F] text-[#2A1700] text-sm font-semibold transition-colors"
              >
                Buy Now
              </button>
            </div>
          </div>
        </div>

        {/* Reviews & Verified-Buyer Review Submission Section */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left 5-Col Verified-Buyer Review Submission Box */}
          <div className="lg:col-span-5">
            <div className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-headline-md text-slate-900">Write a Verified Review</h2>
                {reviewEligible ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F0FDF4] text-[#16A34A] text-[11px] font-bold">
                    ✓ Delivered Sub-Order Verified
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280] text-[11px] font-semibold">
                    Requires Delivered Order
                  </span>
                )}
              </div>

              {reviewEligible ? (
                <form onSubmit={handleSubmitReview} className="space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Star Rating (1 - 5)
                    </label>
                    <div className="flex items-center gap-2">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setRating(star)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                            rating === star
                              ? 'bg-[#3710CC] text-white border-[#3710CC]'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {star} ★
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Your Review (HTML tags automatically sanitized server-side)
                    </label>
                    <textarea
                      rows={4}
                      required
                      value={reviewText}
                      onChange={(e) => setReviewText(e.target.value)}
                      placeholder="Share your experience with build quality, packaging, and delivery..."
                      className="w-full p-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>

                  {/* Interactive Fraud Heuristics Test Toggles */}
                  <div className="p-3 rounded-lg bg-[#FFFBEB] border border-amber-200/80 space-y-2">
                    <p className="text-[11px] font-bold text-[#855300] flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px]">science</span>
                      Optional: Test Automated Review Fraud Heuristics
                    </p>
                    <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={simulateNewAccount}
                        onChange={(e) => setSimulateNewAccount(e.target.checked)}
                      />
                      <span>
                        Simulate Account Age &lt; 24h + 5★ (<code>NEW_ACCOUNT_5STAR</code>)
                      </span>
                    </label>
                    <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={simulateFastDelivery}
                        onChange={(e) => setSimulateFastDelivery(e.target.checked)}
                      />
                      <span>
                        Simulate Submitted &lt; 60s After Delivery (
                        <code>TOO_FAST_AFTER_DELIVERY</code>)
                      </span>
                    </label>
                  </div>

                  {reviewSubmitError && (
                    <div
                      data-testid="review-submit-error"
                      className="p-3 rounded-lg bg-[#FEF2F2] border border-red-200 text-xs font-semibold text-[#DC2626] flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined text-[16px]">error</span>
                      <span>{reviewSubmitError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingReview}
                    className="w-full py-2.5 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold transition-colors"
                  >
                    {submittingReview ? 'Submitting Review...' : 'Submit Verified Review'}
                  </button>
                </form>
              ) : (
                <div className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200/70 space-y-2 text-xs text-slate-600">
                  <p className="font-semibold text-slate-800">
                    Verified-Buyer Review Gate Active
                  </p>
                  <p>
                    Per NexusMarket Trust &amp; Safety policy, only buyers with a{' '}
                    <span className="font-semibold text-[#16A34A]">delivered</span> sub-order for
                    this item (and who haven&apos;t reviewed it yet) can submit a review.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Tip: Visit{' '}
                    <Link
                      to="/products/65f100000000000000000101"
                      className="text-[#3710CC] font-semibold underline"
                    >
                      Apex Pro ANC Wireless Headphones
                    </Link>{' '}
                    or{' '}
                    <Link
                      to="/products/65f100000000000000000104"
                      className="text-[#3710CC] font-semibold underline"
                    >
                      VoiceCraft Pro XLR Microphone
                    </Link>{' '}
                    where buyer Hamza Tariq has a delivered sub-order ready to review!
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right 7-Col Review Feed */}
          <div className="lg:col-span-7 space-y-4">
            <h2 className="font-headline-md text-slate-900">
              Customer Reviews ({reviews.length})
            </h2>
            {reviews.length === 0 ? (
              <div className="bg-white rounded-xl p-8 border border-slate-200/80 text-center text-xs text-slate-500">
                No reviews published for this product yet.
              </div>
            ) : (
              <div className="space-y-3">
                {reviews.map((rev) => (
                  <div
                    key={rev._id}
                    className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{rev.userName}</span>
                        <span className="px-2 py-0.5 rounded bg-[#F0FDF4] text-[#16A34A] text-[10px] font-semibold">
                          Verified Purchase
                        </span>
                        {rev.flagged && (
                          <span className="px-2 py-0.5 rounded bg-[#FFFBEB] text-[#D97706] text-[10px] font-bold">
                            Flagged: {rev.flagReasons.join(', ')}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-bold text-[#FEA619]">
                        {'★'.repeat(rev.rating)}
                        {'☆'.repeat(5 - rev.rating)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{rev.text}</p>
                    <span className="block text-[10px] text-slate-400">
                      Posted {new Date(rev.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </BuyerLayout>
  );
}

// ============================================================================
// 4. AUTHENTICATION PAGE (/login, /register — Matches Stitch code_fdedd2a4.html)
// ============================================================================
export function AuthPage({ initialMode = 'login' }: { initialMode?: 'login' | 'register' }) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState('hamza@example.com');
  const [password, setPassword] = useState('Password123!');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'buyer' | 'seller'>('buyer');
  const [storeName, setStoreName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rateLimitCountdown, setRateLimitCountdown] = useState<number>(0);

  const { loginWithCredentials, registerAccount, switchPersona, pushToast } = useAppStore();
  const navigate = useNavigate();

  // Live 1-second decrementing countdown when 429 TOO_MANY_ATTEMPTS is active;
  // clearInterval cleanup guarantees the timer is stopped if AuthPage unmounts mid-countdown
  const isRateLimited = rateLimitCountdown > 0;
  useEffect(() => {
    if (!isRateLimited) return;
    const timer = setInterval(() => {
      setRateLimitCountdown((prev) => {
        if (prev <= 1) {
          setErrorMsg('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isRateLimited]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateLimitCountdown > 0) return;
    setErrorMsg('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const user = await loginWithCredentials(email, password);
        pushToast({
          type: 'success',
          title: 'Signed In Successfully',
          detail: `Welcome back, ${user.name}!`,
        });
        if (user.role === 'seller') navigate('/seller/dashboard');
        else if (user.role === 'admin') navigate('/admin/dashboard');
        else navigate('/products');
      } else {
        const user = await registerAccount({
          name,
          email,
          password,
          role,
          storeName: role === 'seller' ? storeName : undefined,
        });
        pushToast({
          type: 'success',
          title: 'Account Created',
          detail: `Signed in as ${user.name} (${user.role})`,
        });
        if (user.role === 'seller') navigate('/seller/dashboard');
        else navigate('/products');
      }
    } catch (err: unknown) {
      const res = (
        err as {
          response?: {
            status?: number;
            data?: { error?: string; message?: string; retryAfterSeconds?: number };
          };
        }
      )?.response;
      const apiErr = res?.data;

      if (res?.status === 429 || apiErr?.error === 'TOO_MANY_ATTEMPTS') {
        const retrySec = Math.max(1, Number(apiErr?.retryAfterSeconds) || 30);
        setRateLimitCountdown(retrySec);
        setErrorMsg(
          `Too many attempts. Please wait ${retrySec}s before trying again.`
        );
      } else if (apiErr?.error === 'EMAIL_ALREADY_REGISTERED') {
        setErrorMsg('An account with this email is already registered.');
      } else if (apiErr?.error === 'ACCOUNT_SUSPENDED') {
        setErrorMsg(apiErr.message || 'This account has been suspended.');
      } else {
        setErrorMsg('Invalid email or password. Please verify your credentials.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-md mx-auto my-12 px-4">
        <div className="bg-white rounded-2xl p-8 border border-slate-200/90 shadow-sm space-y-6">
          <div className="text-center space-y-1.5">
            <div className="w-11 h-11 rounded-xl bg-[#E3DFFF] text-[#3710CC] mx-auto flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">hub</span>
            </div>
            <h1 className="font-headline-md text-slate-900">NexusMarket Account</h1>
            <p className="text-xs text-slate-500">
              Short-lived JWT access tokens + rotating Redis refresh sessions
            </p>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-lg bg-[#F3F4F5] text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                if (!isRateLimited) setErrorMsg('');
              }}
              className={`py-2 rounded-md transition-all ${
                mode === 'login' ? 'bg-white text-[#3710CC] shadow-sm' : 'text-slate-600'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                if (!isRateLimited) setErrorMsg('');
              }}
              className={`py-2 rounded-md transition-all ${
                mode === 'register' ? 'bg-white text-[#3710CC] shadow-sm' : 'text-slate-600'
              }`}
            >
              Create Account
            </button>
          </div>

          {isRateLimited ? (
            <div
              data-testid="rate-limit-countdown-banner"
              className="p-3.5 rounded-lg bg-[#FFFBEB] border border-amber-300 text-xs text-[#B45309] font-semibold flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px]">timer</span>
                <span>
                  Rate limit exceeded (429). Try again in{' '}
                  <strong data-testid="rate-limit-seconds" className="font-mono text-sm">
                    {rateLimitCountdown}s
                  </strong>
                  .
                </span>
              </div>
              <span className="px-2 py-0.5 rounded bg-amber-200/70 text-[#855300] font-mono text-[11px] font-bold">
                {rateLimitCountdown}s
              </span>
            </div>
          ) : (
            errorMsg && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] font-medium flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px]">error</span>
                <span>{errorMsg}</span>
              </div>
            )
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sarah Jenkins"
                    className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Account Role
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRole('buyer')}
                      className={`py-2 rounded-lg text-xs font-semibold border ${
                        role === 'buyer'
                          ? 'bg-[#E3DFFF] text-[#3710CC] border-[#3710CC]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      Buyer Account
                    </button>
                    <button
                      type="button"
                      onClick={() => setRole('seller')}
                      className={`py-2 rounded-lg text-xs font-semibold border ${
                        role === 'seller'
                          ? 'bg-[#E3DFFF] text-[#3710CC] border-[#3710CC]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      Merchant / Seller
                    </button>
                  </div>
                </div>

                {role === 'seller' && (
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Merchant Storefront Name
                    </label>
                    <input
                      type="text"
                      required
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      placeholder="e.g. Horizon Audio Labs"
                      className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  Password (min 8 chars)
                </label>
                {mode === 'login' && (
                  <Link
                    to="/forgot-password"
                    data-testid="forgot-password-link"
                    className="text-[11px] font-semibold text-[#4F46E5] hover:underline"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
              />
            </div>

            <button
              type="submit"
              data-testid="auth-submit-btn"
              disabled={submitting || isRateLimited}
              className="w-full h-10 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 disabled:text-slate-600 text-white text-xs font-semibold transition-colors"
            >
              {isRateLimited
                ? `Retry in ${rateLimitCountdown}s...`
                : submitting
                ? 'Authenticating...'
                : mode === 'login'
                ? 'Sign In to Account'
                : 'Create Verified Account'}
            </button>
          </form>

          {/* 1-Click Demo Persona Buttons */}
          <div className="pt-4 border-t border-slate-200/80 space-y-2">
            <p className="text-[11px] font-semibold text-slate-500 text-center">
              Quick Demo Persona Login (Issues Real JWT &amp; Refresh Tokens)
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await switchPersona('buyer');
                  navigate('/cart');
                }}
                className="py-2 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-800"
              >
                Buyer (Hamza)
              </button>
              <button
                type="button"
                onClick={async () => {
                  await switchPersona('seller');
                  navigate('/seller/dashboard');
                }}
                className="py-2 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-800"
              >
                Seller (Apex)
              </button>
              <button
                type="button"
                onClick={async () => {
                  await switchPersona('admin');
                  navigate('/admin/dashboard');
                }}
                className="py-2 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-800"
              >
                Admin Portal
              </button>
            </div>
          </div>
        </div>
      </div>
    </BuyerLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      const { data } = await api.post('/auth/forgot-password', { email });
      setSubmittedMsg(
        data?.message ||
          'If an account with that email exists, a password reset link has been sent.'
      );
    } catch (err: unknown) {
      const res = (err as { response?: { data?: { message?: string } } })?.response;
      setErrorMsg(res?.data?.message || 'Unable to process request. Please check your email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-md mx-auto my-12 px-4">
        <div className="bg-white rounded-2xl p-8 border border-slate-200/90 shadow-sm space-y-5">
          <div className="text-center space-y-1">
            <h1 className="font-headline-md text-slate-900">Reset Your Password</h1>
            <p className="text-xs text-slate-500">
              Enter your account email and we will send a single-use 30-minute reset link.
            </p>
          </div>

          {submittedMsg ? (
            <div
              data-testid="forgot-password-success"
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 space-y-3"
            >
              <p className="font-medium">{submittedMsg}</p>
              <Link
                to="/login"
                className="inline-block text-xs font-semibold text-[#3710CC] hover:underline"
              >
                Return to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] font-medium">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white text-xs font-semibold transition-colors"
              >
                {submitting ? 'Sending Reset Link...' : 'Send Reset Link'}
              </button>
              <div className="text-center">
                <Link to="/login" className="text-xs font-semibold text-slate-600 hover:text-[#3710CC]">
                  Back to Sign In
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </BuyerLayout>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const { data } = await api.post('/auth/reset-password', { token, newPassword });
      setSuccessMsg(data?.message || 'Password has been reset.');
      setTimeout(() => navigate('/login'), 1500);
    } catch (err: unknown) {
      const res = (err as { response?: { data?: { message?: string } } })?.response;
      setErrorMsg(res?.data?.message || 'This password reset link is invalid or has expired.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BuyerLayout>
      <div className="max-w-md mx-auto my-12 px-4">
        <div className="bg-white rounded-2xl p-8 border border-slate-200/90 shadow-sm space-y-5">
          <div className="text-center space-y-1">
            <h1 className="font-headline-md text-slate-900">Choose a New Password</h1>
            <p className="text-xs text-slate-500">
              All active sessions will be signed out once your password is updated.
            </p>
          </div>

          {!token ? (
            <div className="p-4 rounded-xl bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] space-y-2">
              <p>Missing reset token. Please request a new password reset link.</p>
              <Link to="/forgot-password" className="inline-block font-semibold underline">
                Request Reset Link
              </Link>
            </div>
          ) : successMsg ? (
            <div
              data-testid="reset-password-success"
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 space-y-2"
            >
              <p className="font-medium">{successMsg}</p>
              <Link to="/login" className="inline-block font-semibold text-[#3710CC] underline">
                Sign In Now
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-red-200 text-xs text-[#DC2626] font-medium">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  New Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F3F4F5] text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-lg bg-[#3710CC] hover:bg-[#4F46E5] disabled:bg-slate-300 text-white text-xs font-semibold transition-colors"
              >
                {submitting ? 'Updating Password...' : 'Reset Password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </BuyerLayout>
  );
}

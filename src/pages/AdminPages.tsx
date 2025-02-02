import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.ts';
import { useAppStore, formatMoney } from '../store/useAppStore.ts';
import { AdminLayout, OrderStatusBadge } from '../components/MarketplaceLayout.tsx';

interface FlaggedReviewRecord {
  _id: string;
  productId: string;
  productTitle: string;
  productSku: string;
  productImage: string;
  sellerId: string;
  sellerName: string;
  sellerSuspended?: boolean;
  userId: string;
  userName: string;
  userEmail: string;
  subOrderId: string;
  rating: number;
  text: string;
  flagged: boolean;
  flagReasons: string[];
  createdAt: string;
}

interface AdminSellerRecord {
  _id: string;
  email: string;
  name: string;
  storeName: string;
  description: string;
  suspended: boolean;
  activeProductsCount: number;
  totalProductsCount: number;
  subOrdersCount: number;
  gmvCents: number;
  flaggedReviewCount: number;
  createdAt: string;
}

interface AdminMetricsPayload {
  totalGmvCents: number;
  totalOrders: number;
  totalSubOrders: number;
  activeProducts: number;
  activeSellers: number;
  suspendedSellers: number;
  flaggedReviewsCount: number;
  statusCounts: Record<string, number>;
  recentAuditLogs: {
    _id: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
    createdAt: string;
  }[];
}

function useEnsureAdminSession() {
  const { user, isAuthReady, switchPersona } = useAppStore();

  useEffect(() => {
    if (isAuthReady && user?.role !== 'admin') {
      switchPersona('admin');
    }
  }, [isAuthReady, user?.role, switchPersona]);

  return user?.role === 'admin';
}

// ============================================================================
// 15. ADMIN PLATFORM OPERATIONAL CONTROL DASHBOARD (/admin/dashboard — code_ca8d4bef.html)
// ============================================================================
export function AdminDashboardPage() {
  const isAdminReady = useEnsureAdminSession();
  const { currency } = useAppStore();
  const [metrics, setMetrics] = useState<AdminMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMetrics = useCallback(async () => {
    if (!isAdminReady) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/admin/metrics');
      setMetrics(data);
    } catch {
      setError('Unable to load platform operational metrics and audit trail.');
    } finally {
      setLoading(false);
    }
  }, [isAdminReady]);

  useEffect(() => {
    loadMetrics();
  }, [loadMetrics]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#4F46E5]">
              Platform Trust &amp; Multi-Vendor Governance
            </span>
            <h1 className="font-headline-lg text-slate-900">
              Admin Operational Control Dashboard
            </h1>
            <p className="text-xs text-slate-500">
              Real-time platform GMV, review fraud heuristics queue, merchant compliance, and
              immutable audit trail.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/admin/flagged-reviews"
              className="px-4 py-2.5 rounded-lg bg-[#4F46E5] hover:bg-[#3710CC] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">flag</span>
              <span>Flagged Reviews Queue ({metrics?.flaggedReviewsCount ?? 0})</span>
            </Link>
            <Link
              to="/admin/sellers"
              className="px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              Merchant Compliance Directory
            </Link>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="bg-white rounded-xl h-28 animate-pulse" />
            ))}
          </div>
        ) : error || !metrics ? (
          <div
            data-testid="admin-dashboard-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">
              {error || 'Unable to load platform operational metrics and audit trail.'}
            </p>
            <button
              type="button"
              data-testid="admin-dashboard-retry-btn"
              onClick={loadMetrics}
              className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* 4 KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold">Platform Escrow GMV</span>
                  <span className="material-symbols-outlined text-[#4F46E5]">account_balance</span>
                </div>
                <div className="font-price-display text-2xl text-slate-900">
                  {formatMoney(metrics.totalGmvCents, currency)}
                </div>
                <span className="text-[11px] text-[#16A34A] font-semibold block">
                  Across {metrics.totalOrders} parent orders &amp; {metrics.totalSubOrders}{' '}
                  sub-orders
                </span>
              </div>

              <div className="bg-white rounded-xl p-5 border border-amber-200 bg-amber-50/40 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#D97706]">
                  <span className="font-bold">Flagged Reviews Pending Action</span>
                  <span className="material-symbols-outlined text-[#D97706]">gpp_maybe</span>
                </div>
                <div className="font-price-display text-2xl text-[#D97706]">
                  {metrics.flaggedReviewsCount}
                </div>
                <Link
                  to="/admin/flagged-reviews"
                  className="text-[11px] font-bold text-[#D97706] hover:underline block"
                >
                  Open Fraud Moderation Queue →
                </Link>
              </div>

              <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold">Merchant Storefronts</span>
                  <span className="material-symbols-outlined text-[#16A34A]">storefront</span>
                </div>
                <div className="font-price-display text-2xl text-slate-900">
                  {metrics.activeSellers} Active
                </div>
                <span className="text-[11px] text-slate-500 block">
                  {metrics.suspendedSellers} suspended merchants
                </span>
              </div>

              <div className="bg-white rounded-xl p-5 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold">Live Public Catalog SKUs</span>
                  <span className="material-symbols-outlined text-[#2563EB]">inventory</span>
                </div>
                <div className="font-price-display text-2xl text-slate-900">
                  {metrics.activeProducts}
                </div>
                <span className="text-[11px] text-slate-500 block">
                  Excludes suspended seller listings
                </span>
              </div>
            </div>

            {/* Split Grid: Sub-Order Pipeline Distribution + Immutable Audit Log */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left 5-Col Sub-Order Status Distribution */}
              <div className="lg:col-span-5 bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
                <h2 className="font-headline-sm text-slate-900">
                  Platform Sub-Order State Machine Distribution
                </h2>
                <div className="space-y-3">
                  {Object.entries(metrics.statusCounts).map(([status, count]) => (
                    <div
                      key={status}
                      className="flex items-center justify-between p-3 rounded-lg bg-[#F8FAFC] border border-slate-200/60"
                    >
                      <OrderStatusBadge status={status} />
                      <span className="text-sm font-bold text-slate-900">
                        {count} sub-order{count === 1 ? '' : 's'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right 7-Col Immutable Audit Log Stream */}
              <div className="lg:col-span-7 bg-white rounded-xl p-6 border border-slate-200/80 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-headline-sm text-slate-900">
                    Immutable Security &amp; Governance Audit Log
                  </h2>
                  <span className="px-2.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] text-[11px] font-bold">
                    Append-Only Collection
                  </span>
                </div>

                <div className="space-y-2.5">
                  {metrics.recentAuditLogs.map((log) => (
                    <div
                      key={log._id}
                      className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#E3DFFF] text-[#3710CC] font-mono text-[10px] font-bold">
                            {log.action}
                          </span>
                          <span className="font-bold text-slate-900">
                            {log.actorName} ({log.actorRole})
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono">
                          Target: {log.targetType} #{log.targetId.slice(-8)} •{' '}
                          {log.metadata ? JSON.stringify(log.metadata) : ''}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {new Date(log.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}

// ============================================================================
// 16. ADMIN FLAGGED REVIEWS MODERATION QUEUE (/admin/flagged-reviews — code_c4b4954b.html)
// ============================================================================
export function AdminFlaggedReviewsPage() {
  const isAdminReady = useEnsureAdminSession();
  const { pushToast } = useAppStore();
  const [reviews, setReviews] = useState<FlaggedReviewRecord[]>([]);
  const [heuristicFilter, setHeuristicFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFlagged = useCallback(async () => {
    if (!isAdminReady) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/admin/flagged-reviews');
      setReviews(data.items || []);
    } catch {
      setError('Failed to load flagged reviews moderation queue from the server.');
    } finally {
      setLoading(false);
    }
  }, [isAdminReady]);

  useEffect(() => {
    loadFlagged();
  }, [loadFlagged]);

  const handleApproveReview = async (reviewId: string) => {
    try {
      await api.patch(`/admin/reviews/${reviewId}/approve`);
      pushToast({
        type: 'success',
        title: 'Review Approved & Cleared',
        detail: `Flag cleared on Review #${reviewId.slice(-6)} and logged to AuditLog.`,
      });
      loadFlagged();
    } catch {
      pushToast({ type: 'error', title: 'Could not approve review' });
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    try {
      await api.delete(`/admin/reviews/${reviewId}`);
      pushToast({
        type: 'info',
        title: 'Fraudulent Review Removed',
        detail: `Review #${reviewId.slice(-6)} permanently removed and product rating recomputed.`,
      });
      loadFlagged();
    } catch {
      pushToast({ type: 'error', title: 'Could not delete review' });
    }
  };

  const handleToggleSuspendSeller = async (rev: FlaggedReviewRecord) => {
    if (!rev.sellerId) return;
    const nextSuspended = !rev.sellerSuspended;
    try {
      await api.patch(`/admin/sellers/${rev.sellerId}/suspend`, {
        suspended: nextSuspended,
        reason: `Enforced directly from Flagged Reviews queue (Review #${rev._id.slice(-6)} on ${rev.productTitle}).`,
      });
      pushToast({
        type: nextSuspended ? 'warning' : 'success',
        title: nextSuspended
          ? `Merchant Suspended: ${rev.sellerName}`
          : `Merchant Reinstated: ${rev.sellerName}`,
        detail: nextSuspended
          ? 'Seller login blocked, catalog SKUs hidden, and AuditLog entry recorded.'
          : 'Seller account and catalog listings restored.',
      });
      loadFlagged();
    } catch {
      pushToast({ type: 'error', title: 'Failed to update seller suspension status' });
    }
  };

  const filteredReviews = reviews.filter((r) => {
    if (heuristicFilter === 'ALL') return true;
    return r.flagReasons.includes(heuristicFilter);
  });

  const reasonLabels: Record<string, { label: string; desc: string; color: string }> = {
    NEW_ACCOUNT_5STAR: {
      label: 'NEW_ACCOUNT_5STAR',
      desc: 'Account age < 24h + 5★ rating',
      color: 'bg-amber-100 text-[#855300] border-amber-300',
    },
    TOO_FAST_AFTER_DELIVERY: {
      label: 'TOO_FAST_AFTER_DELIVERY',
      desc: 'Submitted < 60s after delivery scan',
      color: 'bg-red-100 text-[#93000A] border-red-300',
    },
    DUPLICATE_TEXT: {
      label: 'DUPLICATE_TEXT',
      desc: '> 90% Levenshtein similarity to existing review',
      color: 'bg-indigo-100 text-[#3710CC] border-indigo-300',
    },
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#D97706]">
              Automated Fraud Heuristic Engine
            </span>
            <h1 className="font-headline-lg text-slate-900">
              Flagged Reviews Moderation Queue ({reviews.length})
            </h1>
            <p className="text-xs text-slate-500">
              Inspect reviews flagged by the 3 deterministic fraud heuristics and approve or remove
              them.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-[#F8FAFC] p-1 rounded-xl border border-slate-200">
            {[
              { id: 'ALL', label: `All Flagged (${reviews.length})` },
              { id: 'NEW_ACCOUNT_5STAR', label: 'New Account + 5★' },
              { id: 'TOO_FAST_AFTER_DELIVERY', label: '< 60s Post-Delivery' },
              { id: 'DUPLICATE_TEXT', label: '> 90% Duplicate Text' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHeuristicFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  heuristicFilter === tab.id
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="bg-white rounded-xl h-64 animate-pulse" />
        ) : error ? (
          <div
            data-testid="admin-flagged-reviews-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="admin-flagged-reviews-retry-btn"
              onClick={loadFlagged}
              className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : filteredReviews.length === 0 ? (
          <div className="bg-white rounded-xl p-12 text-center border border-slate-200/80 space-y-2">
            <span className="material-symbols-outlined text-4xl text-[#16A34A]">
              verified_user
            </span>
            <h3 className="font-headline-md text-slate-900">
              Moderation Queue Clear for This Heuristic
            </h3>
            <p className="text-xs text-slate-500">
              All flagged reviews matching this filter have been adjudicated.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredReviews.map((rev) => (
              <div
                key={rev._id}
                className="bg-white rounded-xl p-6 border border-slate-200/80 space-y-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    {rev.productImage && (
                      <img
                        src={rev.productImage}
                        alt={rev.productTitle}
                        className="w-12 h-12 rounded-lg object-cover bg-slate-100"
                      />
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/products/${rev.productId}`}
                          className="font-headline-sm text-slate-900 hover:text-[#4F46E5]"
                        >
                          {rev.productTitle}
                        </Link>
                        <span className="text-xs font-mono text-slate-400">
                          ({rev.productSku})
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Merchant: <strong className="text-slate-800">{rev.sellerName}</strong> •
                        Author: <strong className="text-slate-800">{rev.userName}</strong> (
                        {rev.userEmail})
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {rev.flagReasons.map((reason) => {
                      const info = reasonLabels[reason] || {
                        label: reason,
                        desc: '',
                        color: 'bg-amber-100 text-amber-900',
                      };
                      return (
                        <span
                          key={reason}
                          title={info.desc}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${info.color}`}
                        >
                          ⚑ {info.label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Review Content */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200/70 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#FEA619]">
                      {'★'.repeat(rev.rating)}
                      {'☆'.repeat(5 - rev.rating)} ({rev.rating}.0 / 5.0)
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">
                      Review ID: #{rev._id.slice(-8)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed">&ldquo;{rev.text}&rdquo;</p>
                </div>

                {/* Moderation Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-slate-500">
                    Heuristic explanations:{' '}
                    {rev.flagReasons
                      .map((r) => reasonLabels[r]?.desc || r)
                      .join(' • ')}
                  </span>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {rev.sellerId && (
                      <button
                        type="button"
                        data-testid={`suspend-seller-from-review-${rev._id}`}
                        onClick={() => handleToggleSuspendSeller(rev)}
                        className={`px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors inline-flex items-center gap-1.5 ${
                          rev.sellerSuspended
                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                            : 'bg-[#FFFBEB] hover:bg-amber-100 text-[#B45309] border-amber-300'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {rev.sellerSuspended ? 'undo' : 'gavel'}
                        </span>
                        <span>
                          {rev.sellerSuspended
                            ? `Seller Suspended (${rev.sellerName}) • Reinstate`
                            : `Suspend Seller (${rev.sellerName})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`approve-review-${rev._id}`}
                      onClick={() => handleApproveReview(rev._id)}
                      className="px-4 py-2 rounded-lg bg-[#F0FDF4] hover:bg-emerald-100 text-[#16A34A] border border-emerald-200 text-xs font-bold transition-colors inline-flex items-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[16px]">check_circle</span>
                      <span>Approve &amp; Clear Flag</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`delete-review-${rev._id}`}
                      onClick={() => handleDeleteReview(rev._id)}
                      className="px-4 py-2 rounded-lg bg-[#FEF2F2] hover:bg-red-100 text-[#DC2626] border border-red-200 text-xs font-bold transition-colors inline-flex items-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[16px]">delete_forever</span>
                      <span>Remove Fraudulent Review</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

// ============================================================================
// 17. ADMIN SELLERS & MERCHANT COMPLIANCE DIRECTORY + SUSPENSION MODAL
// (/admin/sellers — Matches Stitch code_f3424b01.html)
// ============================================================================
export function AdminSellersPage() {
  const isAdminReady = useEnsureAdminSession();
  const { currency, pushToast } = useAppStore();
  const [sellers, setSellers] = useState<AdminSellerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalSeller, setModalSeller] = useState<AdminSellerRecord | null>(null);
  const [suspensionReason, setSuspensionReason] = useState(
    'Repeated counterfeit SKU listings and review manipulation detected.'
  );
  const [submittingModal, setSubmittingModal] = useState(false);

  const loadSellers = useCallback(async () => {
    if (!isAdminReady) return;
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/admin/sellers');
      setSellers(data.items || []);
    } catch {
      setError('Failed to load merchant compliance directory from the server.');
    } finally {
      setLoading(false);
    }
  }, [isAdminReady]);

  useEffect(() => {
    loadSellers();
  }, [loadSellers]);

  const handleConfirmToggleSuspend = async (seller: AdminSellerRecord, nextSuspended: boolean) => {
    setSubmittingModal(true);
    try {
      await api.patch(`/admin/sellers/${seller._id}/suspend`, {
        suspended: nextSuspended,
        reason: suspensionReason,
      });
      pushToast({
        type: nextSuspended ? 'warning' : 'success',
        title: nextSuspended
          ? `Merchant Suspended: ${seller.storeName}`
          : `Merchant Reinstated: ${seller.storeName}`,
        detail: nextSuspended
          ? `All ${seller.totalProductsCount} products hidden from public catalog and logged to AuditLog.`
          : `Storefront and catalog listings restored.`,
      });
      setModalSeller(null);
      loadSellers();
    } catch {
      pushToast({ type: 'error', title: 'Action Failed' });
    } finally {
      setSubmittingModal(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200/80">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#4F46E5]">
              Merchant Compliance &amp; Access Control
            </span>
            <h1 className="font-headline-lg text-slate-900">
              Sellers &amp; Merchant Compliance Directory ({sellers.length})
            </h1>
            <p className="text-xs text-slate-500">
              Suspending a seller immediately blocks their login and hides their listings from public
              catalog searches.
            </p>
          </div>
        </div>

        {error ? (
          <div
            data-testid="admin-sellers-error-state"
            className="bg-white rounded-xl p-10 text-center border border-red-200 space-y-3"
          >
            <span className="material-symbols-outlined text-4xl text-[#DC2626]">
              cloud_off
            </span>
            <p className="text-xs font-semibold text-[#DC2626]">{error}</p>
            <button
              type="button"
              data-testid="admin-sellers-retry-btn"
              onClick={loadSellers}
              className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#3710CC] text-white text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : !loading && sellers.length === 0 ? (
          <div
            data-testid="admin-sellers-empty-state"
            className="bg-white rounded-xl p-12 text-center border border-slate-200/80 space-y-2"
          >
            <span className="material-symbols-outlined text-4xl text-slate-400">
              storefront
            </span>
            <h3 className="font-headline-md text-slate-900">
              No Registered Merchants Found
            </h3>
            <p className="text-xs text-slate-500">
              No seller accounts have registered on the marketplace yet.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200/80 overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-slate-200/80 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3.5 px-5">Merchant Storefront</th>
                  <th className="py-3.5 px-4">Active SKUs</th>
                  <th className="py-3.5 px-4">Sub-Orders</th>
                  <th className="py-3.5 px-4">Total GMV</th>
                  <th className="py-3.5 px-4">Flagged Reviews</th>
                  <th className="py-3.5 px-4">Compliance Status</th>
                  <th className="py-3.5 px-5 text-right">Governance Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      Loading merchant directory...
                    </td>
                  </tr>
                ) : (
                sellers.map((s) => (
                  <tr key={s._id} className="hover:bg-slate-50/80">
                    <td className="py-4 px-5">
                      <p className="font-bold text-slate-900">{s.storeName}</p>
                      <span className="text-[11px] text-slate-500">
                        {s.name} • {s.email}
                      </span>
                    </td>
                    <td className="py-4 px-4 font-semibold text-slate-800">
                      {s.activeProductsCount} / {s.totalProductsCount} live
                    </td>
                    <td className="py-4 px-4 font-semibold text-slate-800">{s.subOrdersCount}</td>
                    <td className="py-4 px-4 font-bold text-slate-900">
                      {formatMoney(s.gmvCents, currency)}
                    </td>
                    <td className="py-4 px-4">
                      {s.flaggedReviewCount > 0 ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#D97706] font-bold">
                          {s.flaggedReviewCount} flagged
                        </span>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                    <td className="py-4 px-4">
                      {s.suspended ? (
                        <span className="px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#DC2626] font-bold inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-[14px]">block</span>
                          Suspended
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full bg-[#F0FDF4] text-[#16A34A] font-bold inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-[14px]">
                            check_circle
                          </span>
                          Active
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-5 text-right">
                      {s.suspended ? (
                        <button
                          type="button"
                          onClick={() => handleConfirmToggleSuspend(s, false)}
                          className="px-3.5 py-1.5 rounded-lg bg-[#F0FDF4] hover:bg-emerald-100 text-[#16A34A] border border-emerald-200 font-bold"
                        >
                          Reinstate Seller
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`suspend-seller-btn-${s._id}`}
                          onClick={() => setModalSeller(s)}
                          className="px-3.5 py-1.5 rounded-lg bg-[#FEF2F2] hover:bg-red-100 text-[#DC2626] border border-red-200 font-bold"
                        >
                          Suspend Seller
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
              </tbody>
            </table>
          </div>
        )}

        {/* Seller Suspension Confirmation Modal (Matches Stitch code_f3424b01.html) */}
        {modalSeller && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 border border-slate-200 shadow-xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined">gavel</span>
                </div>
                <div>
                  <h3 className="font-headline-md text-slate-900">
                    Suspend Merchant: {modalSeller.storeName}?
                  </h3>
                  <p className="text-xs text-slate-500">{modalSeller.email}</p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-red-200 text-xs text-[#93000A] space-y-1">
                <p className="font-bold">Immediate Enforcement Impact:</p>
                <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                  <li>Blocks seller authentication and revokes active tokens</li>
                  <li>
                    Deactivates all {modalSeller.totalProductsCount} catalog products from public
                    searches
                  </li>
                  <li>Writes immutable entry to Platform AuditLog</li>
                </ul>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Compliance Audit Reason
                </label>
                <textarea
                  rows={3}
                  value={suspensionReason}
                  onChange={(e) => setSuspensionReason(e.target.value)}
                  className="w-full p-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalSeller(null)}
                  className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-suspend-seller-btn"
                  disabled={submittingModal}
                  onClick={() => handleConfirmToggleSuspend(modalSeller, true)}
                  className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-xs font-bold"
                >
                  {submittingModal ? 'Suspending...' : 'Confirm Suspension'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

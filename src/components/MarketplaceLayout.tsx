import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore.ts';
import type { OrderStatus } from '../server/utils/orderStateMachine.ts';

/**
 * Semantic Status Badge Component matching DESIGN.md §2 "Semantic Status & Multi-Vendor State Taxonomy"
 */
export function OrderStatusBadge({ status }: { status: OrderStatus | string }) {
  const map: Record<
    string,
    { bg: string; text: string; dot: string; label: string; icon: string }
  > = {
    placed: {
      bg: 'bg-[#F3F4F6]',
      text: 'text-[#6B7280]',
      dot: 'bg-[#6B7280]',
      label: 'Placed',
      icon: 'schedule',
    },
    confirmed: {
      bg: 'bg-[#EFF6FF]',
      text: 'text-[#2563EB]',
      dot: 'bg-[#2563EB]',
      label: 'Confirmed',
      icon: 'verified',
    },
    packed: {
      bg: 'bg-[#FFFBEB]',
      text: 'text-[#D97706]',
      dot: 'bg-[#D97706]',
      label: 'Packed',
      icon: 'inventory_2',
    },
    shipped: {
      bg: 'bg-[#EEF2FF]',
      text: 'text-[#4F46E5]',
      dot: 'bg-[#4F46E5]',
      label: 'Shipped',
      icon: 'local_shipping',
    },
    delivered: {
      bg: 'bg-[#F0FDF4]',
      text: 'text-[#16A34A]',
      dot: 'bg-[#16A34A]',
      label: 'Delivered',
      icon: 'check_circle',
    },
    cancelled: {
      bg: 'bg-[#FEF2F2]',
      text: 'text-[#DC2626]',
      dot: 'bg-[#DC2626]',
      label: 'Cancelled',
      icon: 'cancel',
    },
    returned: {
      bg: 'bg-[#FEF2F2]',
      text: 'text-[#DC2626]',
      dot: 'bg-[#DC2626]',
      label: 'Returned',
      icon: 'assignment_return',
    },
  };

  const cfg = map[status] || map.placed;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${cfg.bg} ${cfg.text}`}
    >
      <span className="material-symbols-outlined text-[14px]">{cfg.icon}</span>
      <span>{cfg.label}</span>
    </span>
  );
}

/**
 * Global Toast Container (non-blocking feedback — avoids window.alert)
 */
export function ToastViewport() {
  const { toasts, dismissToast } = useAppStore();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 max-w-md w-full pointer-events-none px-4">
      {toasts.map((t) => {
        const borderColors = {
          success: 'border-l-4 border-l-[#16A34A]',
          error: 'border-l-4 border-l-[#DC2626]',
          warning: 'border-l-4 border-l-[#D97706]',
          info: 'border-l-4 border-l-[#4F46E5]',
        };
        const icons = {
          success: 'check_circle',
          error: 'error',
          warning: 'warning',
          info: 'info',
        };
        const iconColors = {
          success: 'text-[#16A34A]',
          error: 'text-[#DC2626]',
          warning: 'text-[#D97706]',
          info: 'text-[#4F46E5]',
        };
        return (
          <div
            key={t.id}
            className={`pointer-events-auto bg-white rounded-lg shadow-lg border border-slate-200 p-3.5 flex items-start justify-between gap-3 ${borderColors[t.type]}`}
          >
            <div className="flex items-start gap-2.5">
              <span className={`material-symbols-outlined text-[20px] ${iconColors[t.type]}`}>
                {icons[t.type]}
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-900">{t.title}</p>
                {t.detail && <p className="text-xs text-slate-600 mt-0.5">{t.detail}</p>}
              </div>
            </div>
            <button
              onClick={() => dismissToast(t.id)}
              className="text-slate-400 hover:text-slate-600 text-xs"
              type="button"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Buyer & Public Storefront Shell (Matches Stitch Buyer Top Utility Bar + Sticky Header + Footer)
 */
export function BuyerLayout({ children }: { children: React.ReactNode }) {
  const { user, currency, toggleCurrency, cartItems, switchPersona } = useAppStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All Categories');
  const navigate = useNavigate();
  const location = useLocation();

  const totalCartCount = cartItems.reduce((acc, item) => acc + item.qty, 0);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (selectedCategory !== 'All Categories') params.set('category', selectedCategory);
    navigate(`/products?${params.toString()}`);
  };

  const handleRoleSwitch = async (role: 'buyer' | 'seller' | 'admin', targetPath: string) => {
    await switchPersona(role);
    navigate(targetPath);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA] text-[#191C1D]">
      {/* Top Utility Bar */}
      <div className="w-full bg-[#F3F4F5] border-b border-slate-200/70 py-1.5 px-4 lg:px-8 text-xs text-[#464555]">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[15px] text-[#3710CC]">
              campaign
            </span>
            <span>Free multi-vendor shipping on qualifying orders above $50</span>
            <span className="hidden md:inline text-slate-300">|</span>
            <span className="hidden md:inline-flex items-center gap-1 text-[#16A34A] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]"></span>
              Escrow-Protected Multi-Seller Settlement
            </span>
          </div>

          <div className="flex items-center gap-4">
            {/* Live Role / Persona Switcher for testing Buyer, Seller, and Admin flows */}
            <div className="flex items-center gap-1 bg-white px-2 py-0.5 rounded border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Role:</span>
              <button
                type="button"
                onClick={() => handleRoleSwitch('buyer', location.pathname)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  user?.role === 'buyer'
                    ? 'bg-[#3710CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Buyer (Hamza)
              </button>
              <button
                type="button"
                onClick={() => handleRoleSwitch('seller', '/seller/dashboard')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  user?.role === 'seller'
                    ? 'bg-[#3710CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Seller Hub
              </button>
              <button
                type="button"
                onClick={() => handleRoleSwitch('admin', '/admin/dashboard')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  user?.role === 'admin'
                    ? 'bg-[#3710CC] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Admin Portal
              </button>
            </div>

            <button
              type="button"
              onClick={toggleCurrency}
              className="hover:text-[#3710CC] font-semibold transition-colors flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[14px]">currency_exchange</span>
              <span>Currency: {currency}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Sticky Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Brand Logo */}
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="w-9 h-9 rounded-lg bg-[#3710CC] flex items-center justify-center text-white shadow-sm">
              <span className="material-symbols-outlined text-[20px]">hub</span>
            </div>
            <div className="flex flex-col">
              <span className="font-headline-md text-[#3710CC] tracking-tight leading-none">
                NexusMarket
              </span>
              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                Multi-Vendor Core
              </span>
            </div>
          </Link>

          {/* Search Bar */}
          <form
            onSubmit={handleSearch}
            className="flex-1 max-w-2xl hidden sm:flex items-center bg-[#F3F4F5] rounded-lg p-1 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#4F46E5] transition-all"
          >
            <select
              aria-label="Category filter"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-transparent text-xs font-semibold text-[#191C1D] px-3 py-1.5 border-r border-slate-300/80 focus:outline-none cursor-pointer"
            >
              <option>All Categories</option>
              <option>Electronics</option>
              <option>Fashion</option>
            </select>
            <div className="flex-1 flex items-center px-3">
              <span className="material-symbols-outlined text-slate-400 text-[18px] mr-2">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search verified products, multi-vendor stores, and SKUs..."
                className="w-full bg-transparent text-sm text-[#191C1D] placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="bg-[#3710CC] hover:bg-[#4F46E5] text-white text-xs font-semibold px-4 py-2 rounded-md transition-colors"
            >
              Search
            </button>
          </form>

          {/* Right Navigation Actions */}
          <div className="flex items-center gap-4 lg:gap-5 shrink-0">
            <Link
              to="/orders"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#191C1D] hover:text-[#3710CC] transition-colors"
            >
              <span className="material-symbols-outlined text-[20px]">local_shipping</span>
              <span className="hidden md:inline">My Orders</span>
            </Link>

            <Link
              to="/cart"
              data-testid="nav-cart-link"
              className="relative flex items-center gap-1.5 text-xs font-semibold text-[#191C1D] hover:text-[#3710CC] transition-colors"
            >
              <span className="material-symbols-outlined text-[22px]">shopping_bag</span>
              <span className="hidden md:inline">Cart</span>
              <span
                data-testid="cart-badge-count"
                className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[11px] font-bold bg-[#FEA619] text-[#2A1700] rounded-full"
              >
                {totalCartCount}
              </span>
            </Link>

            {user ? (
              <Link
                to="/profile"
                className="flex items-center gap-2 pl-2 border-l border-slate-200 hover:opacity-90 transition-opacity"
              >
                <div className="w-8 h-8 rounded-full bg-[#E3DFFF] text-[#3710CC] font-bold text-xs flex items-center justify-center">
                  {user.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="hidden lg:flex flex-col text-left">
                  <span className="text-xs font-semibold text-[#191C1D] leading-tight">
                    {user.name}
                  </span>
                  <span className="text-[10px] font-medium text-slate-500 uppercase">
                    {user.role}
                  </span>
                </div>
              </Link>
            ) : (
              <Link
                to="/login"
                className="px-3.5 py-1.5 rounded-lg bg-[#3710CC] text-white text-xs font-semibold hover:bg-[#4F46E5] transition-colors"
              >
                Sign In
              </Link>
            )}
          </div>
        </div>

        {/* Sub-Navigation Category Bar */}
        <div className="border-t border-slate-100 bg-white">
          <div className="max-w-[1440px] mx-auto px-4 lg:px-8 h-10 flex items-center justify-between text-xs font-semibold text-[#464555] overflow-x-auto">
            <nav className="flex items-center gap-6 whitespace-nowrap">
              <Link to="/products" className="hover:text-[#3710CC] transition-colors">
                All Catalog
              </Link>
              <Link
                to="/products?category=Electronics"
                className="hover:text-[#3710CC] transition-colors"
              >
                Electronics &amp; Audio
              </Link>
              <Link
                to="/products?category=Fashion"
                className="hover:text-[#3710CC] transition-colors"
              >
                Artisan Fashion
              </Link>
              <Link to="/cart" className="hover:text-[#3710CC] transition-colors">
                Multi-Vendor Cart
              </Link>
              <Link to="/orders" className="hover:text-[#3710CC] transition-colors">
                Order Tracking
              </Link>
            </nav>
            <div className="hidden md:flex items-center gap-2 text-[#16A34A] text-[11px]">
              <span className="w-2 h-2 rounded-full bg-[#16A34A]"></span>
              <span>Multi-Vendor Direct Fulfillment Active</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200/80 mt-16 py-10 px-4 lg:px-8">
        <div className="max-w-[1440px] mx-auto grid grid-cols-1 md:grid-cols-4 gap-8 text-xs text-slate-600">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <div className="w-7 h-7 rounded bg-[#3710CC] text-white flex items-center justify-center">
                <span className="material-symbols-outlined text-[16px]">hub</span>
              </div>
              <span className="font-headline-sm text-slate-900">NexusMarket</span>
            </div>
            <p className="text-slate-500 leading-relaxed">
              Multi-vendor commerce platform with atomic stock concurrency protection, per-merchant
              sub-order fulfillment, and automated review fraud safeguards.
            </p>
          </div>
          <div>
            <h4 className="font-semibold text-slate-900 mb-3">Buyer Services</h4>
            <ul className="space-y-2">
              <li>
                <Link to="/products" className="hover:text-[#3710CC]">
                  Explore Product Catalog
                </Link>
              </li>
              <li>
                <Link to="/cart" className="hover:text-[#3710CC]">
                  Multi-Vendor Shopping Cart
                </Link>
              </li>
              <li>
                <Link to="/orders" className="hover:text-[#3710CC]">
                  Order History &amp; Split Timelines
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="font-semibold text-slate-900 mb-3">Merchant Operations</h4>
            <ul className="space-y-2">
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('seller', '/seller/dashboard')}
                  className="hover:text-[#3710CC]"
                >
                  Seller Hub Dashboard
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('seller', '/seller/products')}
                  className="hover:text-[#3710CC]"
                >
                  Inventory &amp; Low-Stock Manager
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('seller', '/seller/orders')}
                  className="hover:text-[#3710CC]"
                >
                  Sub-Order Fulfillment Queue
                </button>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="font-semibold text-slate-900 mb-3">Platform Trust &amp; Governance</h4>
            <ul className="space-y-2">
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('admin', '/admin/dashboard')}
                  className="hover:text-[#3710CC]"
                >
                  Admin Operational Overview
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('admin', '/admin/flagged-reviews')}
                  className="hover:text-[#3710CC]"
                >
                  Flagged Reviews Moderation Queue
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('admin', '/admin/sellers')}
                  className="hover:text-[#3710CC]"
                >
                  Merchant Compliance &amp; Suspension
                </button>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}

/**
 * Seller Portal Dashboard Shell (Matches Stitch Seller Left Sidebar w-64 + Fixed Top Bar)
 */
export function SellerLayout({ children }: { children: React.ReactNode }) {
  const { user, switchPersona, currency, toggleCurrency } = useAppStore();
  const location = useLocation();
  const navigate = useNavigate();

  const navItems = [
    { path: '/seller/dashboard', label: 'Dashboard Overview', icon: 'space_dashboard' },
    { path: '/seller/products', label: 'Products & Catalog', icon: 'inventory_2' },
    { path: '/seller/products/new', label: 'Add New Product', icon: 'add_box' },
    { path: '/seller/orders', label: 'Orders & Fulfillment', icon: 'conveyor_belt' },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#131B2E]">
      {/* Fixed Left Sidebar */}
      <aside className="fixed left-0 top-0 h-full w-64 bg-white z-50 flex flex-col border-r border-slate-200/80">
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-100">
          <Link to="/seller/dashboard" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#4338CA] flex items-center justify-center text-white">
              <span className="material-symbols-outlined text-[18px]">storefront</span>
            </div>
            <span className="font-headline-sm text-[#131B2E] tracking-tight">Apex Portal</span>
          </Link>
          <span className="px-2 py-0.5 rounded bg-[#EAEDFF] text-[11px] text-[#2A14B4] font-semibold">
            v2.4
          </span>
        </div>

        <div className="px-4 py-3">
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-200/60 flex items-center justify-between">
            <div className="flex flex-col">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
                Store Engine
              </span>
              <span className="text-sm font-semibold text-slate-900">
                {user?.sellerProfile?.storeName || 'Apex Tech Hub'}
              </span>
            </div>
            <div className="flex items-center gap-1 text-[#16A34A] text-xs font-semibold">
              <span className="material-symbols-outlined text-[16px]">verified</span>
              <span>99.4%</span>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-4 py-2 flex flex-col gap-1.5">
          {navItems.map((item) => {
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm transition-all ${
                  active
                    ? 'bg-[#4338CA] text-white font-semibold shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                }`}
              >
                <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2">
          <button
            type="button"
            onClick={async () => {
              await switchPersona('buyer');
              navigate('/products');
            }}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">open_in_new</span>
            <span>Switch to Buyer Storefront</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await switchPersona('admin');
              navigate('/admin/dashboard');
            }}
            className="w-full flex items-center justify-center gap-2 py-1.5 px-3 rounded-lg text-xs font-semibold text-[#4338CA] hover:bg-indigo-50 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">admin_panel_settings</span>
            <span>Switch to Admin Governance</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="pl-64">
        <header className="sticky top-0 h-16 bg-white/95 backdrop-blur-md border-b border-slate-200/80 z-40 flex items-center justify-between px-6">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F0FDF4] text-[#16A34A] text-xs font-semibold">
              <span className="w-2 h-2 rounded-full bg-[#16A34A]"></span>
              <span>Tenant-Isolated Seller Session ({user?.email || 'seller@apextech.com'})</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={toggleCurrency}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Currency: {currency}
            </button>
            <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
              <div className="text-right">
                <p className="text-xs font-semibold text-slate-900">
                  {user?.sellerProfile?.storeName || 'Apex Tech Hub'}
                </p>
                <p className="text-[11px] text-slate-500">Merchant ID #{user?.id.slice(-4)}</p>
              </div>
              <div className="w-8 h-8 rounded-full bg-[#4338CA] text-white flex items-center justify-center text-xs font-bold">
                AT
              </div>
            </div>
          </div>
        </header>

        <main className="p-6 max-w-[1400px] mx-auto">{children}</main>
      </div>
    </div>
  );
}

/**
 * Admin Governance Console Shell (Matches Stitch Admin Left Sidebar w-64 + Fixed Header)
 */
export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, switchPersona, currency, toggleCurrency } = useAppStore();
  const location = useLocation();
  const navigate = useNavigate();

  const navItems = [
    { path: '/admin/dashboard', label: 'Platform Overview', icon: 'monitoring' },
    { path: '/admin/flagged-reviews', label: 'Flagged Reviews Queue', icon: 'flag' },
    { path: '/admin/sellers', label: 'Sellers & Compliance', icon: 'verified_user' },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#131B2E]">
      <aside className="fixed left-0 top-0 h-full w-64 bg-[#131B2E] text-white z-50 flex flex-col">
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-800">
          <Link to="/admin/dashboard" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#4F46E5] flex items-center justify-center text-white">
              <span className="material-symbols-outlined text-[18px]">shield_lock</span>
            </div>
            <div>
              <span className="font-headline-sm text-white block leading-none">NexusGuard</span>
              <span className="text-[10px] text-indigo-300 uppercase tracking-wider">
                Admin Governance
              </span>
            </div>
          </Link>
        </div>

        <nav className="flex-1 px-4 py-5 flex flex-col gap-1.5">
          {navItems.map((item) => {
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm transition-all ${
                  active
                    ? 'bg-[#4F46E5] text-white font-semibold shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white font-medium'
                }`}
              >
                <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2">
          <button
            type="button"
            onClick={async () => {
              await switchPersona('buyer');
              navigate('/');
            }}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">storefront</span>
            <span>Switch to Buyer Storefront</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await switchPersona('seller');
              navigate('/seller/dashboard');
            }}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-indigo-950/60 hover:bg-indigo-900 text-xs font-semibold text-indigo-200 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">inventory_2</span>
            <span>Switch to Seller Hub</span>
          </button>
        </div>
      </aside>

      <div className="pl-64">
        <header className="sticky top-0 h-16 bg-white/95 backdrop-blur-md border-b border-slate-200/80 z-40 flex items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 text-[#4338CA] text-xs font-semibold">
              <span className="material-symbols-outlined text-[15px]">verified_user</span>
              RBAC Role: Admin ({user?.email || 'admin@nexusmarket.com'})
            </span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={toggleCurrency}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Currency: {currency}
            </button>
            <div className="text-right">
              <p className="text-xs font-semibold text-slate-900">
                {user?.name || 'Amina Siddiqui'}
              </p>
              <p className="text-[11px] text-slate-500">Trust &amp; Fraud Operations</p>
            </div>
          </div>
        </header>

        <main className="p-6 max-w-[1400px] mx-auto">{children}</main>
      </div>
    </div>
  );
}

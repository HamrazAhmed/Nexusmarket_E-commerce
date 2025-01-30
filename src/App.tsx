import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAppStore } from './store/useAppStore.ts';
import { ToastViewport } from './components/MarketplaceLayout.tsx';
import {
  HomePage,
  CatalogPage,
  ProductDetailPage,
  AuthPage,
  ForgotPasswordPage,
  ResetPasswordPage,
} from './pages/PublicAndAuthPages.tsx';
import {
  CartPage,
  CheckoutPage,
  PaymentGatewayPage,
  OrderConfirmationPage,
  OrderHistoryPage,
  OrderTrackingPage,
  BuyerProfilePage,
} from './pages/BuyerPages.tsx';
import {
  SellerDashboardPage,
  SellerProductsPage,
  SellerProductFormPage,
  SellerOrdersPage,
  SellerOrderDetailPage,
} from './pages/SellerPages.tsx';
import {
  AdminDashboardPage,
  AdminFlaggedReviewsPage,
  AdminSellersPage,
} from './pages/AdminPages.tsx';

export default function App() {
  const { initDemoSession } = useAppStore();

  useEffect(() => {
    const path = window.location.pathname;
    if (path.startsWith('/seller')) {
      initDemoSession('seller');
    } else if (path.startsWith('/admin')) {
      initDemoSession('admin');
    } else {
      initDemoSession('buyer');
    }
  }, [initDemoSession]);

  return (
    <BrowserRouter>
      <ToastViewport />
      <Routes>
        {/* 1. Public & Auth Routes */}
        <Route path="/" element={<HomePage />} />
        <Route path="/products" element={<CatalogPage />} />
        <Route path="/products/:id" element={<ProductDetailPage />} />
        <Route path="/login" element={<AuthPage initialMode="login" />} />
        <Route path="/register" element={<AuthPage initialMode="register" />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* 2. Buyer Routes */}
        <Route path="/cart" element={<CartPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/checkout/payment/:id" element={<PaymentGatewayPage />} />
        <Route path="/orders/:id/confirmation" element={<OrderConfirmationPage />} />
        <Route path="/orders" element={<OrderHistoryPage />} />
        <Route path="/orders/:id" element={<OrderTrackingPage />} />
        <Route path="/profile" element={<BuyerProfilePage />} />

        {/* 3. Seller Hub Routes */}
        <Route path="/seller/dashboard" element={<SellerDashboardPage />} />
        <Route path="/seller/products" element={<SellerProductsPage />} />
        <Route path="/seller/products/new" element={<SellerProductFormPage />} />
        <Route path="/seller/products/:id/edit" element={<SellerProductFormPage />} />
        <Route path="/seller/orders" element={<SellerOrdersPage />} />
        <Route path="/seller/orders/:id" element={<SellerOrderDetailPage />} />

        {/* 4. Admin Governance Routes */}
        <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
        <Route path="/admin/flagged-reviews" element={<AdminFlaggedReviewsPage />} />
        <Route path="/admin/sellers" element={<AdminSellersPage />} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

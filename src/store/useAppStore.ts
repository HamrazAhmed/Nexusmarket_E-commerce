import { create } from 'zustand';
import {
  api,
  setAccessToken,
  registerOnAuthCleared,
} from '../services/api.ts';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'buyer' | 'seller' | 'admin';
  sellerProfile?: {
    storeName: string;
    description?: string;
  };
}

export interface SelectedVariant {
  name: string;
  value: string;
  priceModifier?: number;
}

export interface CartItem {
  productId: string;
  title: string;
  unitPrice: number; // integer cents
  qty: number;
  sellerId: string;
  sellerName: string;
  image: string;
  stock: number;
  sku: string;
  category: string;
  variant?: SelectedVariant;
}

export interface GuestCartEntry {
  productId: string;
  qty: number;
  variant?: SelectedVariant;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  detail?: string;
}

interface AppState {
  user: AuthUser | null;
  isAuthReady: boolean;
  currency: 'USD' | 'PKR';
  cartItems: CartItem[];
  cartSubtotal: number;
  cartLoading: boolean;
  cartError: string | null;
  guestCartItems: GuestCartEntry[];
  toasts: ToastMessage[];

  initDemoSession: (defaultRole?: 'buyer' | 'seller' | 'admin') => Promise<void>;
  switchPersona: (role: 'buyer' | 'seller' | 'admin') => Promise<AuthUser | null>;
  loginWithCredentials: (email: string, password: string) => Promise<AuthUser>;
  registerAccount: (payload: {
    name: string;
    email: string;
    password: string;
    role: 'buyer' | 'seller';
    storeName?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  toggleCurrency: () => void;
  setCurrency: (currency: 'USD' | 'PKR') => void;
  fetchCart: () => Promise<void>;
  updateCartItem: (
    productId: string,
    qty: number,
    variant?: SelectedVariant
  ) => Promise<void>;
  addGuestCartItem: (
    productId: string,
    qty: number,
    variant?: SelectedVariant
  ) => void;
  mergeGuestCartIfPresent: () => Promise<void>;
  removeCartItem: (productId: string) => Promise<void>;
  clearLocalCart: () => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => {
  registerOnAuthCleared(() => {
    set({ user: null, cartItems: [], cartSubtotal: 0, cartError: null });
  });

  return {
    user: null,
    isAuthReady: false,
    currency: 'USD',
    cartItems: [],
    cartSubtotal: 0,
    cartLoading: false,
    cartError: null,
    guestCartItems: [],
    toasts: [],

    pushToast: (toast) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
      setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, 4500);
    },

    dismissToast: (id) => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    },

    toggleCurrency: () => {
      set((state) => ({ currency: state.currency === 'USD' ? 'PKR' : 'USD' }));
    },

    setCurrency: (currency) => {
      set({ currency });
    },

    addGuestCartItem: (productId, qty, variant) => {
      set((state) => {
        const existingIdx = state.guestCartItems.findIndex(
          (i) =>
            i.productId === productId &&
            (i.variant?.value || '') === (variant?.value || '')
        );
        if (existingIdx >= 0) {
          const updated = [...state.guestCartItems];
          updated[existingIdx] = {
            ...updated[existingIdx],
            qty: updated[existingIdx].qty + qty,
            variant: variant || updated[existingIdx].variant,
          };
          return { guestCartItems: updated };
        }
        return {
          guestCartItems: [...state.guestCartItems, { productId, qty, variant }],
        };
      });
    },

    mergeGuestCartIfPresent: async () => {
      const pendingGuest = get().guestCartItems;
      if (pendingGuest.length === 0) return;
      try {
        const { data } = await api.post('/cart/merge', { items: pendingGuest });
        set({
          guestCartItems: [],
          cartItems: data.items || [],
          cartSubtotal: data.subtotal || 0,
        });
      } catch {
        set({ guestCartItems: [] });
      }
    },

    initDemoSession: async (defaultRole = 'buyer') => {
      if (get().isAuthReady && get().user) return;
      try {
        const { data } = await api.post('/auth/demo-persona', { role: defaultRole });
        setAccessToken(data.accessToken);
        set({ user: data.user, isAuthReady: true });
        await get().mergeGuestCartIfPresent();
        await get().fetchCart();
      } catch {
        set({ isAuthReady: true });
      }
    },

    switchPersona: async (role) => {
      try {
        const { data } = await api.post('/auth/demo-persona', { role });
        setAccessToken(data.accessToken);
        set({ user: data.user, isAuthReady: true });
        if (role === 'buyer') {
          await get().mergeGuestCartIfPresent();
          await get().fetchCart();
        }
        get().pushToast({
          type: 'info',
          title: `Switched to ${role.toUpperCase()} session`,
          detail: `Signed in as ${data.user.name} (${data.user.email})`,
        });
        return data.user as AuthUser;
      } catch {
        return null;
      }
    },

    loginWithCredentials: async (email, password) => {
      // Snapshot current cart items as guest cart if user was browsing before explicit login
      const currentItems = get().cartItems;
      if (currentItems.length > 0 && get().guestCartItems.length === 0) {
        set({
          guestCartItems: currentItems.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            variant: c.variant,
          })),
        });
      }
      const { data } = await api.post('/auth/login', { email, password });
      setAccessToken(data.accessToken);
      set({ user: data.user, isAuthReady: true });
      await get().mergeGuestCartIfPresent();
      await get().fetchCart();
      return data.user as AuthUser;
    },

    registerAccount: async (payload) => {
      const currentItems = get().cartItems;
      if (currentItems.length > 0 && get().guestCartItems.length === 0) {
        set({
          guestCartItems: currentItems.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            variant: c.variant,
          })),
        });
      }
      const { data } = await api.post('/auth/register', payload);
      setAccessToken(data.accessToken);
      set({ user: data.user, isAuthReady: true });
      await get().mergeGuestCartIfPresent();
      await get().fetchCart();
      return data.user as AuthUser;
    },

    logout: async () => {
      try {
        await api.post('/auth/logout', {}, { withCredentials: true });
      } catch {
        // Ignore error if token already expired
      }
      setAccessToken(null);
      set({ user: null, cartItems: [], cartSubtotal: 0, cartError: null });
    },

    fetchCart: async () => {
      if (!get().user) return;
      set({ cartLoading: true, cartError: null });
      try {
        const { data } = await api.get('/cart');
        set({
          cartItems: data.items || [],
          cartSubtotal: data.subtotal || 0,
          cartLoading: false,
          cartError: null,
        });
      } catch {
        set({
          cartLoading: false,
          cartError: 'Unable to load your multi-vendor cart from the server. Please retry.',
        });
      }
    },

    updateCartItem: async (productId, qty, variant) => {
      if (!get().user) {
        get().addGuestCartItem(productId, qty, variant);
        await get().initDemoSession('buyer');
        return;
      }
      const { data } = await api.post('/cart/items', { productId, qty, variant });
      set({
        cartItems: data.items || [],
        cartSubtotal: data.subtotal || 0,
      });
    },

    removeCartItem: async (productId) => {
      const { data } = await api.delete(`/cart/items/${productId}`);
      set({
        cartItems: data.items || [],
        cartSubtotal: data.subtotal || 0,
      });
    },

    clearLocalCart: () => {
      set({ cartItems: [], cartSubtotal: 0 });
    },
  };
});

/**
 * Formats integer cents (stored in DB per 05_DATABASE-SCHEMA.md §1) into
 * human-readable USD ($179.00) or PKR (Rs 49,762) strings.
 */
export function formatMoney(cents: number, currency: 'USD' | 'PKR' = 'USD'): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  if (currency === 'PKR') {
    const pkr = Math.round((safeCents / 100) * 278);
    return `Rs ${pkr.toLocaleString('en-US')}`;
  }
  return `$${(safeCents / 100).toFixed(2)}`;
}

import React, { useState, useEffect } from 'react';
import { User, CartItem, Product } from './types.ts';
import { api, authStorage } from './services/api.ts';
import { CustomerApp } from './components/CustomerApp.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { RiderDashboard } from './components/RiderDashboard.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ShieldAlert, ArrowLeft, LogOut, Lock, ShieldCheck, Bike } from 'lucide-react';

const CART_STORAGE_KEY = 'skirana_cart';
const LEGACY_CART_STORAGE_KEY = 'fmp_supermart_cart';

function getRouteFromHash(): 'customer' | 'admin' | 'rider' {
  const hash = window.location.hash.toLowerCase();
  if (hash.startsWith('#/admin') || hash === '#admin') return 'admin';
  if (hash.startsWith('#/rider') || hash === '#rider') return 'rider';
  return 'customer';
}

function sanitizeStoredCart(): CartItem[] {
  try {
    const saved = localStorage.getItem(CART_STORAGE_KEY) || localStorage.getItem(LEGACY_CART_STORAGE_KEY);
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem(CART_STORAGE_KEY);
      localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
      return [];
    }
    const validItems = parsed.filter((item): item is CartItem => {
      if (!item || typeof item !== 'object') return false;
      const product = (item as CartItem).product;
      const qty = Number((item as CartItem).quantity);
      if (!product || typeof product !== 'object') return false;
      if (!Number.isFinite(Number(product.id)) || Number(product.id) <= 0) return false;
      if (typeof product.name !== 'string' || !product.name.trim()) return false;
      if (!Number.isFinite(Number(product.price))) return false;
      if (!Number.isFinite(qty) || qty <= 0) return false;
      return true;
    });
    if (validItems.length !== parsed.length) {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(validItems));
      localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
    }
    return validItems;
  } catch {
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
      localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
    } catch {
      // ignore storage cleanup errors
    }
    return [];
  }
}

export default function App() {
  const [route, setRoute] = useState<'customer' | 'admin' | 'rider'>(getRouteFromHash());
  const [currentUser, setCurrentUser] = useState<User | null>(() => authStorage.getUser());
  const [authChecking, setAuthChecking] = useState<boolean>(() => !authStorage.hasActiveSession());

  const [cart, setCart] = useState<CartItem[]>(() => sanitizeStoredCart());

  const [isAuthOpen, setIsAuthOpen] = useState<boolean>(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState<boolean>(false);
  const [isOrdersOpen, setIsOrdersOpen] = useState<boolean>(false);

  // Sync route on hashchange & redirect retired #/store hash cleanly
  useEffect(() => {
    if (window.location.hash.toLowerCase().startsWith('#/store')) {
      window.location.hash = '#/';
    }
    const handleHashChange = () => {
      if (window.location.hash.toLowerCase().startsWith('#/store')) {
        window.location.hash = '#/';
      }
      setRoute(getRouteFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Keep browser tab title synced to S Kirana across all routes
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (route === 'admin') {
      document.title = 'S Kirana Admin Console';
    } else if (route === 'rider') {
      document.title = 'S Kirana Delivery Partner';
    } else {
      document.title = 'S Kirana - Fresh Groceries & Daily Essentials Delivered';
    }
  }, [route]);

  // Sync session across browser tabs
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 's_kirana_user' || e.key === 'fmp_supermart_user') {
        const user = authStorage.getUser();
        if (!user) {
          authStorage.clearToken();
        }
        setCurrentUser(user);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Save Cart to LocalStorage
  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
      localStorage.removeItem(LEGACY_CART_STORAGE_KEY);
    } catch {
      // Ignore storage quota errors
    }
  }, [cart]);

  // Verify active session on startup/refresh without blocking the customer storefront
  useEffect(() => {
    let isMounted = true;
    const fallbackTimer = setTimeout(() => {
      if (isMounted) setAuthChecking(false);
    }, 6000);

    const initAuth = async () => {
      try {
        const res = await api.getMe();
        if (isMounted && res?.user) {
          setCurrentUser(res.user);
          authStorage.setUser(res.user);
        }
      } catch (err: any) {
        const msg = String(err?.message || '').toLowerCase();
        const isUnauthorized =
          msg.includes('authentication') ||
          msg.includes('unauthorized') ||
          msg.includes('expired') ||
          msg.includes('invalid token') ||
          msg.includes('deactivated') ||
          msg.includes('status 401');

        if (isUnauthorized) {
          authStorage.clearAll();
          if (isMounted) {
            setCurrentUser(null);
          }
        } else {
          const cachedUser = authStorage.getUser();
          if (isMounted && cachedUser) {
            setCurrentUser(cachedUser);
          }
        }
      } finally {
        clearTimeout(fallbackTimer);
        if (isMounted) {
          setAuthChecking(false);
        }
      }
    };

    initAuth();

    return () => {
      isMounted = false;
      clearTimeout(fallbackTimer);
    };
  }, []);

  // Single dark-store cart operations
  const handleAddToCart = (product: Product, qty: number = 1) => {
    if (!product || product.is_active === false || Number(product.stock) <= 0) return;
    const cleanQty = Math.round(Number(qty) * 100) / 100;
    if (!Number.isFinite(cleanQty) || cleanQty <= 0) return;

    const stockLimit = Number(product.stock) > 0 ? Number(product.stock) : 0;
    const maxCap =
      product.max_order_qty && Number(product.max_order_qty) > 0
        ? Math.min(stockLimit, Number(product.max_order_qty))
        : stockLimit;

    setCart(prev => {
      const existing = prev.find(i => i.product.id === product.id);
      if (existing) {
        const rawNext = Math.round((existing.quantity + cleanQty) * 100) / 100;
        const nextQty = maxCap > 0 ? Math.min(rawNext, maxCap) : rawNext;
        return prev.map(i =>
          i.product.id === product.id ? { ...i, product, quantity: nextQty } : i
        );
      }
      const initialQty = maxCap > 0 ? Math.min(cleanQty, maxCap) : cleanQty;
      return [...prev, { product, quantity: initialQty }];
    });
  };

  const handleUpdateCartQty = (productId: number, qty: number) => {
    const cleanQty = Math.round(Number(qty) * 100) / 100;
    if (!Number.isFinite(cleanQty) || cleanQty <= 0) {
      handleRemoveFromCart(productId);
      return;
    }
    setCart(prev =>
      prev.map(i => {
        if (i.product.id !== productId) return i;
        const stockLimit = Number(i.product.stock) > 0 ? Number(i.product.stock) : 0;
        const maxCap =
          i.product.max_order_qty && Number(i.product.max_order_qty) > 0
            ? Math.min(stockLimit, Number(i.product.max_order_qty))
            : stockLimit;
        const clampedQty = maxCap > 0 ? Math.min(cleanQty, maxCap) : cleanQty;
        return { ...i, quantity: clampedQty };
      })
    );
  };

  const handleRemoveFromCart = (productId: number) => {
    setCart(prev => prev.filter(i => i.product.id !== productId));
  };

  const handleClearCart = () => {
    setCart([]);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {}
    authStorage.clearAll();
    setCurrentUser(null);
    window.location.hash = '#/';
    setRoute('customer');
  };

  // Automatic role-based routing upon login
  const handleAuthSuccess = (user: User) => {
    authStorage.setUser(user);
    setCurrentUser(user);
    if (user.role === 'admin') {
      window.location.hash = '#/admin';
      setRoute('admin');
    } else if (user.role === 'rider') {
      window.location.hash = '#/rider';
      setRoute('rider');
    } else {
      window.location.hash = '#/';
      setRoute('customer');
    }
  };

  if (authChecking && route !== 'customer') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  // ========================================================
  // ROUTE 1: ADMIN DASHBOARD (#/admin)
  // ========================================================
  if (route === 'admin') {
    if (!currentUser) {
      return (
        <div className="min-h-screen bg-linear-to-br from-purple-950 via-gray-900 to-purple-900 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-8 shadow-2xl border border-purple-100 text-center space-y-4 sm:space-y-5">
            <div className="w-14 h-14 sm:w-16 sm:h-16 bg-purple-100 text-purple-700 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
              <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black text-gray-900">S Kirana Admin Login</h2>
              <p className="text-xs text-gray-500 mt-1">
                Please sign in with your store administrator credentials to manage S Kirana.
              </p>
            </div>
            <button
              onClick={() => {
                setAuthInitialMode('login');
                setIsAuthOpen(true);
              }}
              className="w-full py-3 bg-purple-700 hover:bg-purple-800 text-white font-extrabold text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              <span>Sign In to Admin Panel</span>
            </button>
            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs">
              <button
                onClick={() => {
                  window.location.hash = '#/';
                  setRoute('customer');
                }}
                className="text-gray-500 hover:text-gray-900 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Storefront</span>
              </button>
              <span className="text-[11px] text-gray-400 font-medium">S Kirana Store</span>
            </div>
          </div>

          <AuthModal
            isOpen={isAuthOpen}
            onClose={() => setIsAuthOpen(false)}
            onAuthSuccess={handleAuthSuccess}
            initialMode="login"
          />
        </div>
      );
    }

    if (currentUser.role !== 'admin') {
      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-8 shadow-2xl border border-red-200 text-center space-y-4">
            <div className="w-16 h-16 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mx-auto">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <h2 className="text-lg font-black text-gray-900">Access Denied (403 Forbidden)</h2>
            <p className="text-xs text-gray-600 leading-relaxed">
              You are currently signed in as <span className="font-bold text-gray-900">{currentUser.name}</span> (
              <span className="capitalize font-semibold text-red-600">{currentUser.role}</span>).
              Only store administrators are authorized to access the Admin Dashboard.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                onClick={() => {
                  window.location.hash = currentUser.role === 'rider' ? '#/rider' : '#/';
                  setRoute(currentUser.role === 'rider' ? 'rider' : 'customer');
                }}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                {currentUser.role === 'rider' ? 'Go to Delivery Boy Portal' : 'Return to S Kirana Storefront'}
              </button>
              <button
                onClick={handleLogout}
                className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out &amp; Switch Account</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <AdminDashboard
        currentUser={currentUser}
        onLogout={handleLogout}
        onSwitchToCustomerView={() => {
          window.location.hash = '#/';
          setRoute('customer');
        }}
      />
    );
  }

  // ========================================================
  // ROUTE 2: DELIVERY BOY PORTAL (#/rider)
  // ========================================================
  if (route === 'rider') {
    if (!currentUser) {
      return (
        <div className="min-h-screen bg-linear-to-br from-emerald-950 via-gray-900 to-emerald-900 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-8 shadow-2xl border border-emerald-100 text-center space-y-4 sm:space-y-5">
            <div className="w-14 h-14 sm:w-16 sm:h-16 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
              <Bike className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black text-gray-900">S Kirana Delivery Partner</h2>
              <p className="text-xs text-gray-500 mt-1">
                Sign in with your Delivery Boy mobile number &amp; password created by Admin to view assigned deliveries and verify customer OTPs.
              </p>
            </div>
            <button
              onClick={() => {
                setAuthInitialMode('login');
                setIsAuthOpen(true);
              }}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              <span>Sign In as Delivery Boy</span>
            </button>
            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs">
              <button
                onClick={() => {
                  window.location.hash = '#/';
                  setRoute('customer');
                }}
                className="text-gray-500 hover:text-gray-900 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Storefront</span>
              </button>
              <span className="text-[11px] text-gray-400 font-medium">S Kirana Delivery</span>
            </div>
          </div>

          <AuthModal
            isOpen={isAuthOpen}
            onClose={() => setIsAuthOpen(false)}
            onAuthSuccess={handleAuthSuccess}
            initialMode="login"
          />
        </div>
      );
    }

    if (currentUser.role !== 'rider') {
      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-3 sm:p-4">
          <div className="max-w-md w-full bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-8 shadow-2xl border border-red-200 text-center space-y-4">
            <div className="w-16 h-16 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mx-auto">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <h2 className="text-lg font-black text-gray-900">Access Denied (403 Forbidden)</h2>
            <p className="text-xs text-gray-600 leading-relaxed">
              You are signed in as <span className="font-bold text-gray-900">{currentUser.name}</span> (
              <span className="capitalize font-semibold text-red-600">{currentUser.role}</span>).
              This console is exclusively for authorized S Kirana Delivery Boys.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                onClick={() => {
                  window.location.hash = currentUser.role === 'admin' ? '#/admin' : '#/';
                  setRoute(currentUser.role === 'admin' ? 'admin' : 'customer');
                }}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                {currentUser.role === 'admin' ? 'Go to Admin Dashboard' : 'Return to S Kirana Storefront'}
              </button>
              <button
                onClick={handleLogout}
                className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out &amp; Switch Account</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <RiderDashboard
        currentUser={currentUser}
        onLogout={handleLogout}
        onSwitchToCustomerView={() => {
          window.location.hash = '#/';
          setRoute('customer');
        }}
      />
    );
  }

  // ========================================================
  // ROUTE 3: CUSTOMER STOREFRONT (#/ or default)
  // ========================================================
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans antialiased text-gray-900">
      <main className="flex-1 w-full">
        <CustomerApp
          currentUser={currentUser}
          onOpenAuth={(mode = 'login') => {
            setAuthInitialMode(mode);
            setIsAuthOpen(true);
          }}
          cart={cart}
          onAddToCart={handleAddToCart}
          onUpdateCartQty={handleUpdateCartQty}
          onRemoveFromCart={handleRemoveFromCart}
          onClearCart={handleClearCart}
          isCartOpen={isCartOpen}
          onCloseCart={() => setIsCartOpen(false)}
          onOpenCart={() => setIsCartOpen(true)}
          isFavoritesOpen={isFavoritesOpen}
          onCloseFavorites={() => setIsFavoritesOpen(false)}
          onOpenFavorites={() => setIsFavoritesOpen(true)}
          isOrdersOpen={isOrdersOpen}
          onCloseOrders={() => setIsOrdersOpen(false)}
          onOpenOrders={() => setIsOrdersOpen(true)}
          onOrderPlaced={() => setIsOrdersOpen(true)}
          onUserUpdate={updatedUser => {
            setCurrentUser(updatedUser);
            authStorage.setUser(updatedUser);
          }}
          onLogout={handleLogout}
        />
      </main>

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
        initialMode={authInitialMode}
      />

      <OfflineIndicator />
    </div>
  );
}

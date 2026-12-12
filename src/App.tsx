import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { io, type Socket } from 'socket.io-client';
import {
  ChefHat,
  ChevronRight,
  Clock,
  Heart,
  Home,
  LayoutDashboard,
  Menu as MenuIcon,
  MessageCircle,
  Package,
  Phone,
  Search,
  Settings,
  ShoppingBag,
  Star,
  User as UserIcon,
  X,
} from 'lucide-react';
import { auth, authFetch, logOut, signInWithGoogle, waitForRedirectResult } from './lib/firebase.ts';
import { applyBrandPaletteToDocument } from './shared/colorTheme.ts';
import {
  DEFAULT_STORE_CONFIG,
  formatInr,
  getOrderStatusLabel,
  type AddressDTO,
  type BannerDTO,
  type CartCustomisation,
  type CartItem,
  type CategoryDTO,
  type OrderDTO,
  type ProductDTO,
  type PromoDTO,
  type StoreConfigDTO,
  type UserProfileDTO,
} from './shared/types.ts';
import { CakeImage } from './components/CakeImage.tsx';
import { CartCheckoutView } from './components/CartCheckoutView.tsx';
import { OrderTrackingView } from './components/OrderTrackingView.tsx';
import { OwnerConsoleView, type OwnerSection } from './components/OwnerConsoleView.tsx';
import { ProductDetailSheet } from './components/ProductDetailSheet.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls.tsx';

type CustomerTab = 'home' | 'search' | 'cart' | 'orders' | 'profile';

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

const VALID_CUSTOMER_TABS: CustomerTab[] = ['home', 'search', 'cart', 'orders', 'profile'];
const VALID_OWNER_SECTIONS: OwnerSection[] = ['dashboard', 'orders', 'menu', 'settings'];

export default function App() {
  const [initialUser] = useState<UserProfileDTO | null>(() =>
    loadJsonStorage<UserProfileDTO | null>('vb_user_v1', null),
  );
  const [initialUi] = useState<{
    appMode?: 'customer' | 'owner';
    customerTab?: CustomerTab;
    ownerSection?: OwnerSection;
  }>(() => loadJsonStorage('vb_ui_state_v1', {}));

  const [appMode, setAppMode] = useState<'customer' | 'owner'>(() =>
    initialUi.appMode === 'owner' && initialUser?.role === 'owner' ? 'owner' : 'customer',
  );
  const [customerTab, setCustomerTab] = useState<CustomerTab>(() =>
    initialUi.customerTab && VALID_CUSTOMER_TABS.includes(initialUi.customerTab)
      ? initialUi.customerTab
      : 'home',
  );
  const [ownerSection, setOwnerSection] = useState<OwnerSection>(() =>
    initialUi.ownerSection && VALID_OWNER_SECTIONS.includes(initialUi.ownerSection)
      ? initialUi.ownerSection
      : 'dashboard',
  );

  const [storeConfig, setStoreConfig] = useState<StoreConfigDTO>(DEFAULT_STORE_CONFIG);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [banners, setBanners] = useState<BannerDTO[]>([]);
  const [promos, setPromos] = useState<PromoDTO[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [user, setUser] = useState<UserProfileDTO | null>(initialUser);
  const [addresses, setAddresses] = useState<AddressDTO[]>(() =>
    initialUser ? loadJsonStorage<AddressDTO[]>('vb_addresses_v1', []) : [],
  );
  const [orders, setOrders] = useState<OrderDTO[]>(() =>
    initialUser ? loadJsonStorage<OrderDTO[]>('vb_orders_v1', []) : [],
  );
  const [ownerOrders, setOwnerOrders] = useState<OrderDTO[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

  // Filters & discovery state
  const [activeCategoryId, setActiveCategoryId] = useState<number | 'all'>('all');
  const [egglessOnly, setEgglessOnly] = useState(false);
  const [occasionFilter, setOccasionFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'popular' | 'price_asc' | 'price_desc' | 'rating'>('popular');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeBannerIdx, setActiveBannerIdx] = useState(0);
  const [prefillPromoCode, setPrefillPromoCode] = useState('');

  // Product sheet & persistent cart/wishlist
  const [detailProduct, setDetailProduct] = useState<ProductDTO | null>(null);
  const [cart, setCart] = useState<CartItem[]>(() => loadJsonStorage<CartItem[]>('vb_cart_v1', []));
  const [wishlist, setWishlist] = useState<number[]>(() => loadJsonStorage<number[]>('vb_wishlist_v1', []));
  const [isDark, setIsDark] = useState<boolean>(() => loadJsonStorage<boolean>('vb_dark_v1', false));
  const [toast, setToast] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const explicitSignOutRef = useRef(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const clearAccountState = useCallback(() => {
    setUser(null);
    setAddresses([]);
    setOrders([]);
    setOwnerOrders([]);
    setAppMode('customer');
    removeStorage('vb_user_v1');
    removeStorage('vb_addresses_v1');
    removeStorage('vb_orders_v1');
  }, []);

  // Sync navigation mode & tab so refreshing keeps the user's current screen
  useEffect(() => {
    saveJsonStorage('vb_ui_state_v1', { appMode, customerTab, ownerSection });
  }, [appMode, customerTab, ownerSection]);

  // Cache saved account summary, addresses, and recent orders locally for instant refresh & offline PWA
  useEffect(() => {
    if (user) {
      saveJsonStorage('vb_user_v1', user);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      saveJsonStorage('vb_addresses_v1', addresses);
    }
  }, [user, addresses]);

  useEffect(() => {
    if (user) {
      saveJsonStorage('vb_orders_v1', orders.slice(0, 25));
    }
  }, [user, orders]);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('vb_dark_v1', JSON.stringify(isDark));
    } catch {
      // ignore quota errors
    }
  }, [isDark]);

  // Sync brand accent CSS variables & document title dynamically for white-label stores
  useEffect(() => {
    applyBrandPaletteToDocument(storeConfig.accentColor, isDark);
    document.title = `${storeConfig.storeName} — Cake Delivery`;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', storeConfig.accentColor);
    }
  }, [storeConfig, isDark]);

  // Persist cart & wishlist locally for offline continuity
  useEffect(() => {
    try {
      localStorage.setItem('vb_cart_v1', JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem('vb_wishlist_v1', JSON.stringify(wishlist));
    } catch {
      // ignore storage errors
    }
  }, [wishlist]);

  const fetchBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error('Unable to reach bakery menu.');
      const data = await res.json();
      if (data.storeConfig) setStoreConfig(data.storeConfig);
      setCategories(data.categories ?? []);
      setProducts(data.products ?? []);
      setBanners(data.banners ?? []);
      setPromos(data.promos ?? []);
      setMenuError(null);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Unable to load menu.');
    } finally {
      setLoadingMenu(false);
    }
  }, []);

  const fetchAuthenticatedData = useCallback(async () => {
    try {
      let meRes = await authFetch('/api/me');
      if (meRes.status === 401 && auth.currentUser) {
        meRes = await authFetch('/api/me', {}, true);
      }
      if (meRes.status === 401) {
        clearAccountState();
        return;
      }
      if (!meRes.ok) {
        return;
      }
      const meData = await meRes.json();
      const profile: UserProfileDTO = meData.user;
      setUser(profile);

      const [addrRes, custOrdRes] = await Promise.all([
        authFetch('/api/addresses'),
        authFetch('/api/orders?role=customer'),
      ]);
      if (addrRes.ok) {
        const d = await addrRes.json();
        setAddresses(d.addresses ?? []);
      }
      if (custOrdRes.ok) {
        const d = await custOrdRes.json();
        setOrders(d.orders ?? []);
      }

      if (profile.role === 'owner') {
        const ownerOrdRes = await authFetch('/api/orders?role=owner');
        if (ownerOrdRes.ok) {
          const d = await ownerOrdRes.json();
          setOwnerOrders(d.orders ?? []);
        }
      }
    } catch (err) {
      // Preserve saved local account session across offline launches or cold server wake-ups
      console.error('Failed to sync signed-in data:', err);
    }
  }, [clearAccountState]);

  // Initial menu bootstrap
  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  // Firebase Auth + Persistent Session Cookie + Socket.IO real-time sync
  useEffect(() => {
    let active = true;
    let redirectSettled = false;

    const socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: true,
    });
    socketRef.current = socket;

    const authenticateSocket = async () => {
      const current = auth.currentUser;
      if (current) {
        const token = await current.getIdToken();
        socket.emit('authenticate', { token });
      }
    };

    socket.on('connect', () => {
      authenticateSocket();
    });

    let menuJitterTimer: number | null = null;
    socket.on('menu.updated', () => {
      if (menuJitterTimer) window.clearTimeout(menuJitterTimer);
      menuJitterTimer = window.setTimeout(() => {
        fetchBootstrap();
      }, 200 + Math.floor(Math.random() * 1000));
    });

    socket.on('store.updated', (updatedCfg: StoreConfigDTO) => {
      setStoreConfig(updatedCfg);
    });

    socket.on('order.new', (incoming: OrderDTO) => {
      setOwnerOrders((prev) => {
        if (prev.some((o) => o.id === incoming.id)) {
          return prev.map((o) => (o.id === incoming.id ? incoming : o));
        }
        return [incoming, ...prev];
      });
      showToast(`New order received: ${incoming.orderNo}`);
    });

    socket.on('order.status.changed', (updated: OrderDTO) => {
      setOrders((prev) => {
        if (prev.some((o) => o.id === updated.id)) {
          return prev.map((o) => (o.id === updated.id ? updated : o));
        }
        return prev;
      });
      setOwnerOrders((prev) => {
        if (prev.some((o) => o.id === updated.id)) {
          return prev.map((o) => (o.id === updated.id ? updated : o));
        }
        return prev;
      });
      showToast(`Order ${updated.orderNo}: ${getOrderStatusLabel(updated.status)}`);
    });

    const initializeAuthSession = async () => {
      try {
        const redirectResult = await waitForRedirectResult();
        if (active && redirectResult?.user) {
          explicitSignOutRef.current = false;
          showToast('Signed in & saved on this device.');
        }
      } catch (err: unknown) {
        console.error('Redirect sign-in failed:', err);
        const code = (err as { code?: string })?.code;
        if (active && code === 'auth/unauthorized-domain') {
          showToast(
            'This domain is not authorized in Firebase Auth. Add it in Firebase Console -> Authentication -> Authorized domains.',
          );
        }
      } finally {
        redirectSettled = true;
      }

      if (!active) return;
      await fetchAuthenticatedData();
    };

    void initializeAuthSession();

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser) {
        explicitSignOutRef.current = false;
        await fetchAuthenticatedData();
        try {
          const token = await fbUser.getIdToken();
          socket.emit('authenticate', { token });
        } catch {
          // socket cookie auth remains active
        }
      } else if (redirectSettled) {
        if (explicitSignOutRef.current) {
          clearAccountState();
        } else {
          // Verify whether a persistent HttpOnly session cookie is still active (e.g. PWA restart)
          await fetchAuthenticatedData();
        }
      }
    });

    const handleOnline = () => {
      void fetchBootstrap();
      void fetchAuthenticatedData();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      active = false;
      if (menuJitterTimer) window.clearTimeout(menuJitterTimer);
      window.removeEventListener('online', handleOnline);
      unsubAuth();
      socket.disconnect();
    };
  }, [fetchBootstrap, fetchAuthenticatedData, clearAccountState, showToast]);

  // Refresh owner orders whenever Owner Mode is opened
  useEffect(() => {
    if (appMode === 'owner' && user?.role === 'owner') {
      authFetch('/api/orders?role=owner')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.orders) setOwnerOrders(data.orders);
        })
        .catch(() => {});
    }
  }, [appMode, user?.role]);

  // Watch selected order room over WebSocket
  useEffect(() => {
    if (selectedOrderId && socketRef.current?.connected) {
      socketRef.current.emit('watch-order', { orderId: selectedOrderId });
    }
  }, [selectedOrderId]);

  // Auto-rotate offer carousel softly
  useEffect(() => {
    if (banners.length <= 1) return;
    const id = window.setInterval(() => {
      setActiveBannerIdx((i) => (i + 1) % banners.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, [banners.length]);

  const handleSignIn = async () => {
    try {
      explicitSignOutRef.current = false;
      const result = await signInWithGoogle();
      if (result) {
        await fetchAuthenticatedData();
        showToast('Signed in & account saved on this device.');
      }
    } catch (err: unknown) {
      console.error('Sign in cancelled or failed:', err);
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showToast('Google sign-in was cancelled.');
      } else if (code === 'auth/unauthorized-domain') {
        showToast(
          'This domain is not authorized in Firebase Auth. Add it in Firebase Console -> Authentication -> Authorized domains.',
        );
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to sign in right now.';
        showToast(msg);
      }
    }
  };

  const handleSignOut = async () => {
    explicitSignOutRef.current = true;
    await logOut();
    clearAccountState();
    showToast('Signed out.');
  };

  const handleAddToCart = (payload: {
    product: ProductDTO;
    variantId: number | null;
    variantLabel: string;
    unitPrice: number;
    customisation: CartCustomisation;
  }) => {
    const key = `${payload.product.id}-${payload.variantId ?? 'base'}-${payload.customisation.message ?? ''}-${Boolean(payload.customisation.photoDataUrl)}-${Boolean(payload.customisation.candles)}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) => (i.key === key ? { ...i, qty: i.qty + 1 } : i));
      }
      return [
        ...prev,
        {
          key,
          productId: payload.product.id,
          variantId: payload.variantId,
          name: payload.product.name,
          variantLabel: payload.variantLabel,
          imageUrl: payload.product.imageUrl,
          unitPrice: payload.unitPrice,
          qty: 1,
          isEggless: payload.product.isEggless,
          leadTimeHours: payload.product.leadTimeHours,
          customisation: payload.customisation,
        },
      ];
    });
    showToast(`Added ${payload.product.name} (${payload.variantLabel}) to box`);
  };

  const handleUpdateQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => (item.key === key ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0),
    );
  };

  const handleToggleWishlist = (productId: number) => {
    setWishlist((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId],
    );
  };

  const handleOrderCompleted = (order: OrderDTO) => {
    setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
    if (user?.role === 'owner') {
      setOwnerOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
    }
    setSelectedOrderId(order.id);
    setCustomerTab('orders');
    showToast(`Order ${order.orderNo} placed! Awaiting owner confirmation.`);
  };

  const handleOrderPendingPayment = (order: OrderDTO) => {
    setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
    if (user?.role === 'owner') {
      setOwnerOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
    }
    setSelectedOrderId(order.id);
    setCustomerTab('orders');
    showToast(`Order ${order.orderNo} saved — complete UPI payment from Orders.`);
  };

  const handleOrderUpdated = (updated: OrderDTO) => {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    setOwnerOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
  };

  const handleReorder = (order: OrderDTO) => {
    const restored: CartItem[] = order.itemsSnapshot.map((item, idx) => ({
      key: `reorder-${order.id}-${idx}-${Date.now()}`,
      productId: item.productId,
      variantId: item.variantId,
      name: item.name,
      variantLabel: item.variantLabel,
      imageUrl: item.imageUrl,
      unitPrice: item.unitPrice,
      qty: item.qty,
      isEggless: true,
      leadTimeHours: storeConfig.minLeadHours,
      customisation: item.customisation,
    }));
    setCart(restored);
    setCustomerTab('cart');
    showToast('Previous cake order added to your box.');
  };

  const cartCount = useMemo(() => cart.reduce((sum, i) => sum + i.qty, 0), [cart]);
  const cartSubtotal = useMemo(() => cart.reduce((sum, i) => sum + i.unitPrice * i.qty, 0), [cart]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      if (activeCategoryId !== 'all' && p.categoryId !== activeCategoryId) return false;
      if (egglessOnly && !p.isEggless) return false;
      if (occasionFilter !== 'All' && p.occasion !== occasionFilter) return false;
      if (q) {
        const hay = `${p.name} ${p.description} ${p.occasion} ${p.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') sorted.sort((a, b) => a.basePrice - b.basePrice);
    else if (sortBy === 'price_desc') sorted.sort((a, b) => b.basePrice - a.basePrice);
    else if (sortBy === 'rating') sorted.sort((a, b) => b.ratingAvg - a.ratingAvg);
    else sorted.sort((a, b) => Number(b.isPopular) - Number(a.isPopular));
    return sorted;
  }, [products, activeCategoryId, egglessOnly, occasionFilter, searchQuery, sortBy]);

  const popularProducts = useMemo(() => products.filter((p) => p.isPopular), [products]);
  const newArrivals = useMemo(() => products.filter((p) => p.isNewArrival), [products]);
  const currentBanner = banners[activeBannerIdx] ?? banners[0] ?? null;

  const renderProductCard = (prod: ProductDTO) => {
    const wished = wishlist.includes(prod.id);
    return (
      <article
        key={prod.id}
        onClick={() => setDetailProduct(prod)}
        className="group rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md cursor-pointer flex flex-col"
      >
        <div className="aspect-[4/3] w-full bg-[#F3EFEA] dark:bg-neutral-800 relative overflow-hidden">
          <CakeImage
            src={prod.imageUrl}
            alt={prod.name}
            className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {!prod.isAvailable && (
            <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
              <span className="text-xs font-semibold text-white tracking-wide">Out of Stock</span>
            </div>
          )}
          <button
            type="button"
            aria-label={`Favourite ${prod.name}`}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleWishlist(prod.id);
            }}
            className="absolute top-2.5 right-2.5 h-9 w-9 rounded-full bg-white/90 dark:bg-neutral-900/90 backdrop-blur-xs flex items-center justify-center text-[#57524E] dark:text-neutral-200 hover:scale-105 transition-transform cursor-pointer"
          >
            <Heart
              className="h-4 w-4"
              style={wished ? { fill: 'var(--brand-accent)', color: 'var(--brand-accent)' } : undefined}
            />
          </button>
        </div>

        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-[#6B6560] dark:text-neutral-400">
              <span
                className={`inline-flex h-3 w-3 items-center justify-center rounded-[2px] border shrink-0 ${
                  prod.isEggless ? 'border-emerald-700' : 'border-amber-700'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    prod.isEggless ? 'bg-emerald-700' : 'bg-amber-700'
                  }`}
                />
              </span>
              <span>{prod.isEggless ? 'Eggless' : 'Egg'}</span>
              <span aria-hidden="true">·</span>
              <span>{prod.occasion}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-0.5 tabular-nums font-medium text-[#1C1917] dark:text-neutral-200">
                <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                {(prod.ratingAvg / 10).toFixed(1)}
              </span>
            </div>

            <h3 className="mt-1.5 text-base font-semibold text-[#1C1917] dark:text-neutral-100 leading-snug line-clamp-1">
              {prod.name}
            </h3>
            <p className="mt-1 text-xs text-[#6B6560] dark:text-neutral-400 line-clamp-2 leading-relaxed">
              {prod.description}
            </p>
          </div>

          <div className="flex items-center justify-between pt-2.5 border-t border-[#F2EDE7] dark:border-neutral-800">
            <div>
              <p className="text-sm font-bold font-mono-num text-[#1C1917] dark:text-neutral-100">
                {formatInr(prod.basePrice)}
              </p>
              <p className="text-[11px] text-[#8B837C]">
                {prod.variants[0]?.label ?? '0.5 kg'} · {prod.leadTimeHours}h notice
              </p>
            </div>
            <button
              type="button"
              disabled={!prod.isAvailable}
              onClick={(e) => {
                e.stopPropagation();
                setDetailProduct(prod);
              }}
              className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              Customise
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F6] dark:bg-[#111010] text-[#1C1917] dark:text-[#F5F2EE]">
      {/* Top Navigation Bar — Strict 3-Zone Contract on Desktop, Compact App Bar on Mobile */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white/90 dark:bg-neutral-950/90 backdrop-blur-md border-b border-[#EAE5DF] dark:border-neutral-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setAppMode('customer');
              setCustomerTab('home');
            }}
            className="font-display text-xl font-bold tracking-tight text-[#1C1917] dark:text-neutral-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {storeConfig.storeName}
          </button>

          {/* Zone 2: Desktop 4–5 Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57524E] dark:text-neutral-300">
            {appMode === 'customer' ? (
              <>
                <button
                  type="button"
                  onClick={() => setCustomerTab('home')}
                  className={`hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    customerTab === 'home' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Menu
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerTab('search')}
                  className={`hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    customerTab === 'search' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerTab('orders')}
                  className={`hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    customerTab === 'orders' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Track Orders
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerTab('profile')}
                  className={`hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    customerTab === 'profile' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Profile
                </button>
                {user?.role === 'owner' && (
                  <button
                    type="button"
                    onClick={() => setAppMode('owner')}
                    className="hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Owner Mode
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setOwnerSection('dashboard')}
                  className={`hover:text-[#1C1917] dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer ${
                    ownerSection === 'dashboard' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => setOwnerSection('orders')}
                  className={`hover:text-[#1C1917] dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer ${
                    ownerSection === 'orders' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Orders
                </button>
                <button
                  type="button"
                  onClick={() => setOwnerSection('menu')}
                  className={`hover:text-[#1C1917] dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer ${
                    ownerSection === 'menu' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Menu
                </button>
                <button
                  type="button"
                  onClick={() => setOwnerSection('settings')}
                  className={`hover:text-[#1C1917] dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer ${
                    ownerSection === 'settings' ? 'text-[#1C1917] dark:text-white font-semibold' : ''
                  }`}
                >
                  Settings
                </button>
              </>
            )}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            {appMode === 'customer' ? (
              <button
                type="button"
                onClick={() => setCustomerTab('cart')}
                className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span>{cartCount > 0 ? `Cart (${cartCount}) · ${formatInr(cartSubtotal)}` : 'View Cart'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAppMode('customer')}
                className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                Exit Owner Mode
              </button>
            )}
          </div>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1">
        {appMode === 'owner' && user?.role === 'owner' ? (
          <OwnerConsoleView
            activeSection={ownerSection}
            onChangeSection={setOwnerSection}
            orders={ownerOrders}
            products={products}
            categories={categories}
            banners={banners}
            storeConfig={storeConfig}
            onOrderUpdated={handleOrderUpdated}
            onRefreshBootstrap={fetchBootstrap}
            onStoreConfigUpdated={setStoreConfig}
            onSwitchToCustomer={() => setAppMode('customer')}
          />
        ) : customerTab === 'cart' ? (
          <CartCheckoutView
            cart={cart}
            storeConfig={storeConfig}
            promos={promos}
            user={user}
            addresses={addresses}
            initialPromoCode={prefillPromoCode}
            onUpdateQty={handleUpdateQty}
            onRemoveItem={(key) => setCart((prev) => prev.filter((i) => i.key !== key))}
            onClearCart={() => setCart([])}
            onSignIn={handleSignIn}
            onAddressCreated={(addr) => setAddresses((prev) => [addr, ...prev])}
            onOrderCompleted={handleOrderCompleted}
            onOrderPendingPayment={handleOrderPendingPayment}
            onBrowseMenu={() => setCustomerTab('home')}
          />
        ) : customerTab === 'orders' ? (
          <OrderTrackingView
            orders={orders}
            selectedOrderId={selectedOrderId}
            storeConfig={storeConfig}
            user={user}
            onSelectOrder={setSelectedOrderId}
            onSignIn={handleSignIn}
            onReorder={handleReorder}
            onOrderUpdated={handleOrderUpdated}
            onBrowseMenu={() => setCustomerTab('home')}
          />
        ) : customerTab === 'profile' ? (
          <ProfileView
            user={user}
            addresses={addresses}
            storeConfig={storeConfig}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onUserUpdated={setUser}
            onAddressDeleted={(id) => setAddresses((prev) => prev.filter((a) => a.id !== id))}
            onOpenOwnerMode={() => setAppMode('owner')}
          />
        ) : customerTab === 'search' ? (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-12 space-y-6">
            <div className="max-w-2xl">
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-neutral-100">
                Search Cakes &amp; Occasions
              </h1>
              <div className="mt-3 relative">
                <Search className="h-4 w-4 text-[#8B837C] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Try Belgian truffle, Rasmalai, Biscoff, Birthday, Eggless…"
                  className="w-full min-h-[48px] rounded-2xl border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 pl-11 pr-10 text-sm focus:outline-none focus:border-[var(--brand-accent)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#8B837C] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {['Belgian', 'Rasmalai', 'Red Velvet', 'Biscoff', 'Berry', 'Wedding'].map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setSearchQuery(term)}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 text-xs font-medium text-[#57524E] dark:text-neutral-300 hover:border-[var(--brand-accent)] cursor-pointer"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-10 text-center">
                <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                  No cakes match &ldquo;{searchQuery}&rdquo;
                </p>
                <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1">
                  Try searching by flavour or clear active filters.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredProducts.map(renderProductCard)}
              </div>
            )}
          </div>
        ) : (
          /* HOME FEED (Swiggy-Style Bakery Storefront) */
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-32 md:pb-14 space-y-10">
            {/* Hero / Offer Banner Carousel */}
            {currentBanner && (
              <section className="rounded-3xl overflow-hidden border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#6B6560] dark:text-neutral-400">
                      <span>{storeConfig.tagline}</span>
                      <span aria-hidden="true">·</span>
                      <span>{storeConfig.openHours}</span>
                    </div>
                    <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-[2.65rem] font-semibold tracking-tight text-[#1C1917] dark:text-neutral-100 leading-[1.12] text-balance">
                      {currentBanner.title}
                    </h1>
                    <p className="mt-3 text-sm sm:text-base text-[#57524E] dark:text-neutral-300 max-w-lg leading-relaxed">
                      {currentBanner.subtitle}
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (currentBanner.promoCode) {
                            setPrefillPromoCode(currentBanner.promoCode);
                            showToast(`Code ${currentBanner.promoCode} saved for checkout.`);
                          }
                          document.getElementById('cake-menu')?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="min-h-[46px] px-6 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
                        style={{ backgroundColor: 'var(--brand-accent)' }}
                      >
                        {currentBanner.ctaLabel}
                        <ChevronRight className="h-4 w-4" />
                      </button>

                      <PWAInstallButton storeName={storeConfig.storeName} variant="compact" />

                      {user?.role === 'owner' && (
                        <button
                          type="button"
                          onClick={() => setAppMode('owner')}
                          className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 inline-flex items-center gap-1.5 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                        >
                          <ChefHat className="h-3.5 w-3.5" />
                          Owner Console
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-[#EFEAE4] dark:border-neutral-800 text-xs text-[#6B6560] dark:text-neutral-400">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          From {storeConfig.minLeadHours}h notice
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{storeConfig.advancePercent}% UPI advance</span>
                      </div>
                      {banners.length > 1 && (
                        <div className="flex items-center gap-1.5">
                          {banners.map((b, i) => (
                            <button
                              key={b.id}
                              type="button"
                              aria-label={`Show banner ${i + 1}`}
                              onClick={() => setActiveBannerIdx(i)}
                              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                                i === activeBannerIdx
                                  ? 'w-5 bg-[#1C1917] dark:bg-white'
                                  : 'w-1.5 bg-[#D6D0C9] dark:bg-neutral-700'
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-6 min-h-[240px] sm:min-h-[300px] lg:min-h-full bg-[#F3EFEA] dark:bg-neutral-800 relative">
                  <CakeImage
                    src={currentBanner.imageUrl}
                    alt={currentBanner.title}
                    className="w-full h-full lg:h-full object-cover"
                  />
                </div>
              </section>
            )}

            {/* Quick Mobile Search Trigger + Popular This Week Horizontal Rail */}
            <section className="space-y-4">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
                    Popular This Week
                  </h2>
                  <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5">
                    Most ordered celebration cakes with custom message and photo-print options
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomerTab('search')}
                  className="text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  style={{ color: 'var(--brand-accent)' }}
                >
                  Search all
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {loadingMenu ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-72 rounded-2xl bg-[#EFEAE4] dark:bg-neutral-800 animate-pulse"
                    />
                  ))}
                </div>
              ) : menuError ? (
                <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-5 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-4">
                  <span>{menuError}</span>
                  <button
                    type="button"
                    onClick={fetchBootstrap}
                    className="px-3.5 py-2 rounded-xl bg-white dark:bg-neutral-900 text-xs font-semibold text-[#1C1917] dark:text-white cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div className="flex gap-4 overflow-x-auto no-scrollbar pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
                  {popularProducts.map((prod) => (
                    <div
                      key={prod.id}
                      onClick={() => setDetailProduct(prod)}
                      className="w-[260px] sm:w-[280px] shrink-0 rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden cursor-pointer hover:shadow-md transition-shadow"
                    >
                      <div className="aspect-[4/3] bg-[#F3EFEA] relative">
                        <CakeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                      </div>
                      <div className="p-3.5">
                        <div className="flex items-center justify-between text-xs text-[#6B6560] dark:text-neutral-400">
                          <span>{prod.isEggless ? 'Eggless' : 'Egg'} · {prod.occasion}</span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums font-semibold text-[#1C1917] dark:text-neutral-100">
                            <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                            {(prod.ratingAvg / 10).toFixed(1)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-[#1C1917] dark:text-neutral-100 truncate">
                          {prod.name}
                        </p>
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-sm font-bold font-mono-num">{formatInr(prod.basePrice)}</span>
                          <span className="text-xs font-semibold" style={{ color: 'var(--brand-accent)' }}>
                            Customise
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Full Interactive Catalogue with Category Chips & Filters */}
            <section id="cake-menu" className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
                    Handcrafted Cake Menu
                  </h2>
                  <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5">
                    Tap any cake to pick weight (0.5 kg – 3 kg), add your message, or upload a photo print
                  </p>
                </div>

                {/* Filter Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEgglessOnly((e) => !e)}
                    className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      egglessOnly
                        ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : 'border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[#57524E] dark:text-neutral-300'
                    }`}
                  >
                    100% Eggless
                  </button>

                  <select
                    aria-label="Filter by occasion"
                    value={occasionFilter}
                    onChange={(e) => setOccasionFilter(e.target.value)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold text-[#57524E] dark:text-neutral-300"
                  >
                    <option value="All">All Occasions</option>
                    <option value="Birthday">Birthday</option>
                    <option value="Anniversary">Anniversary</option>
                    <option value="Festive">Festive</option>
                    <option value="Wedding">Wedding</option>
                  </select>

                  <select
                    aria-label="Sort cakes"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold text-[#57524E] dark:text-neutral-300"
                  >
                    <option value="popular">Sort: Popular</option>
                    <option value="rating">Sort: Top Rated</option>
                    <option value="price_asc">Price: Low to High</option>
                    <option value="price_desc">Price: High to Low</option>
                  </select>
                </div>
              </div>

              {/* Category Filter Buttons */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setActiveCategoryId('all')}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeCategoryId === 'all'
                      ? 'text-white'
                      : 'bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 text-[#57524E] dark:text-neutral-300'
                  }`}
                  style={activeCategoryId === 'all' ? { backgroundColor: 'var(--brand-accent)' } : undefined}
                >
                  All Cakes ({products.length})
                </button>
                {categories.map((cat) => {
                  const active = activeCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategoryId(cat.id)}
                      className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'text-white'
                          : 'bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 text-[#57524E] dark:text-neutral-300'
                      }`}
                      style={active ? { backgroundColor: 'var(--brand-accent)' } : undefined}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>

              {filteredProducts.length === 0 ? (
                <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-10 text-center">
                  <p className="text-sm font-semibold">No cakes match your current filters.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCategoryId('all');
                      setEgglessOnly(false);
                      setOccasionFilter('All');
                    }}
                    className="mt-3 text-xs font-semibold cursor-pointer"
                    style={{ color: 'var(--brand-accent)' }}
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredProducts.map(renderProductCard)}
                </div>
              )}
            </section>

            {/* New Arrivals Spotlight */}
            {newArrivals.length > 0 && (
              <section className="pt-4 border-t border-[#EAE5DF] dark:border-neutral-800 space-y-4">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
                    Fresh From Our Kitchen
                  </h2>
                  <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5">
                    Seasonal small-batch releases available for scheduled delivery and pickup
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {newArrivals.slice(0, 3).map(renderProductCard)}
                </div>
              </section>
            )}

            {/* Bakery Contact & Order Support Footer */}
            <footer className="pt-6 border-t border-[#EAE5DF] dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                  {storeConfig.storeName} · Custom Cake Support
                </p>
                <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5">
                  {storeConfig.openHours} · {storeConfig.supportPhone}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`tel:${storeConfig.supportPhone.replace(/\s+/g, '')}`}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Call {storeConfig.supportPhone}
                </a>
                <a
                  href={`https://wa.me/${storeConfig.supportWhatsapp.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </a>
              </div>
            </footer>
          </div>
        )}
      </main>

      {/* Mobile Sticky View-Cart Bar (Only on Home/Search when cart has items) */}
      {appMode === 'customer' &&
        (customerTab === 'home' || customerTab === 'search') &&
        cartCount > 0 && (
          <div className="md:hidden fixed bottom-[68px] left-3 right-3 z-30">
            <button
              type="button"
              onClick={() => setCustomerTab('cart')}
              className="w-full min-h-[46px] px-4 rounded-2xl text-white shadow-lg flex items-center justify-between text-xs font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              <span className="font-mono-num">
                {cartCount} {cartCount === 1 ? 'cake' : 'cakes'} · {formatInr(cartSubtotal)}
              </span>
              <span className="inline-flex items-center gap-1">
                View Cart
                <ChevronRight className="h-4 w-4" />
              </span>
            </button>
          </div>
        )}

      {/* Mobile Fixed Bottom Navigation Bar (Thumb-Zone Ergonomics) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md border-t border-[#EAE5DF] dark:border-neutral-800 pb-safe"
      >
        {appMode === 'customer' ? (
          <div className="grid grid-cols-5 h-15 items-center">
            {(
              [
                ['home', 'Home', Home],
                ['search', 'Search', Search],
                ['cart', 'Cart', ShoppingBag],
                ['orders', 'Orders', Package],
                ['profile', 'Profile', UserIcon],
              ] as const
            ).map(([tabKey, label, Icon]) => {
              const active = customerTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setCustomerTab(tabKey)}
                  className="min-h-[44px] flex flex-col items-center justify-center relative cursor-pointer"
                  style={active ? { color: 'var(--brand-accent)' } : undefined}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {tabKey === 'cart' && cartCount > 0 && (
                      <span
                        className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center font-mono-num"
                        style={{ backgroundColor: 'var(--brand-accent)' }}
                      >
                        {cartCount}
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[10px] mt-0.5 font-medium ${
                      active ? '' : 'text-[#6B6560] dark:text-neutral-400'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-4 h-15 items-center">
            {(
              [
                ['dashboard', 'Dashboard', LayoutDashboard],
                ['orders', 'Orders', Package],
                ['menu', 'Menu', MenuIcon],
                ['settings', 'Settings', Settings],
              ] as const
            ).map(([secKey, label, Icon]) => {
              const active = ownerSection === secKey;
              return (
                <button
                  key={secKey}
                  type="button"
                  onClick={() => setOwnerSection(secKey)}
                  className="min-h-[44px] flex flex-col items-center justify-center cursor-pointer"
                  style={active ? { color: 'var(--brand-accent)' } : undefined}
                >
                  <Icon className="h-5 w-5" />
                  <span
                    className={`text-[10px] mt-0.5 font-medium ${
                      active ? '' : 'text-[#6B6560] dark:text-neutral-400'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Product Detail & Customisation Sheet */}
      {detailProduct && (
        <ProductDetailSheet
          product={detailProduct}
          storeConfig={storeConfig}
          isWishlisted={wishlist.includes(detailProduct.id)}
          onToggleWishlist={handleToggleWishlist}
          onClose={() => setDetailProduct(null)}
          onAddToCart={handleAddToCart}
        />
      )}

      {/* Non-intrusive Toast Feedback */}
      {toast && (
        <div
          role="status"
          className="fixed top-18 right-4 z-50 max-w-sm rounded-xl bg-[#1C1917] dark:bg-white text-white dark:text-[#1C1917] px-4 py-3 text-xs font-semibold shadow-xl flex items-center gap-3"
        >
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

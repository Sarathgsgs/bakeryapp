import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  ChefHat,
  Edit3,
  Image as ImageIcon,
  Palette,
  Plus,
  Printer,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  BRAND_THEME_PRESETS,
  formatInr,
  getOrderStatusLabel,
  ORDER_TIMELINE_STEPS,
  STATUS_NEXT_MAP,
  type BannerDTO,
  type CategoryDTO,
  type OrderDTO,
  type OrderStatus,
  type ProductDTO,
  type PromoDTO,
  type StoreConfigDTO,
} from '../shared/types.ts';
import { CakeImage } from './CakeImage.tsx';

export type OwnerSection = 'dashboard' | 'orders' | 'menu' | 'settings';

interface OwnerConsoleViewProps {
  activeSection: OwnerSection;
  onChangeSection: (section: OwnerSection) => void;
  orders: OrderDTO[];
  products: ProductDTO[];
  categories: CategoryDTO[];
  banners: BannerDTO[];
  storeConfig: StoreConfigDTO;
  onOrderUpdated: (order: OrderDTO) => void;
  onRefreshBootstrap: () => Promise<void>;
  onStoreConfigUpdated: (config: StoreConfigDTO) => void;
  onSwitchToCustomer: () => void;
}

const IMAGE_PRESETS = [
  { label: 'Belgian Truffle', url: '/src/assets/images/cake_belgian_truffle_1796886471306.jpg' },
  { label: 'Red Velvet', url: '/src/assets/images/cake_red_velvet_1796886474234.jpg' },
  { label: 'Kesar Rasmalai', url: '/src/assets/images/cake_rasmalai_fusion_1796886474079.jpg' },
  { label: 'Berry Shortcake', url: '/src/assets/images/cake_berry_shortcake_1796886473896.jpg' },
  { label: 'Lotus Biscoff', url: '/src/assets/images/cake_lotus_biscoff_1796886474758.jpg' },
  { label: 'Celebration Tier', url: '/src/assets/images/hero_signature_cake_1796886472697.jpg' },
];

async function compressUploadedImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const maxDim = 960;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Unable to process image in browser.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const OwnerConsoleView: React.FC<OwnerConsoleViewProps> = ({
  activeSection,
  onChangeSection,
  orders,
  products,
  categories,
  banners,
  storeConfig,
  onOrderUpdated,
  onRefreshBootstrap,
  onStoreConfigUpdated,
  onSwitchToCustomer,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'incoming' | 'kitchen' | 'delivery' | 'done'>('all');
  const [selectedOrder, setSelectedOrder] = useState<OrderDTO | null>(orders[0] ?? null);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  // Menu Editor Modal
  const [editingProduct, setEditingProduct] = useState<ProductDTO | 'new' | null>(null);
  const [productForm, setProductForm] = useState<{
    categoryId: number;
    name: string;
    description: string;
    imageUrl: string;
    basePrice: number;
    isEggless: boolean;
    occasion: string;
    allergens: string;
    leadTimeHours: number;
    isPopular: boolean;
    isNewArrival: boolean;
    isAvailable: boolean;
    variants: Array<{ id?: number; label: string; priceDelta: number; serves: string }>;
  }>({
    categoryId: categories[0]?.id ?? 1,
    name: '',
    description: '',
    imageUrl: IMAGE_PRESETS[0].url,
    basePrice: 799,
    isEggless: true,
    occasion: 'Birthday',
    allergens: 'Contains dairy, gluten',
    leadTimeHours: 4,
    isPopular: false,
    isNewArrival: true,
    isAvailable: true,
    variants: [
      { label: '0.5 kg', priceDelta: 0, serves: '4–6' },
      { label: '1 kg', priceDelta: 650, serves: '8–10' },
      { label: '1.5 kg', priceDelta: 1250, serves: '12–15' },
    ],
  });
  const [savingProduct, setSavingProduct] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Categories & Promos Management
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [ownerPromos, setOwnerPromos] = useState<PromoDTO[]>([]);
  const [promoForm, setPromoForm] = useState({
    code: '',
    title: '',
    type: 'percent' as 'percent' | 'flat',
    value: 15,
    minOrder: 799,
    maxDiscount: 250,
  });
  const [dashboardStats, setDashboardStats] = useState<{
    newOrders: number;
    inProgress: number;
    revenueTotal: number;
    advanceCollected: number;
    outOfStockCount: number;
  } | null>(null);

  const handleProductPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageUploadError(null);
    if (!file.type.startsWith('image/')) {
      setImageUploadError('Please choose a JPG, PNG, or WebP photo.');
      return;
    }
    setUploadingImage(true);
    try {
      const dataUrl = await compressUploadedImage(file);
      setProductForm((prev) => ({ ...prev, imageUrl: dataUrl }));
    } catch (err) {
      setImageUploadError(err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleBannerPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await compressUploadedImage(file);
      setBannerForm((prev) => ({ ...prev, imageUrl: dataUrl }));
      setNotice('Custom banner image ready to publish.');
    } catch {
      setNotice('Could not read selected banner image.');
    } finally {
      e.target.value = '';
    }
  };

  // Banner creation form
  const [bannerForm, setBannerForm] = useState({
    title: '',
    subtitle: '',
    ctaLabel: 'Order now',
    promoCode: '',
    imageUrl: IMAGE_PRESETS[5].url,
  });

  // White-label Store Settings form
  const [configForm, setConfigForm] = useState<StoreConfigDTO>(storeConfig);
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    setConfigForm(storeConfig);
  }, [storeConfig]);

  useEffect(() => {
    authFetch('/api/owner/promos')
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (d?.promos) setOwnerPromos(d.promos);
      })
      .catch(() => {});

    authFetch('/api/owner/dashboard')
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (d?.stats) setDashboardStats(d.stats);
      })
      .catch(() => {});
  }, [orders.length, products.length]);

  useEffect(() => {
    if (selectedOrder) {
      const updated = orders.find((o) => o.id === selectedOrder.id);
      if (updated) setSelectedOrder(updated);
    } else if (orders.length > 0) {
      setSelectedOrder(orders[0]);
    }
  }, [orders, selectedOrder]);

  const stats = useMemo(() => {
    if (dashboardStats) {
      return {
        incoming: dashboardStats.newOrders,
        inProgress: dashboardStats.inProgress,
        revenue: dashboardStats.revenueTotal,
        advanceCollected: dashboardStats.advanceCollected,
        outOfStock: dashboardStats.outOfStockCount,
      };
    }
    const active = orders.filter((o) => !['delivered', 'cancelled'].includes(o.status));
    const incoming = orders.filter((o) => ['placed', 'confirmed'].includes(o.status));
    const revenue = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((s, o) => s + o.total, 0);
    const advanceCollected = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((s, o) => s + o.paidAmount, 0);
    const outOfStock = products.filter((p) => !p.isAvailable).length;
    return {
      incoming: incoming.length,
      inProgress: active.length,
      revenue,
      advanceCollected,
      outOfStock,
    };
  }, [dashboardStats, orders, products]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter === 'incoming') return ['placed', 'confirmed'].includes(o.status);
      if (statusFilter === 'kitchen') return o.status === 'in_preparation';
      if (statusFilter === 'delivery') return o.status === 'out_for_delivery';
      if (statusFilter === 'done') return ['delivered', 'cancelled'].includes(o.status);
      return true;
    });
  }, [orders, statusFilter]);

  const handleStatusChange = async (
    order: OrderDTO,
    nextStatus: OrderStatus,
    extra?: { note?: string; declineReason?: string; markBalanceCollected?: boolean },
  ) => {
    setUpdatingOrderId(order.id);
    setNotice(null);
    try {
      const res = await authFetch(`/api/owner/orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Failed to update order status.');
        return;
      }
      onOrderUpdated(data.order);
      setSelectedOrder(data.order);
      setDeclineReason('');
      setNotice(`Order ${order.orderNo} updated to ${getOrderStatusLabel(nextStatus)}. Customer notified live.`);
    } catch {
      setNotice('Unable to update order right now.');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const openProductModal = (prod: ProductDTO | 'new') => {
    setImageUploadError(null);
    setEditingProduct(prod);
    if (prod === 'new') {
      setProductForm({
        categoryId: categories[0]?.id ?? 1,
        name: '',
        description: '',
        imageUrl: IMAGE_PRESETS[0].url,
        basePrice: 799,
        isEggless: true,
        occasion: 'Birthday',
        allergens: 'Contains dairy, gluten',
        leadTimeHours: 4,
        isPopular: false,
        isNewArrival: true,
        isAvailable: true,
        variants: [
          { label: '0.5 kg', priceDelta: 0, serves: '4–6' },
          { label: '1 kg', priceDelta: 650, serves: '8–10' },
          { label: '1.5 kg', priceDelta: 1250, serves: '12–15' },
        ],
      });
    } else {
      setProductForm({
        categoryId: prod.categoryId,
        name: prod.name,
        description: prod.description,
        imageUrl: prod.imageUrl,
        basePrice: prod.basePrice,
        isEggless: prod.isEggless,
        occasion: prod.occasion,
        allergens: prod.allergens,
        leadTimeHours: prod.leadTimeHours,
        isPopular: prod.isPopular,
        isNewArrival: prod.isNewArrival,
        isAvailable: prod.isAvailable,
        variants:
          prod.variants.length > 0
            ? prod.variants.map((v) => ({
                id: v.id,
                label: v.label,
                priceDelta: v.priceDelta,
                serves: v.serves,
              }))
            : [{ label: '0.5 kg', priceDelta: 0, serves: '4–6' }],
      });
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProduct(true);
    setNotice(null);
    try {
      const payload = {
        categoryId: Number(productForm.categoryId),
        name: productForm.name,
        description: productForm.description,
        imageUrl: productForm.imageUrl,
        basePrice: Number(productForm.basePrice),
        isEggless: productForm.isEggless,
        occasion: productForm.occasion,
        tags: productForm.isEggless ? ['Eggless'] : ['Fresh Baked'],
        allergens: productForm.allergens,
        leadTimeHours: Number(productForm.leadTimeHours),
        isPopular: productForm.isPopular,
        isNewArrival: productForm.isNewArrival,
        isAvailable: productForm.isAvailable,
        variants: productForm.variants.map((v) => ({
          ...(v.id ? { id: v.id } : {}),
          label: v.label.trim() || '0.5 kg',
          priceDelta: Math.max(0, Number(v.priceDelta) || 0),
          serves: v.serves.trim() || '4–6',
        })),
      };

      const isNew = editingProduct === 'new';
      const url = isNew ? '/api/owner/products' : `/api/owner/products/${editingProduct?.id}`;
      const res = await authFetch(url, {
        method: isNew ? 'POST' : 'PUT',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not save cake.');
        return;
      }
      await onRefreshBootstrap();
      setEditingProduct(null);
      setNotice(isNew ? 'New cake added to live customer menu.' : 'Cake updated on live menu.');
    } catch {
      setNotice('Unable to save cake.');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleStock = async (prod: ProductDTO) => {
    try {
      const res = await authFetch(`/api/owner/products/${prod.id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable: !prod.isAvailable }),
      });
      if (res.ok) {
        await onRefreshBootstrap();
        setNotice(`${prod.name} marked ${!prod.isAvailable ? 'In Stock' : 'Out of Stock'}.`);
      }
    } catch {
      setNotice('Unable to toggle stock.');
    }
  };

  const handleDeleteProduct = async (prod: ProductDTO) => {
    try {
      const res = await authFetch(`/api/owner/products/${prod.id}`, { method: 'DELETE' });
      if (res.ok) {
        await onRefreshBootstrap();
        setNotice(`${prod.name} removed from menu.`);
      }
    } catch {
      setNotice('Unable to remove cake.');
    }
  };

  const handleAddBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bannerForm.title.trim() || !bannerForm.subtitle.trim()) return;
    try {
      const res = await authFetch('/api/owner/banners', {
        method: 'POST',
        body: JSON.stringify({ ...bannerForm, isActive: true }),
      });
      if (res.ok) {
        setBannerForm({
          title: '',
          subtitle: '',
          ctaLabel: 'Order now',
          promoCode: '',
          imageUrl: IMAGE_PRESETS[5].url,
        });
        await onRefreshBootstrap();
        setNotice('Offer banner published to Customer home feed.');
      }
    } catch {
      setNotice('Could not publish banner.');
    }
  };

  const handleDeleteBanner = async (id: number) => {
    const res = await authFetch(`/api/owner/banners/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await onRefreshBootstrap();
      setNotice('Offer banner removed.');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    try {
      const res = await authFetch('/api/owner/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: newCategoryName.trim(),
          description: newCategoryDesc.trim(),
          sortOrder: categories.length + 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not create category.');
        return;
      }
      setNewCategoryName('');
      setNewCategoryDesc('');
      await onRefreshBootstrap();
      setNotice(`Category "${data.category.name}" added.`);
    } catch {
      setNotice('Unable to create category.');
    }
  };

  const handleDeleteCategory = async (cat: CategoryDTO) => {
    try {
      const res = await authFetch(`/api/owner/categories/${cat.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not remove category.');
        return;
      }
      await onRefreshBootstrap();
      setNotice(`Category "${cat.name}" removed.`);
    } catch {
      setNotice('Unable to remove category.');
    }
  };

  const handleAddPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoForm.code.trim() || !promoForm.title.trim()) return;
    try {
      const res = await authFetch('/api/owner/promos', {
        method: 'POST',
        body: JSON.stringify({
          ...promoForm,
          code: promoForm.code.trim().toUpperCase(),
          value: Number(promoForm.value),
          minOrder: Number(promoForm.minOrder),
          maxDiscount: Number(promoForm.maxDiscount),
          isActive: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not save promo coupon.');
        return;
      }
      setOwnerPromos((prev) => [...prev, data.promo]);
      setPromoForm({
        code: '',
        title: '',
        type: 'percent',
        value: 15,
        minOrder: 799,
        maxDiscount: 250,
      });
      await onRefreshBootstrap();
      setNotice(`Coupon ${data.promo.code} created.`);
    } catch {
      setNotice('Unable to create coupon.');
    }
  };

  const handleTogglePromo = async (promo: PromoDTO) => {
    const res = await authFetch(`/api/owner/promos/${promo.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !promo.isActive }),
    });
    if (res.ok) {
      const data = await res.json();
      setOwnerPromos((prev) => prev.map((p) => (p.id === promo.id ? data.promo : p)));
      await onRefreshBootstrap();
    }
  };

  const handleDeletePromo = async (id: number) => {
    const res = await authFetch(`/api/owner/promos/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setOwnerPromos((prev) => prev.filter((p) => p.id !== id));
      await onRefreshBootstrap();
      setNotice('Coupon removed.');
    }
  };

  const handleSaveStoreConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/owner/store-config', {
        method: 'PUT',
        body: JSON.stringify({
          storeName: configForm.storeName,
          tagline: configForm.tagline,
          accentColor: configForm.accentColor,
          advancePercent: Number(configForm.advancePercent),
          deliveryFee: Number(configForm.deliveryFee),
          freeDeliveryAbove: Number(configForm.freeDeliveryAbove),
          minLeadHours: Number(configForm.minLeadHours),
          openHours: configForm.openHours,
          supportPhone: configForm.supportPhone,
          supportWhatsapp: configForm.supportWhatsapp,
          defaultCity: configForm.defaultCity,
          defaultPincode: configForm.defaultPincode,
          deliverySlots: configForm.deliverySlots,
          maxOrdersPerSlot: Number(configForm.maxOrdersPerSlot),
          enablePhotoCake: configForm.enablePhotoCake,
          enableCoupons: configForm.enableCoupons,
          enableReviews: configForm.enableReviews,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || 'Could not update store configuration.');
        return;
      }
      onStoreConfigUpdated(data.storeConfig);
      setNotice('White-label branding & store settings saved and broadcast live.');
    } catch {
      setNotice('Unable to save store settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-12">
      {/* Owner Sub-Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <p className="text-xs font-semibold text-[#6B6560] dark:text-neutral-400">
            Bakery Partner Console · {storeConfig.storeName}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-neutral-100 mt-0.5">
            {activeSection === 'dashboard' && 'Kitchen Dashboard'}
            {activeSection === 'orders' && 'Live Orders Board'}
            {activeSection === 'menu' && 'Menu & Offers Manager'}
            {activeSection === 'settings' && 'Brand & White-Label Studio'}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="hidden md:inline-flex p-1 rounded-xl bg-[#F3EFEA] dark:bg-neutral-800">
            {(
              [
                ['dashboard', 'Dashboard'],
                ['orders', `Orders (${stats.inProgress})`],
                ['menu', 'Menu & Offers'],
                ['settings', 'Brand & Settings'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangeSection(key)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  activeSection === key
                    ? 'bg-white dark:bg-neutral-900 text-[#1C1917] dark:text-neutral-100 shadow-xs'
                    : 'text-[#6B6560] dark:text-neutral-400 hover:text-[#1C1917] dark:hover:text-neutral-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onSwitchToCustomer}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 whitespace-nowrap cursor-pointer"
          >
            Customer Preview
          </button>
        </div>
      </div>

      {notice && (
        <div className="mb-5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* DASHBOARD */}
      {activeSection === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5">
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">New &amp; Confirmed</p>
              <p className="text-3xl font-bold font-mono-num text-[#1C1917] dark:text-neutral-100 mt-1.5">
                {stats.incoming}
              </p>
              <p className="text-xs text-[#8B837C] mt-1">Awaiting oven start</p>
            </div>
            <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5">
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">Active In Kitchen</p>
              <p className="text-3xl font-bold font-mono-num text-[#1C1917] dark:text-neutral-100 mt-1.5">
                {stats.inProgress}
              </p>
              <p className="text-xs text-[#8B837C] mt-1">Baking to delivery</p>
            </div>
            <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5">
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">Order Revenue</p>
              <p className="text-3xl font-bold font-mono-num text-[#1C1917] dark:text-neutral-100 mt-1.5">
                {formatInr(stats.revenue)}
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1 font-mono-num">
                {formatInr(stats.advanceCollected)} UPI verified
              </p>
            </div>
            <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5">
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">Out of Stock Cakes</p>
              <p className="text-3xl font-bold font-mono-num text-[#1C1917] dark:text-neutral-100 mt-1.5">
                {stats.outOfStock}
              </p>
              <p className="text-xs text-[#8B837C] mt-1">Of {products.length} listed items</p>
            </div>
          </div>

          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100">
                Active Orders Queue
              </h2>
              <button
                type="button"
                onClick={() => onChangeSection('orders')}
                className="text-xs font-semibold cursor-pointer"
                style={{ color: 'var(--brand-accent)' }}
              >
                Open Full Board
              </button>
            </div>

            {orders.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#6B6560] dark:text-neutral-400">
                No orders placed yet. Switch to Customer Preview to place a test cake order and watch it appear here live.
              </div>
            ) : (
              <div className="divide-y divide-[#EFEAE4] dark:divide-neutral-800">
                {orders.slice(0, 6).map((order) => {
                  const nextStatus = STATUS_NEXT_MAP[order.status];
                  return (
                    <div key={order.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                          <span className="font-mono-num">{order.orderNo}</span> · {order.customerName}
                        </p>
                        <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                          {order.itemsSnapshot.map((i) => `${i.qty}× ${i.name} (${i.variantLabel})`).join(', ')} · {order.deliveryDate} ({order.timeSlot})
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-xs font-medium text-[#57524E] dark:text-neutral-300">
                          {getOrderStatusLabel(order.status)}
                        </span>
                        {nextStatus && (
                          <button
                            type="button"
                            disabled={updatingOrderId === order.id}
                            onClick={() =>
                              handleStatusChange(order, nextStatus, {
                                markBalanceCollected: nextStatus === 'delivered',
                              })
                            }
                            className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                            style={{ backgroundColor: 'var(--brand-accent)' }}
                          >
                            Move to {getOrderStatusLabel(nextStatus)}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ORDERS BOARD */}
      {activeSection === 'orders' && (
        <div className="space-y-5">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {(
              [
                ['all', 'All Orders'],
                ['incoming', 'Placed & Confirmed'],
                ['kitchen', 'In Preparation'],
                ['delivery', 'Out for Delivery'],
                ['done', 'Completed'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === key
                    ? 'text-white'
                    : 'bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 text-[#57524E] dark:text-neutral-300'
                }`}
                style={statusFilter === key ? { backgroundColor: 'var(--brand-accent)' } : undefined}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-2.5">
              {filteredOrders.length === 0 ? (
                <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center text-sm text-[#6B6560]">
                  No orders in this filter.
                </div>
              ) : (
                filteredOrders.map((o) => {
                  const active = selectedOrder?.id === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setSelectedOrder(o)}
                      className={`w-full text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                        active
                          ? 'border-[var(--brand-accent)] bg-white dark:bg-neutral-900 shadow-xs'
                          : 'border-[#E7E2DC] dark:border-neutral-800 bg-white/70 dark:bg-neutral-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="font-mono-num text-[#1C1917] dark:text-neutral-100">
                          {o.orderNo}
                        </span>
                        <span style={{ color: 'var(--brand-accent)' }}>
                          {getOrderStatusLabel(o.status)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100 mt-1">
                        {o.customerName} · {o.customerPhone}
                      </p>
                      <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5 truncate">
                        {o.itemsSnapshot.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                      </p>
                      <div className="mt-2 flex items-center justify-between text-xs text-[#6B6560] dark:text-neutral-400 font-mono-num">
                        <span>{o.deliveryDate} · {o.timeSlot}</span>
                        <span>Paid {formatInr(o.paidAmount)} / {formatInr(o.total)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="lg:col-span-7">
              {selectedOrder ? (
                <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#EFEAE4] dark:border-neutral-800">
                    <div>
                      <p className="font-mono-num text-xs text-[#6B6560] dark:text-neutral-400">
                        {selectedOrder.orderNo} · {selectedOrder.fulfillmentType.toUpperCase()}
                      </p>
                      <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-neutral-100 mt-0.5">
                        {selectedOrder.customerName} ({selectedOrder.customerPhone})
                      </h3>
                      <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5">
                        Slot: {selectedOrder.deliveryDate} · {selectedOrder.timeSlot}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Packing Slip
                    </button>
                  </div>

                  {/* One-Tap Status Progression */}
                  {selectedOrder.status !== 'cancelled' && selectedOrder.status !== 'delivered' && (
                    <div className="space-y-3">
                      <p className="text-xs font-semibold text-[#57524E] dark:text-neutral-400">
                        One-Tap Kitchen &amp; Delivery Action
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {STATUS_NEXT_MAP[selectedOrder.status] && (
                          <button
                            type="button"
                            disabled={updatingOrderId === selectedOrder.id}
                            onClick={() => {
                              const next = STATUS_NEXT_MAP[selectedOrder.status]!;
                              handleStatusChange(selectedOrder, next, {
                                markBalanceCollected: next === 'delivered',
                              });
                            }}
                            className="min-h-[44px] px-5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                            style={{ backgroundColor: 'var(--brand-accent)' }}
                          >
                            <ChefHat className="h-4 w-4" />
                            Advance to {getOrderStatusLabel(STATUS_NEXT_MAP[selectedOrder.status]!)}
                          </button>
                        )}
                        {selectedOrder.balanceDue > 0 && !selectedOrder.balanceCollected && (
                          <button
                            type="button"
                            disabled={updatingOrderId === selectedOrder.id}
                            onClick={() =>
                              handleStatusChange(selectedOrder, selectedOrder.status, {
                                markBalanceCollected: true,
                                note: `Balance ${formatInr(selectedOrder.balanceDue)} collected on delivery`,
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                            Mark Balance Collected ({formatInr(selectedOrder.balanceDue)})
                          </button>
                        )}
                      </div>

                      {/* Jump to any status */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {ORDER_TIMELINE_STEPS.map((st) => (
                          <button
                            key={st.key}
                            type="button"
                            disabled={updatingOrderId === selectedOrder.id || selectedOrder.status === st.key}
                            onClick={() => handleStatusChange(selectedOrder, st.key)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                              selectedOrder.status === st.key
                                ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[#1C1917] dark:text-neutral-100'
                                : 'border-[#E7E2DC] dark:border-neutral-700 text-[#6B6560] dark:text-neutral-400 hover:text-[#1C1917]'
                            }`}
                          >
                            {st.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Customisation Details (Photo Cake + Message) */}
                  <div className="space-y-3 pt-3 border-t border-[#EFEAE4] dark:border-neutral-800">
                    <p className="text-xs font-semibold text-[#57524E] dark:text-neutral-400">
                      Cakes &amp; Customisation Brief
                    </p>
                    {selectedOrder.itemsSnapshot.map((item, idx) => (
                      <div
                        key={`${item.productId}-${idx}`}
                        className="rounded-xl bg-[#FAF8F6] dark:bg-neutral-950 p-3.5 flex gap-3.5"
                      >
                        <div className="h-14 w-14 rounded-lg overflow-hidden shrink-0">
                          <CakeImage src={item.imageUrl} alt={item.name} className="w-full h-full" />
                        </div>
                        <div className="flex-1 text-xs space-y-1">
                          <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                            {item.qty} × {item.name} ({item.variantLabel})
                          </p>
                          {item.customisation.message && (
                            <p className="font-medium text-[#1C1917] dark:text-neutral-200">
                              Piped message: &ldquo;{item.customisation.message}&rdquo;
                            </p>
                          )}
                          {item.customisation.topperText && (
                            <p>Topper: {item.customisation.topperText}</p>
                          )}
                          <p className="text-[#6B6560] dark:text-neutral-400">
                            {item.customisation.candles ? 'Include sparkler candles · ' : ''}
                            {item.customisation.knifeAndPlates !== false ? 'Include knife & 6 plates' : 'No cutlery'}
                          </p>
                          {item.customisation.photoDataUrl && (
                            <div className="pt-1.5 flex items-center gap-3">
                              <img
                                src={item.customisation.photoDataUrl}
                                alt="Customer uploaded photo cake print"
                                className="h-16 w-16 rounded-lg object-cover border border-[#E7E2DC]"
                              />
                              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                Edible sugar-sheet photo attached
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Financials & Address */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#EFEAE4] dark:border-neutral-800 text-xs">
                    <div>
                      <p className="font-semibold text-[#57524E] dark:text-neutral-400 mb-1">Delivery Details</p>
                      {selectedOrder.addressSnapshot ? (
                        <p className="text-[#3F3A36] dark:text-neutral-300 leading-relaxed">
                          {selectedOrder.addressSnapshot.line1}
                          {selectedOrder.addressSnapshot.line2 ? `, ${selectedOrder.addressSnapshot.line2}` : ''},{' '}
                          {selectedOrder.addressSnapshot.city} – {selectedOrder.addressSnapshot.pincode}
                        </p>
                      ) : (
                        <p>Store pickup</p>
                      )}
                      {selectedOrder.customerNotes && (
                        <p className="mt-1 text-[#6B6560]">Notes: {selectedOrder.customerNotes}</p>
                      )}
                    </div>
                    <div className="space-y-1 font-mono-num">
                      <div className="flex justify-between">
                        <span>Total</span>
                        <strong>{formatInr(selectedOrder.total)}</strong>
                      </div>
                      <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                        <span>Advance Paid</span>
                        <strong>{formatInr(selectedOrder.paidAmount)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Balance Due</span>
                        <strong>{formatInr(selectedOrder.balanceDue)}</strong>
                      </div>
                    </div>
                  </div>

                  {/* Decline Order */}
                  {!['delivered', 'cancelled'].includes(selectedOrder.status) && (
                    <div className="pt-3 border-t border-[#EFEAE4] dark:border-neutral-800 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={declineReason}
                        onChange={(e) => setDeclineReason(e.target.value)}
                        placeholder="Optional decline reason (e.g. Slot full, custom topper unavailable)"
                        className="flex-1 min-h-[40px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
                      />
                      <button
                        type="button"
                        disabled={updatingOrderId === selectedOrder.id}
                        onClick={() =>
                          handleStatusChange(selectedOrder, 'cancelled', {
                            declineReason: declineReason.trim() || 'Declined by bakery',
                          })
                        }
                        className="min-h-[40px] px-4 rounded-xl border border-red-200 dark:border-red-900 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer whitespace-nowrap"
                      >
                        Decline Order
                      </button>
                    </div>
                  )}
                </section>
              ) : (
                <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-10 text-center text-sm text-[#6B6560]">
                  Select an order to inspect customisation details and update progress.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MENU & BANNERS CRUD */}
      {activeSection === 'menu' && (
        <div className="space-y-8">
          <section>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100">
                Cake Catalogue ({products.length})
              </h2>
              <button
                type="button"
                onClick={() => openProductModal('new')}
                className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                <Plus className="h-4 w-4" />
                Add Cake
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {products.map((prod) => (
                <div
                  key={prod.id}
                  className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden flex flex-col"
                >
                  <div className="aspect-[16/10] bg-[#F3EFEA] relative">
                    <CakeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                          {prod.name}
                        </h3>
                        <span className="font-mono-num text-sm font-semibold">
                          {formatInr(prod.basePrice)}
                        </span>
                      </div>
                      <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1 line-clamp-2">
                        {prod.description}
                      </p>
                      <p className="text-[11px] text-[#8B837C] mt-2">
                        {prod.isEggless ? 'Eggless' : 'Contains Egg'} · {prod.leadTimeHours}h notice · {prod.variants.length} weights
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-[#EFEAE4] dark:border-neutral-800 gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleStock(prod)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                          prod.isAvailable
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {prod.isAvailable ? 'In Stock' : 'Out of Stock'}
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openProductModal(prod)}
                          aria-label="Edit cake"
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#57524E] dark:text-neutral-300 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(prod)}
                          aria-label="Delete cake"
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Promo Banners Manager */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100 flex items-center gap-2">
              <ImageIcon className="h-4 w-4" />
              Home Offer Banners ({banners.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {banners.map((b) => (
                <div
                  key={b.id}
                  className="rounded-xl border border-[#E7E2DC] dark:border-neutral-800 p-3 flex flex-col justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">{b.title}</p>
                    <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-0.5 line-clamp-2">{b.subtitle}</p>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[#EFEAE4] dark:border-neutral-800">
                    <span className="font-mono-num text-[#6B6560]">{b.promoCode || 'No code'}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteBanner(b.id)}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddBanner} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-3 border-t border-[#EFEAE4] dark:border-neutral-800">
              <input
                type="text"
                required
                value={bannerForm.title}
                onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })}
                placeholder="Offer headline"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
              />
              <input
                type="text"
                required
                value={bannerForm.subtitle}
                onChange={(e) => setBannerForm({ ...bannerForm, subtitle: e.target.value })}
                placeholder="Short offer subtitle"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
              />
              <input
                type="text"
                value={bannerForm.promoCode}
                onChange={(e) => setBannerForm({ ...bannerForm, promoCode: e.target.value.toUpperCase() })}
                placeholder="Promo code (optional)"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs font-mono-num"
              />
              <label className="min-h-[42px] px-3 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 text-xs font-medium text-[#57524E] dark:text-neutral-300 hover:border-[var(--brand-accent)] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                {bannerForm.imageUrl.startsWith('data:') ? 'Photo Attached' : 'Upload Banner Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleBannerPhotoUpload}
                />
              </label>
              <button
                type="submit"
                className="min-h-[42px] rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                Publish Offer Banner
              </button>
            </form>
          </section>

          {/* Categories Manager */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100">
              Menu Categories ({categories.length})
            </h2>
            <div className="flex flex-wrap gap-2">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 py-2 text-xs"
                >
                  <span className="font-semibold text-[#1C1917] dark:text-neutral-100">{cat.name}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCategory(cat)}
                    aria-label={`Remove category ${cat.name}`}
                    className="text-[#8B837C] hover:text-red-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddCategory} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#EFEAE4] dark:border-neutral-800">
              <input
                type="text"
                required
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New category name (e.g. Cupcakes)"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
              />
              <input
                type="text"
                value={newCategoryDesc}
                onChange={(e) => setNewCategoryDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                Add Category
              </button>
            </form>
          </section>

          {/* Promo Coupons Manager */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100">
              Promo Coupons ({ownerPromos.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {ownerPromos.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-[#E7E2DC] dark:border-neutral-800 p-3 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num text-sm font-bold text-[#1C1917] dark:text-neutral-100">
                        {p.code}
                      </span>
                      <span className="text-[11px] font-mono-num text-[#6B6560]">
                        {p.type === 'percent' ? `${p.value}% off` : `₹${p.value} flat`}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1">{p.title}</p>
                    <p className="text-[11px] text-[#8B837C] mt-1 font-mono-num">
                      Min ₹{p.minOrder} · Cap ₹{p.maxDiscount}
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[#EFEAE4] dark:border-neutral-800">
                    <button
                      type="button"
                      onClick={() => handleTogglePromo(p)}
                      className={`font-semibold cursor-pointer ${
                        p.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {p.isActive ? 'Active' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePromo(p.id)}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddPromo} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-3 border-t border-[#EFEAE4] dark:border-neutral-800">
              <input
                type="text"
                required
                value={promoForm.code}
                onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value.toUpperCase() })}
                placeholder="CODE (e.g. WELCOME15)"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs font-mono-num uppercase"
              />
              <input
                type="text"
                required
                value={promoForm.title}
                onChange={(e) => setPromoForm({ ...promoForm, title: e.target.value })}
                placeholder="Offer label"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs lg:col-span-2"
              />
              <select
                value={promoForm.type}
                onChange={(e) => setPromoForm({ ...promoForm, type: e.target.value as 'percent' | 'flat' })}
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs"
              >
                <option value="percent">% Percent</option>
                <option value="flat">₹ Flat</option>
              </select>
              <input
                type="number"
                required
                min={1}
                value={promoForm.value}
                onChange={(e) => setPromoForm({ ...promoForm, value: Number(e.target.value) })}
                placeholder="Discount value"
                className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-xs font-mono-num"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                Add Coupon
              </button>
              <div className="sm:col-span-2 lg:col-span-6 grid grid-cols-2 gap-2.5">
                <label className="text-[11px] text-[#6B6560] dark:text-neutral-400 flex items-center gap-2">
                  <span>Min Order (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={promoForm.minOrder}
                    onChange={(e) => setPromoForm({ ...promoForm, minOrder: Number(e.target.value) })}
                    className="w-28 min-h-[36px] rounded-lg border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-2.5 text-xs font-mono-num"
                  />
                </label>
                <label className="text-[11px] text-[#6B6560] dark:text-neutral-400 flex items-center gap-2">
                  <span>Max Discount Cap (₹)</span>
                  <input
                    type="number"
                    min={1}
                    value={promoForm.maxDiscount}
                    onChange={(e) => setPromoForm({ ...promoForm, maxDiscount: Number(e.target.value) })}
                    className="w-28 min-h-[36px] rounded-lg border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-2.5 text-xs font-mono-num"
                  />
                </label>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* WHITE-LABEL BRAND & STORE SETTINGS */}
      {activeSection === 'settings' && (
        <form onSubmit={handleSaveStoreConfig} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100 flex items-center gap-2">
                <Palette className="h-4 w-4" style={{ color: 'var(--brand-accent)' }} />
                Instant Client Branding Swap
              </h2>
              <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1">
                Rebrand the entire customer &amp; owner app for a new bakery client with zero code changes.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {BRAND_THEME_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() =>
                    setConfigForm({
                      ...configForm,
                      storeName: preset.name,
                      tagline: preset.tagline,
                      accentColor: preset.accent,
                    })
                  }
                  className="p-3 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-left hover:border-[#1C1917] dark:hover:border-neutral-500 transition-colors cursor-pointer"
                >
                  <span
                    className="block h-5 w-5 rounded-full mb-2"
                    style={{ backgroundColor: preset.accent }}
                  />
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100 block truncate">
                    {preset.name}
                  </span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Bakery Name
                </label>
                <input
                  type="text"
                  required
                  value={configForm.storeName}
                  onChange={(e) => setConfigForm({ ...configForm, storeName: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Brand Accent Hex
                </label>
                <div className="flex gap-2">
                  <input
                    type="color"
                    value={configForm.accentColor}
                    onChange={(e) => setConfigForm({ ...configForm, accentColor: e.target.value })}
                    className="h-[42px] w-12 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={configForm.accentColor}
                    onChange={(e) => setConfigForm({ ...configForm, accentColor: e.target.value })}
                    className="flex-1 min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Store Tagline
                </label>
                <input
                  type="text"
                  required
                  value={configForm.tagline}
                  onChange={(e) => setConfigForm({ ...configForm, tagline: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Working Hours
                </label>
                <input
                  type="text"
                  value={configForm.openHours}
                  onChange={(e) => setConfigForm({ ...configForm, openHours: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Support Phone
                </label>
                <input
                  type="text"
                  value={configForm.supportPhone}
                  onChange={(e) => setConfigForm({ ...configForm, supportPhone: e.target.value })}
                  placeholder="+91 93611 52385"
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  WhatsApp Number (digits with country code)
                </label>
                <input
                  type="text"
                  value={configForm.supportWhatsapp}
                  onChange={(e) => setConfigForm({ ...configForm, supportWhatsapp: e.target.value })}
                  placeholder="919361152385"
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Default Delivery City
                </label>
                <input
                  type="text"
                  value={configForm.defaultCity}
                  onChange={(e) => setConfigForm({ ...configForm, defaultCity: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Default Pincode
                </label>
                <input
                  type="text"
                  value={configForm.defaultPincode}
                  onChange={(e) => setConfigForm({ ...configForm, defaultPincode: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                Delivery Time Slots (one per line)
              </label>
              <textarea
                rows={4}
                value={(configForm.deliverySlots ?? []).join('\n')}
                onChange={(e) =>
                  setConfigForm({
                    ...configForm,
                    deliverySlots: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                  })
                }
                className="w-full rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 p-3 text-xs font-mono-num"
              />
            </div>
          </section>

          <section className="lg:col-span-5 rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-neutral-100">
              Payment, Delivery &amp; Feature Flags
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  UPI Advance (%)
                </label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={configForm.advancePercent}
                  onChange={(e) => setConfigForm({ ...configForm, advancePercent: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Delivery Fee (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={configForm.deliveryFee}
                  onChange={(e) => setConfigForm({ ...configForm, deliveryFee: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Free Delivery Above (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={configForm.freeDeliveryAbove}
                  onChange={(e) => setConfigForm({ ...configForm, freeDeliveryAbove: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Min Lead Time (hrs)
                </label>
                <input
                  type="number"
                  min={1}
                  max={48}
                  value={configForm.minLeadHours}
                  onChange={(e) => setConfigForm({ ...configForm, minLeadHours: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div className="col-span-2">
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Max Orders Per Delivery Slot
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={configForm.maxOrdersPerSlot}
                  onChange={(e) => setConfigForm({ ...configForm, maxOrdersPerSlot: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#EFEAE4] dark:border-neutral-800">
              {(
                [
                  ['enablePhotoCake', 'Enable Photo-Cake Uploads'],
                  ['enableCoupons', 'Enable Promo Coupons'],
                  ['enableReviews', 'Enable Customer Ratings & Reviews'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="flex items-center justify-between min-h-[38px] text-sm cursor-pointer">
                  <span className="text-[#3F3A36] dark:text-neutral-200">{label}</span>
                  <input
                    type="checkbox"
                    checked={configForm[field]}
                    onChange={(e) => setConfigForm({ ...configForm, [field]: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-accent)]"
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              <Save className="h-4 w-4" />
              {savingConfig ? 'Publishing Live…' : 'Save & Publish Store Config'}
            </button>
          </section>
        </form>
      )}

      {/* Add / Edit Cake Modal */}
      {editingProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setEditingProduct(null)}
        >
          <form
            onSubmit={handleSaveProduct}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-semibold">
                {editingProduct === 'new' ? 'Add New Cake' : 'Edit Cake'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Cake Photo Upload & Live Preview */}
            <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-[#FAF8F6] dark:bg-neutral-950 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                  Cake Photo
                </span>
                {productForm.imageUrl.startsWith('data:') && (
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    Custom photo uploaded
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-5 aspect-[4/3] rounded-xl overflow-hidden bg-[#EFEAE4] dark:bg-neutral-800 border border-[#E7E2DC] dark:border-neutral-700">
                  <CakeImage
                    src={productForm.imageUrl}
                    alt={productForm.name || 'Cake preview'}
                    className="w-full h-full"
                  />
                </div>
                <div className="sm:col-span-7 space-y-2.5">
                  <label className="w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--brand-accent)' }}
                  >
                    <Camera className="h-4 w-4" />
                    {uploadingImage ? 'Processing photo…' : 'Upload from Gallery / Camera'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={handleProductPhotoUpload}
                    />
                  </label>

                  <div>
                    <label className="text-[11px] text-[#6B6560] dark:text-neutral-400 block mb-1">
                      Or choose a sample bakery photo
                    </label>
                    <select
                      value={
                        IMAGE_PRESETS.some((p) => p.url === productForm.imageUrl)
                          ? productForm.imageUrl
                          : ''
                      }
                      onChange={(e) => {
                        if (e.target.value) {
                          setProductForm({ ...productForm, imageUrl: e.target.value });
                        }
                      }}
                      className="w-full min-h-[38px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 text-xs"
                    >
                      <option value="">
                        {productForm.imageUrl.startsWith('data:')
                          ? 'Using your uploaded photo'
                          : 'Select sample photo…'}
                      </option>
                      {IMAGE_PRESETS.map((img) => (
                        <option key={img.url} value={img.url}>
                          {img.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {imageUploadError && (
                <p className="text-xs text-red-600 dark:text-red-400">{imageUploadError}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Cake Name</label>
                <input
                  type="text"
                  required
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Category</label>
                <select
                  value={productForm.categoryId}
                  onChange={(e) => setProductForm({ ...productForm, categoryId: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Occasion</label>
                <select
                  value={productForm.occasion}
                  onChange={(e) => setProductForm({ ...productForm, occasion: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                >
                  {['Birthday', 'Anniversary', 'Wedding', 'Festive'].map((occ) => (
                    <option key={occ} value={occ}>{occ}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Description</label>
                <textarea
                  rows={2}
                  required
                  value={productForm.description}
                  onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                  className="w-full rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 p-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Starting Base Price (₹)</label>
                <input
                  type="number"
                  required
                  min={99}
                  value={productForm.basePrice}
                  onChange={(e) => setProductForm({ ...productForm, basePrice: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">Lead Time (hrs)</label>
                <input
                  type="number"
                  min={1}
                  max={72}
                  value={productForm.leadTimeHours}
                  onChange={(e) => setProductForm({ ...productForm, leadTimeHours: Number(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2 space-y-2 rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 p-3 bg-[#FAF8F6] dark:bg-neutral-950">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                    Cake Weight Options
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProductForm((prev) => ({
                        ...prev,
                        variants: [
                          ...prev.variants,
                          { label: '2 kg', priceDelta: Math.round(prev.basePrice * 2), serves: '18–22' },
                        ],
                      }))
                    }
                    className="text-xs font-semibold cursor-pointer"
                    style={{ color: 'var(--brand-accent)' }}
                  >
                    + Add Weight
                  </button>
                </div>
                {productForm.variants.map((v, idx) => (
                  <div key={v.id ?? `v-${idx}`} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      value={v.label}
                      onChange={(e) => {
                        const next = [...productForm.variants];
                        next[idx] = { ...v, label: e.target.value };
                        setProductForm({ ...productForm, variants: next });
                      }}
                      placeholder="1 kg"
                      className="col-span-4 min-h-[38px] rounded-lg border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 text-xs"
                    />
                    <input
                      type="number"
                      required
                      min={0}
                      value={v.priceDelta}
                      onChange={(e) => {
                        const next = [...productForm.variants];
                        next[idx] = { ...v, priceDelta: Number(e.target.value) };
                        setProductForm({ ...productForm, variants: next });
                      }}
                      placeholder="+₹ delta"
                      className="col-span-4 min-h-[38px] rounded-lg border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 text-xs font-mono-num"
                    />
                    <input
                      type="text"
                      required
                      value={v.serves}
                      onChange={(e) => {
                        const next = [...productForm.variants];
                        next[idx] = { ...v, serves: e.target.value };
                        setProductForm({ ...productForm, variants: next });
                      }}
                      placeholder="8–10"
                      className="col-span-3 min-h-[38px] rounded-lg border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 text-xs"
                    />
                    {productForm.variants.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove weight"
                        onClick={() =>
                          setProductForm({
                            ...productForm,
                            variants: productForm.variants.filter((_, i) => i !== idx),
                          })
                        }
                        className="col-span-1 text-[#8B837C] hover:text-red-600 flex justify-center cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-4 pt-1 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.isEggless}
                    onChange={(e) => setProductForm({ ...productForm, isEggless: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-accent)]"
                  />
                  100% Eggless
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.isPopular}
                    onChange={(e) => setProductForm({ ...productForm, isPopular: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-accent)]"
                  />
                  Popular Rail
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.isNewArrival}
                    onChange={(e) => setProductForm({ ...productForm, isNewArrival: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-accent)]"
                  />
                  New Arrival
                </label>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProduct}
              className="w-full min-h-[46px] rounded-xl text-sm font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              {savingProduct ? 'Saving…' : editingProduct === 'new' ? 'Add to Menu' : 'Save Changes'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

import clientConfig from '../../client.config.json';

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'in_preparation'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type PaymentStatus = 'pending' | 'partial' | 'paid' | 'failed' | 'refunded';

export type UpiMethod = 'upi_gpay' | 'upi_phonepe' | 'upi_paytm' | 'upi_bhim' | 'card';

export interface StoreConfigDTO {
  id: number;
  storeName: string;
  tagline: string;
  accentColor: string;
  advancePercent: number;
  deliveryFee: number;
  freeDeliveryAbove: number;
  minLeadHours: number;
  openHours: string;
  supportPhone: string;
  supportWhatsapp: string;
  defaultCity: string;
  defaultPincode: string;
  deliverySlots: string[];
  maxOrdersPerSlot: number;
  enablePhotoCake: boolean;
  enableCoupons: boolean;
  enableReviews: boolean;
}

export interface CategoryDTO {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface ProductVariantDTO {
  id: number;
  productId: number;
  label: string;
  priceDelta: number;
  serves: string;
  isActive: boolean;
}

export interface ProductDTO {
  id: number;
  categoryId: number;
  name: string;
  description: string;
  imageUrl: string;
  basePrice: number;
  isEggless: boolean;
  occasion: string;
  tags: string[];
  allergens: string;
  leadTimeHours: number;
  ratingAvg: number; // x10 e.g. 49 = 4.9
  ratingCount: number;
  isPopular: boolean;
  isNewArrival: boolean;
  isAvailable: boolean;
  isActive: boolean;
  variants: ProductVariantDTO[];
}

export interface BannerDTO {
  id: number;
  title: string;
  subtitle: string;
  ctaLabel: string;
  promoCode: string | null;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PromoDTO {
  id: number;
  code: string;
  title: string;
  type: 'percent' | 'flat';
  value: number;
  minOrder: number;
  maxDiscount: number;
  isActive: boolean;
}

export interface AddressDTO {
  id: number;
  userId: number;
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  pincode: string;
  isDefault: boolean;
}

export interface CartCustomisation {
  message?: string;
  photoDataUrl?: string;
  candles?: boolean;
  knifeAndPlates?: boolean;
  topperText?: string;
}

export interface CartItem {
  key: string;
  productId: number;
  variantId: number | null;
  name: string;
  variantLabel: string;
  imageUrl: string;
  unitPrice: number;
  qty: number;
  isEggless: boolean;
  leadTimeHours: number;
  customisation: CartCustomisation;
}

export interface OrderHistoryDTO {
  id: number;
  orderId: number;
  status: OrderStatus;
  note: string | null;
  updatedBy: string;
  createdAt: string;
}

export interface OrderPaymentDTO {
  id: number;
  orderId: number;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amount: number;
  method: string;
  paymentMode: string;
  status: string;
  webhookVerifiedAt: string | null;
  createdAt: string;
}

export interface OrderReviewDTO {
  id: number;
  orderId: number;
  rating: number;
  comment: string | null;
  customerName: string;
  createdAt: string;
}

export interface OrderDTO {
  id: number;
  orderNo: string;
  userId: number;
  customerName: string;
  customerPhone: string;
  fulfillmentType: 'delivery' | 'pickup';
  addressSnapshot: {
    label: string;
    recipientName: string;
    phone: string;
    line1: string;
    line2?: string;
    city: string;
    pincode: string;
  } | null;
  deliveryDate: string;
  timeSlot: string;
  itemsSnapshot: Array<{
    productId: number;
    variantId: number | null;
    name: string;
    variantLabel: string;
    imageUrl: string;
    unitPrice: number;
    qty: number;
    customisation: CartCustomisation;
  }>;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  advancePercent: number;
  advanceAmount: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  customerNotes: string | null;
  promoCode: string | null;
  declineReason: string | null;
  balanceCollected: boolean;
  createdAt: string;
  updatedAt: string;
  history: OrderHistoryDTO[];
  payments: OrderPaymentDTO[];
  review?: OrderReviewDTO | null;
}

export interface UserProfileDTO {
  id: number;
  uid: string;
  name: string;
  phone: string | null;
  email: string;
  role: 'customer' | 'owner';
}

export const ORDER_TIMELINE_STEPS: Array<{
  key: OrderStatus;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { key: 'placed', label: 'Order Placed', shortLabel: 'Order Placed', description: 'Order received and awaiting owner confirmation' },
  { key: 'confirmed', label: 'Confirmed by Owner', shortLabel: 'Confirmed by Owner', description: 'Bakery confirmed your order and locked your slot' },
  { key: 'in_preparation', label: 'In Preparation', shortLabel: 'In Preparation', description: 'Your cake is being freshly baked, frosted, and packed' },
  { key: 'out_for_delivery', label: 'Out for Delivery', shortLabel: 'Out for Delivery', description: 'Bakery courier is heading to your doorstep' },
  { key: 'delivered', label: 'Delivered', shortLabel: 'Delivered', description: 'Handed over fresh and ready for celebration' },
];

export const STATUS_NEXT_MAP: Partial<Record<OrderStatus, OrderStatus>> = {
  placed: 'confirmed',
  confirmed: 'in_preparation',
  in_preparation: 'out_for_delivery',
  out_for_delivery: 'delivered',
};

export function getOrderStatusLabel(status: OrderStatus): string {
  if (status === 'cancelled') return 'Cancelled';
  return ORDER_TIMELINE_STEPS.find((s) => s.key === status)?.label ?? status.replace(/_/g, ' ');
}

export const BRAND_THEME_PRESETS = [
  { name: clientConfig.storeName, accent: clientConfig.accentColor, tagline: clientConfig.tagline },
  { name: 'Amber Patisserie', accent: '#B45309', tagline: 'Small-Batch Artisan Boulangerie' },
  { name: 'Mulberry Crumb', accent: '#831843', tagline: 'Bespoke Couture Cake Studio' },
  { name: 'Pistachio House', accent: '#1F6F54', tagline: 'Fresh Eggless Cakes & Desserts' },
];

export const DELIVERY_SLOTS = [
  '10:00 AM – 12:00 PM',
  '12:00 PM – 2:00 PM',
  '2:00 PM – 4:00 PM',
  '4:00 PM – 6:00 PM',
  '6:00 PM – 8:00 PM',
  '8:00 PM – 10:00 PM',
];

export const DEFAULT_STORE_CONFIG: StoreConfigDTO = {
  id: 1,
  storeName: clientConfig.storeName,
  tagline: clientConfig.tagline,
  accentColor: clientConfig.accentColor,
  advancePercent: clientConfig.advancePercent,
  deliveryFee: clientConfig.deliveryFee,
  freeDeliveryAbove: clientConfig.freeDeliveryAbove,
  minLeadHours: clientConfig.minLeadHours,
  openHours: clientConfig.openHours,
  supportPhone: clientConfig.supportPhone,
  supportWhatsapp: clientConfig.supportWhatsapp,
  defaultCity: clientConfig.defaultCity,
  defaultPincode: clientConfig.defaultPincode,
  deliverySlots: DELIVERY_SLOTS,
  maxOrdersPerSlot: clientConfig.maxOrdersPerSlot,
  enablePhotoCake: true,
  enableCoupons: true,
  enableReviews: true,
};

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

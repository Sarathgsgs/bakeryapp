import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import clientConfig from '../../client.config.json';
import { DELIVERY_SLOTS } from '../shared/types.ts';

export interface ItemCustomisation {
  message?: string;
  photoDataUrl?: string;
  candles?: boolean;
  knifeAndPlates?: boolean;
  topperText?: string;
}

export interface AddressSnapshot {
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  pincode: string;
}

export interface OrderItemSnapshot {
  productId: number;
  variantId: number | null;
  name: string;
  variantLabel: string;
  imageUrl: string;
  unitPrice: number;
  qty: number;
  customisation: ItemCustomisation;
}

export const storeConfig = pgTable('store_config', {
  id: serial('id').primaryKey(),
  storeName: text('store_name').notNull(),
  tagline: text('tagline').notNull(),
  accentColor: text('accent_color').notNull().default(clientConfig.accentColor),
  advancePercent: integer('advance_percent').notNull().default(clientConfig.advancePercent),
  deliveryFee: integer('delivery_fee').notNull().default(clientConfig.deliveryFee),
  freeDeliveryAbove: integer('free_delivery_above').notNull().default(clientConfig.freeDeliveryAbove),
  minLeadHours: integer('min_lead_hours').notNull().default(clientConfig.minLeadHours),
  openHours: text('open_hours').notNull().default(clientConfig.openHours),
  supportPhone: text('support_phone').notNull().default(clientConfig.supportPhone),
  supportWhatsapp: text('support_whatsapp').notNull().default(clientConfig.supportWhatsapp),
  defaultCity: text('default_city').notNull().default(clientConfig.defaultCity),
  defaultPincode: text('default_pincode').notNull().default(clientConfig.defaultPincode),
  deliverySlots: jsonb('delivery_slots').$type<string[]>().notNull().default(DELIVERY_SLOTS),
  maxOrdersPerSlot: integer('max_orders_per_slot').notNull().default(clientConfig.maxOrdersPerSlot),
  enablePhotoCake: boolean('enable_photo_cake').notNull().default(true),
  enableCoupons: boolean('enable_coupons').notNull().default(true),
  enableReviews: boolean('enable_reviews').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mediaAssets = pgTable('media_assets', {
  id: text('id').primaryKey(),
  mimeType: text('mime_type').notNull(),
  dataBase64: text('data_base64').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  name: text('name').notNull(),
  phone: text('phone').default(''),
  email: text('email').notNull(),
  role: text('role').notNull().default('customer'), // 'customer' | 'owner'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
});

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .references(() => categories.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    imageUrl: text('image_url').notNull(),
    basePrice: integer('base_price').notNull(),
    isEggless: boolean('is_eggless').notNull().default(true),
    occasion: text('occasion').notNull().default('Birthday'),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    allergens: text('allergens').notNull().default('Contains dairy, gluten'),
    leadTimeHours: integer('lead_time_hours').notNull().default(4),
    ratingAvg: integer('rating_avg').notNull().default(48), // stored x10 (48 = 4.8)
    ratingCount: integer('rating_count').notNull().default(24),
    isPopular: boolean('is_popular').notNull().default(false),
    isNewArrival: boolean('is_new_arrival').notNull().default(false),
    isAvailable: boolean('is_available').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_products_category_active').on(table.categoryId, table.isActive)],
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: serial('id').primaryKey(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(), // '0.5 kg', '1 kg', '1.5 kg', '2 kg'
    priceDelta: integer('price_delta').notNull().default(0),
    serves: text('serves').notNull().default('4–6'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [index('idx_variants_product').on(table.productId)],
);

export const addresses = pgTable(
  'addresses',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(),
    recipientName: text('recipient_name').notNull(),
    phone: text('phone').notNull(),
    line1: text('line1').notNull(),
    line2: text('line2').default(''),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_addresses_user').on(table.userId)],
);

export const promos = pgTable('promos', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  type: text('type').notNull(), // 'percent' | 'flat'
  value: integer('value').notNull(),
  minOrder: integer('min_order').notNull().default(500),
  maxDiscount: integer('max_discount').notNull().default(300),
  isActive: boolean('is_active').notNull().default(true),
});

export const banners = pgTable('banners', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  subtitle: text('subtitle').notNull(),
  ctaLabel: text('cta_label').notNull().default('Order now'),
  promoCode: text('promo_code').default(''),
  imageUrl: text('image_url').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
});

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    orderNo: text('order_no').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    fulfillmentType: text('fulfillment_type').notNull().default('delivery'), // 'delivery' | 'pickup'
    addressSnapshot: jsonb('address_snapshot').$type<AddressSnapshot | null>(),
    deliveryDate: text('delivery_date').notNull(),
    timeSlot: text('time_slot').notNull(),
    itemsSnapshot: jsonb('items_snapshot').$type<OrderItemSnapshot[]>().notNull(),
    subtotal: integer('subtotal').notNull(),
    discount: integer('discount').notNull().default(0),
    deliveryFee: integer('delivery_fee').notNull().default(0),
    total: integer('total').notNull(),
    advancePercent: integer('advance_percent').notNull().default(50),
    advanceAmount: integer('advance_amount').notNull(),
    paidAmount: integer('paid_amount').notNull().default(0),
    balanceDue: integer('balance_due').notNull(),
    paymentStatus: text('payment_status').notNull().default('pending'), // 'pending' | 'partial' | 'paid' | 'failed' | 'refunded'
    status: text('status').notNull().default('placed'),
    customerNotes: text('customer_notes').default(''),
    promoCode: text('promo_code').default(''),
    declineReason: text('decline_reason').default(''),
    balanceCollected: boolean('balance_collected').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_orders_user_created').on(table.userId, table.createdAt),
    index('idx_orders_slot').on(table.deliveryDate, table.timeSlot),
    index('idx_orders_status_created').on(table.status, table.createdAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').notNull(),
    variantId: integer('variant_id'),
    nameSnapshot: text('name_snapshot').notNull(),
    variantLabel: text('variant_label').notNull(),
    unitPrice: integer('unit_price').notNull(),
    qty: integer('qty').notNull(),
    customisation: jsonb('customisation').$type<ItemCustomisation>().notNull().default({}),
  },
  (table) => [index('idx_order_items_order').on(table.orderId)],
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull(),
    note: text('note').default(''),
    updatedBy: text('updated_by').notNull().default('system'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_order_history_order').on(table.orderId)],
);

export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    razorpayOrderId: text('razorpay_order_id').notNull(),
    razorpayPaymentId: text('razorpay_payment_id').default(''),
    amount: integer('amount').notNull(),
    method: text('method').notNull().default('upi_gpay'),
    paymentMode: text('payment_mode').notNull().default('advance'), // 'advance' | 'full'
    status: text('status').notNull().default('created'), // 'created' | 'verified' | 'failed' | 'refunded'
    webhookVerifiedAt: timestamp('webhook_verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_payments_order').on(table.orderId),
    index('idx_payments_rp_order').on(table.razorpayOrderId),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id'),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    customerName: text('customer_name').notNull(),
    rating: integer('rating').notNull(),
    comment: text('comment').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_reviews_order').on(table.orderId)],
);

export const categoriesRelations = relations(categories, ({ many }) => ({
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  variants: many(productVariants),
}));

export const productVariantsRelations = relations(productVariants, ({ one }) => ({
  product: one(products, {
    fields: [productVariants.productId],
    references: [products.id],
  }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(users, {
    fields: [orders.userId],
    references: [users.id],
  }),
  items: many(orderItems),
  history: many(orderStatusHistory),
  payments: many(payments),
  reviews: many(reviews),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
}));

export const orderStatusHistoryRelations = relations(orderStatusHistory, ({ one }) => ({
  order: one(orders, {
    fields: [orderStatusHistory.orderId],
    references: [orders.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  order: one(orders, {
    fields: [payments.orderId],
    references: [orders.id],
  }),
}));

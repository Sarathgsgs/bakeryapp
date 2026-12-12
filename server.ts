import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import clientConfig from './client.config.json';
import { db, pool } from './src/db/index.ts';
import {
  addresses,
  banners,
  categories,
  mediaAssets,
  orderItems,
  orders,
  orderStatusHistory,
  payments,
  products,
  productVariants,
  promos,
  reviews,
  storeConfig,
  users,
} from './src/db/schema.ts';
import { ensureSeeded } from './src/db/seed.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  DEFAULT_CAKE_IMAGE,
  parseValidatedImageDataUrl,
  persistImageAsset,
} from './src/lib/media.ts';
import {
  createRazorpayOrder,
  getRazorpayCredentials,
  isRazorpayLiveConfigured,
  signHmacSha256,
  verifyHmacSignature,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './src/lib/razorpay.ts';
import {
  authenticateBySessionCookie,
  authenticateWithFirebaseToken,
  requireAuth,
  requireOwner,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { clearSessionCookie, setSessionCookie } from './src/lib/session.ts';
import { createRateLimiter } from './src/middleware/rateLimit.ts';
import { securityHeaders } from './src/middleware/security.ts';
import { validateDeliverySchedule } from './src/shared/orderValidation.ts';
import { calculateOrderTotals, calculatePromoDiscount } from './src/shared/pricing.ts';
import type { OrderStatus } from './src/shared/types.ts';

dotenv.config({ path: ['.env.local', '.env'] });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env['PORT'] || 3000);
const IS_PROD =
  process.env['NODE_ENV'] === 'production' || process.argv.includes('--prod');

// Ephemeral fallback secret for built-in Test UPI Checkout when Razorpay keys are absent
const RUNTIME_TEST_PAYMENT_SECRET = crypto.randomBytes(32).toString('hex');

const VALID_STATUSES: OrderStatus[] = [
  'placed',
  'confirmed',
  'in_preparation',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

interface BootstrapPayload {
  storeConfig: typeof storeConfig.$inferSelect;
  categories: Array<typeof categories.$inferSelect>;
  products: Array<typeof products.$inferSelect & { variants: Array<typeof productVariants.$inferSelect> }>;
  banners: Array<typeof banners.$inferSelect>;
  promos: Array<typeof promos.$inferSelect>;
}

let cachedBootstrap: { payload: BootstrapPayload; etag: string; cachedAt: number } | null = null;
const BOOTSTRAP_CACHE_TTL_MS = 15_000;

function invalidateBootstrapCache() {
  cachedBootstrap = null;
}

async function getBootstrapData(): Promise<{ payload: BootstrapPayload; etag: string }> {
  const now = Date.now();
  if (cachedBootstrap && now - cachedBootstrap.cachedAt < BOOTSTRAP_CACHE_TTL_MS) {
    return { payload: cachedBootstrap.payload, etag: cachedBootstrap.etag };
  }

  await ensureSeeded();
  const [configRows, catRows, prodRows, variantRows, bannerRows, promoRows] = await Promise.all([
    db.select().from(storeConfig).limit(1),
    db
      .select()
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.sortOrder), asc(categories.id)),
    db
      .select()
      .from(products)
      .where(eq(products.isActive, true))
      .orderBy(desc(products.isPopular), asc(products.id)),
    db
      .select()
      .from(productVariants)
      .where(eq(productVariants.isActive, true))
      .orderBy(asc(productVariants.priceDelta), asc(productVariants.id)),
    db
      .select()
      .from(banners)
      .where(eq(banners.isActive, true))
      .orderBy(asc(banners.sortOrder), asc(banners.id)),
    db.select().from(promos).where(eq(promos.isActive, true)).orderBy(asc(promos.id)),
  ]);

  const variantsByProduct = new Map<number, typeof variantRows>();
  for (const v of variantRows) {
    const arr = variantsByProduct.get(v.productId) ?? [];
    arr.push(v);
    variantsByProduct.set(v.productId, arr);
  }

  const enrichedProducts = prodRows.map((p) => ({
    ...p,
    variants: variantsByProduct.get(p.id) ?? [],
  }));

  const payload: BootstrapPayload = {
    storeConfig: configRows[0],
    categories: catRows,
    products: enrichedProducts,
    banners: bannerRows,
    promos: promoRows,
  };

  const etag = `W/"${crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex')}"`;
  cachedBootstrap = { payload, etag, cachedAt: now };
  return { payload, etag };
}

async function hydrateOrders(orderRows: Array<typeof orders.$inferSelect>) {
  if (orderRows.length === 0) return [];
  const orderIds = orderRows.map((o) => o.id);

  const [historyRows, paymentRows, reviewRows] = await Promise.all([
    db
      .select()
      .from(orderStatusHistory)
      .where(inArray(orderStatusHistory.orderId, orderIds))
      .orderBy(asc(orderStatusHistory.createdAt)),
    db
      .select()
      .from(payments)
      .where(inArray(payments.orderId, orderIds))
      .orderBy(desc(payments.createdAt)),
    db.select().from(reviews).where(inArray(reviews.orderId, orderIds)),
  ]);

  const historyMap = new Map<number, typeof historyRows>();
  for (const h of historyRows) {
    const arr = historyMap.get(h.orderId) ?? [];
    arr.push(h);
    historyMap.set(h.orderId, arr);
  }

  const paymentMap = new Map<number, typeof paymentRows>();
  for (const p of paymentRows) {
    const arr = paymentMap.get(p.orderId) ?? [];
    arr.push(p);
    paymentMap.set(p.orderId, arr);
  }

  const reviewMap = new Map<number, (typeof reviewRows)[number]>();
  for (const r of reviewRows) {
    reviewMap.set(r.orderId, r);
  }

  return orderRows.map((o) => ({
    ...o,
    history: historyMap.get(o.id) ?? [],
    payments: paymentMap.get(o.id) ?? [],
    review: reviewMap.get(o.id) ?? null,
  }));
}

async function getHydratedOrderById(orderId: number) {
  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (rows.length === 0) return null;
  const hydrated = await hydrateOrders(rows);
  return hydrated[0] ?? null;
}

function buildPaymentSessionResponse(params: {
  razorpayOrderId: string;
  amount: number;
  fullTotal: number;
  advancePercent: number;
}) {
  const live = isRazorpayLiveConfigured();
  const { keyId } = getRazorpayCredentials();
  return {
    razorpayOrderId: params.razorpayOrderId,
    razorpayKeyId: live ? keyId : undefined,
    amount: params.amount,
    fullTotal: params.fullTotal,
    advancePercent: params.advancePercent,
    currency: 'INR',
    mode: live ? 'live_config' : 'test_upi_intent',
  };
}

const createOrderSchema = z.object({
  fulfillmentType: z.enum(['delivery', 'pickup']).default('delivery'),
  addressId: z.number().int().positive().nullable().optional(),
  address: z
    .object({
      label: z.string().min(1).max(40),
      recipientName: z.string().min(1).max(80),
      phone: z.string().min(6).max(20),
      line1: z.string().min(2).max(160),
      line2: z.string().max(160).optional(),
      city: z.string().min(2).max(60),
      pincode: z.string().min(4).max(12),
    })
    .nullable()
    .optional(),
  customerName: z.string().min(1).max(80),
  customerPhone: z.string().min(6).max(20),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlot: z.string().min(3).max(40),
  promoCode: z.string().max(32).optional(),
  customerNotes: z.string().max(300).optional(),
  paymentMode: z.enum(['advance', 'full']).default('advance'),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        variantId: z.number().int().positive().nullable(),
        qty: z.number().int().min(1).max(20),
        customisation: z
          .object({
            message: z.string().max(80).optional(),
            photoDataUrl: z.string().optional(),
            candles: z.boolean().optional(),
            knifeAndPlates: z.boolean().optional(),
            topperText: z.string().max(40).optional(),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(20),
});

const verifyPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  razorpayOrderId: z.string().min(3).max(100),
  razorpayPaymentId: z.string().max(100).optional(),
  razorpaySignature: z.string().max(200).optional(),
  method: z.enum(['upi_gpay', 'upi_phonepe', 'upi_paytm', 'upi_bhim', 'card', 'razorpay']).default('razorpay'),
  paymentMode: z.enum(['advance', 'full']).default('advance'),
  simulateFail: z.boolean().optional(),
});

const addressSchema = z.object({
  label: z.string().min(1).max(40),
  recipientName: z.string().min(1).max(80),
  phone: z.string().min(6).max(20),
  line1: z.string().min(2).max(160),
  line2: z.string().max(160).optional(),
  city: z.string().min(2).max(60),
  pincode: z.string().min(4).max(12),
  isDefault: z.boolean().optional(),
});

const productUpsertSchema = z.object({
  categoryId: z.number().int().positive(),
  name: z.string().min(2).max(100),
  description: z.string().min(5).max(500),
  imageUrl: z.string().min(1).max(2_500_000),
  basePrice: z.number().int().min(99).max(50000),
  isEggless: z.boolean().default(true),
  occasion: z.string().min(2).max(40).default('Birthday'),
  tags: z.array(z.string().max(30)).max(6).default([]),
  allergens: z.string().max(160).default('Contains dairy, gluten'),
  leadTimeHours: z.number().int().min(1).max(72).default(4),
  isPopular: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  variants: z
    .array(
      z.object({
        id: z.number().int().positive().optional(),
        label: z.string().min(1).max(24),
        priceDelta: z.number().int().min(0).max(50000),
        serves: z.string().min(1).max(24),
      }),
    )
    .min(1)
    .max(8),
});

const storeConfigSchema = z.object({
  storeName: z.string().min(2).max(60),
  tagline: z.string().min(2).max(100),
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  advancePercent: z.number().int().min(10).max(100),
  deliveryFee: z.number().int().min(0).max(500),
  freeDeliveryAbove: z.number().int().min(0).max(20000),
  minLeadHours: z.number().int().min(1).max(48),
  openHours: z.string().min(3).max(60),
  supportPhone: z.string().min(5).max(30),
  supportWhatsapp: z.string().min(5).max(30),
  defaultCity: z.string().min(2).max(60),
  defaultPincode: z.string().min(4).max(12),
  deliverySlots: z.array(z.string().min(3).max(40)).min(1).max(12),
  maxOrdersPerSlot: z.number().int().min(1).max(500),
  enablePhotoCake: z.boolean(),
  enableCoupons: z.boolean(),
  enableReviews: z.boolean(),
});

const bannerSchema = z.object({
  title: z.string().min(3).max(100),
  subtitle: z.string().min(3).max(220),
  ctaLabel: z.string().min(2).max(40).default('Order now'),
  promoCode: z.string().max(30).optional(),
  imageUrl: z.string().min(1).max(2_500_000),
  isActive: z.boolean().default(true),
});

const categorySchema = z.object({
  name: z.string().min(2).max(50),
  description: z.string().max(160).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

const promoSchema = z.object({
  code: z.string().min(2).max(24),
  title: z.string().min(3).max(120),
  type: z.enum(['percent', 'flat']),
  value: z.number().int().min(1).max(10000),
  minOrder: z.number().int().min(0).max(50000),
  maxDiscount: z.number().int().min(1).max(10000),
  isActive: z.boolean().default(true),
});

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });

  app.set('trust proxy', 1);
  app.use(securityHeaders(IS_PROD));

  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 180,
    keyPrefix: 'api',
  });
  const orderLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 25,
    keyPrefix: 'orders',
    message: 'Too many order or payment attempts. Please wait a minute and retry.',
  });
  const promoLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'promos',
    message: 'Too many coupon checks. Please wait a minute.',
  });

  // Raw-body Razorpay Webhook must be registered BEFORE express.json() so HMAC verifies exact bytes
  app.post(
    '/api/payments/webhook/razorpay',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res) => {
      const signature = String(req.headers['x-razorpay-signature'] || '');
      const rawBuffer = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));

      const isValid = isRazorpayLiveConfigured()
        ? verifyRazorpayWebhookSignature(rawBuffer, signature)
        : verifyHmacSignature(rawBuffer, signature, RUNTIME_TEST_PAYMENT_SECRET);

      if (!signature || !isValid) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }

      try {
        const parsedBody = JSON.parse(rawBuffer.toString('utf8')) as {
          event?: string;
          payload?: {
            payment?: { entity?: { id?: string; order_id?: string; method?: string } };
          };
        };

        const eventName = parsedBody.event ?? 'payment.captured';
        const entity = parsedBody.payload?.payment?.entity;
        const razorpayOrderId = entity?.order_id;
        const razorpayPaymentId = entity?.id;

        if (!razorpayOrderId) {
          res.json({ received: true });
          return;
        }

        const [paymentRow] = await db
          .select()
          .from(payments)
          .where(eq(payments.razorpayOrderId, razorpayOrderId))
          .limit(1);

        if (!paymentRow) {
          res.json({ received: true });
          return;
        }

        if (eventName === 'payment.failed') {
          if (paymentRow.status !== 'verified' && paymentRow.status !== 'failed') {
            await db.transaction(async (tx) => {
              await tx
                .update(payments)
                .set({
                  status: 'failed',
                  razorpayPaymentId: razorpayPaymentId || paymentRow.razorpayPaymentId,
                })
                .where(eq(payments.id, paymentRow.id));
              await tx
                .update(orders)
                .set({ paymentStatus: 'failed', updatedAt: new Date() })
                .where(and(eq(orders.id, paymentRow.orderId), ne(orders.paymentStatus, 'paid')));
            });
          }
          res.json({ received: true });
          return;
        }

        if (eventName === 'refund.processed') {
          await db.transaction(async (tx) => {
            await tx
              .update(payments)
              .set({ status: 'refunded' })
              .where(eq(payments.id, paymentRow.id));
            await tx
              .update(orders)
              .set({ paymentStatus: 'refunded', updatedAt: new Date() })
              .where(eq(orders.id, paymentRow.orderId));
          });
          const hydrated = await getHydratedOrderById(paymentRow.orderId);
          if (hydrated) {
            io.to('owners').emit('order.status.changed', hydrated);
            io.to(`user:${hydrated.userId}`).emit('order.status.changed', hydrated);
            io.to(`order:${hydrated.id}`).emit('order.status.changed', hydrated);
          }
          res.json({ received: true });
          return;
        }

        if (paymentRow.status === 'verified') {
          res.json({ received: true, idempotent: true });
          return;
        }

        const [orderRow] = await db
          .select()
          .from(orders)
          .where(eq(orders.id, paymentRow.orderId))
          .limit(1);

        if (orderRow) {
          const balanceDue = Math.max(0, orderRow.total - paymentRow.amount);
          const nextPaymentStatus = balanceDue === 0 ? 'paid' : 'partial';

          await db.transaction(async (tx) => {
            await tx
              .update(payments)
              .set({
                razorpayPaymentId: razorpayPaymentId || paymentRow.razorpayPaymentId,
                status: 'verified',
                webhookVerifiedAt: new Date(),
              })
              .where(eq(payments.id, paymentRow.id));

            await tx
              .update(orders)
              .set({
                paidAmount: paymentRow.amount,
                balanceDue,
                paymentStatus: nextPaymentStatus,
                updatedAt: new Date(),
              })
              .where(eq(orders.id, orderRow.id));

            await tx.insert(orderStatusHistory).values({
              orderId: orderRow.id,
              status: orderRow.status,
              note: `₹${paymentRow.amount.toLocaleString('en-IN')} confirmed via Razorpay webhook`,
              updatedBy: 'Payment Webhook',
            });
          });

          const hydrated = await getHydratedOrderById(orderRow.id);
          if (hydrated) {
            io.to('owners').emit('order.new', hydrated);
            io.to(`user:${orderRow.userId}`).emit('order.status.changed', hydrated);
            io.to(`order:${orderRow.id}`).emit('order.status.changed', hydrated);
          }
        }

        res.json({ received: true });
      } catch (error) {
        console.error('Webhook handling failed:', error);
        res.status(500).json({ error: 'Webhook processing error.' });
      }
    },
  );

  app.use(express.json({ limit: '4mb' }));

  // Apply general rate limit to /api except static media & health
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/media/')) {
      next();
      return;
    }
    generalApiLimiter(req, res, next);
  });

  // Socket.IO authenticated room joins for live tracking (via cookie or Firebase token)
  io.on('connection', async (socket) => {
    const joinUserRooms = (dbUser: { id: number; role: string }) => {
      socket.data.userId = dbUser.id;
      socket.data.role = dbUser.role;
      socket.join(`user:${dbUser.id}`);
      if (dbUser.role === 'owner') {
        socket.join('owners');
      }
      socket.emit('authenticated', { userId: dbUser.id, role: dbUser.role });
    };

    try {
      const cookieUser = await authenticateBySessionCookie(socket.request.headers.cookie);
      if (cookieUser) {
        joinUserRooms(cookieUser);
      }
    } catch (err) {
      console.error('Socket cookie auth failed:', err);
    }

    socket.on('authenticate', async (payload: { token?: string }) => {
      if (!payload?.token) return;
      try {
        const { dbUser } = await authenticateWithFirebaseToken(payload.token);
        if (socket.data.userId === dbUser.id && socket.data.role === dbUser.role) {
          return;
        }
        joinUserRooms(dbUser);
      } catch (err) {
        console.error('Socket auth failed:', err);
      }
    });

    socket.on('watch-order', async (payload: { orderId?: number }) => {
      const orderId = Number(payload?.orderId);
      if (!Number.isInteger(orderId) || !socket.data.userId) return;
      try {
        const orderRow = await db
          .select({ id: orders.id, userId: orders.userId })
          .from(orders)
          .where(eq(orders.id, orderId))
          .limit(1);
        if (orderRow.length === 0) return;
        if (socket.data.role === 'owner' || orderRow[0].userId === socket.data.userId) {
          socket.join(`order:${orderId}`);
        }
      } catch (err) {
        console.error('watch-order failed:', err);
      }
    });
  });

  // Health check for hosting platforms (verifies PostgreSQL connectivity)
  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({
        ok: true,
        database: 'connected',
        paymentMode: isRazorpayLiveConfigured() ? 'live_config' : 'test_upi_intent',
        environment: IS_PROD ? 'production' : 'development',
      });
    } catch (error) {
      console.error('GET /api/health failed:', error);
      res.status(503).json({
        ok: false,
        database: 'disconnected',
        error: 'Database connection unavailable.',
      });
    }
  });

  // Dynamic PWA manifest reflecting live white-label store configuration without blocking on cold DB
  app.get('/manifest.webmanifest', (_req, res) => {
    if (!cachedBootstrap) {
      void getBootstrapData().catch(() => { });
    }
    const cfg = cachedBootstrap?.payload.storeConfig;
    const storeName = cfg?.storeName || clientConfig.storeName;
    const shortName = storeName.replace(/\s+/g, '').slice(0, 14) || clientConfig.shortName;
    const themeColor = cfg?.accentColor || clientConfig.accentColor;

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      id: '/',
      name: `${storeName} — Cake Delivery`,
      short_name: shortName,
      description: cfg?.tagline || clientConfig.description,
      theme_color: themeColor,
      background_color: '#FAF8F6',
      display: 'standalone',
      orientation: 'portrait',
      start_url: '/',
      scope: '/',
      icons: [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  // Cacheable binary image delivery for uploaded product/banner/photo-cake images
  app.get('/api/media/:id', async (req, res) => {
    const id = String(req.params['id'] || '');
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid media ID.' });
      return;
    }

    const etag = `"media-${id}"`;
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    try {
      const [asset] = await db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, id))
        .limit(1);

      if (!asset) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }

      const buf = Buffer.from(asset.dataBase64, 'base64');
      res.setHeader('Content-Type', asset.mimeType);
      res.setHeader('Content-Length', String(buf.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('ETag', etag);
      res.send(buf);
    } catch (error) {
      console.error('GET /api/media/:id failed:', error);
      res.status(500).json({ error: 'Unable to load image.' });
    }
  });

  // Public Storefront Bootstrap (cached with ETag)
  app.get('/api/bootstrap', async (req, res) => {
    try {
      const { payload, etag } = await getBootstrapData();
      res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=30');
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      res.json(payload);
    } catch (error) {
      console.error('GET /api/bootstrap failed:', error);
      res.status(500).json({ error: 'Unable to load bakery menu right now.' });
    }
  });

  // Persistent first-party session management (survives reloads & installed PWA launches)
  app.post('/api/auth/session', async (req, res) => {
    const authHeader = req.headers.authorization;
    const bodyToken =
      typeof (req.body as { idToken?: unknown })?.idToken === 'string'
        ? (req.body as { idToken: string }).idToken.trim()
        : '';
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : bodyToken;

    if (!token) {
      res.status(400).json({ error: 'Authentication token is required.' });
      return;
    }

    try {
      const { dbUser } = await authenticateWithFirebaseToken(token);
      setSessionCookie(req, res, {
        userId: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ user: dbUser });
    } catch (error) {
      console.error('POST /api/auth/session failed:', error);
      res.status(401).json({ error: 'Session verification failed. Please sign in again.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // Current Authenticated User Profile
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ user: req.dbUser });
    } catch (error) {
      console.error('GET /api/me failed:', error);
      res.status(500).json({ error: 'Unable to load profile.' });
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(1).max(80).optional(),
        phone: z.string().max(20).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile details.' });
      return;
    }
    try {
      const updated = await db
        .update(users)
        .set({
          ...(parsed.data.name ? { name: parsed.data.name.trim() } : {}),
          ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone.trim() } : {}),
        })
        .where(eq(users.id, req.dbUser!.id))
        .returning();
      res.json({ user: updated[0] });
    } catch (error) {
      console.error('PATCH /api/me failed:', error);
      res.status(500).json({ error: 'Unable to update profile.' });
    }
  });

  // Addresses CRUD
  app.get('/api/addresses', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(addresses)
        .where(eq(addresses.userId, req.dbUser!.id))
        .orderBy(desc(addresses.isDefault), desc(addresses.createdAt));
      res.json({ addresses: rows });
    } catch (error) {
      console.error('GET /api/addresses failed:', error);
      res.status(500).json({ error: 'Unable to load saved addresses.' });
    }
  });

  app.post('/api/addresses', requireAuth, async (req: AuthRequest, res) => {
    const parsed = addressSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all required address fields.' });
      return;
    }
    try {
      const inserted = await db.transaction(async (tx) => {
        if (parsed.data.isDefault) {
          await tx
            .update(addresses)
            .set({ isDefault: false })
            .where(eq(addresses.userId, req.dbUser!.id));
        }
        const [created] = await tx
          .insert(addresses)
          .values({
            userId: req.dbUser!.id,
            label: parsed.data.label.trim(),
            recipientName: parsed.data.recipientName.trim(),
            phone: parsed.data.phone.trim(),
            line1: parsed.data.line1.trim(),
            line2: parsed.data.line2?.trim() ?? '',
            city: parsed.data.city.trim(),
            pincode: parsed.data.pincode.trim(),
            isDefault: Boolean(parsed.data.isDefault),
          })
          .returning();
        return created;
      });
      res.status(201).json({ address: inserted });
    } catch (error) {
      console.error('POST /api/addresses failed:', error);
      res.status(500).json({ error: 'Unable to save address.' });
    }
  });

  app.delete('/api/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid address ID.' });
      return;
    }
    try {
      await db
        .delete(addresses)
        .where(and(eq(addresses.id, id), eq(addresses.userId, req.dbUser!.id)));
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/addresses/:id failed:', error);
      res.status(500).json({ error: 'Unable to delete address.' });
    }
  });

  // Promo validation preview
  app.post('/api/promos/validate', promoLimiter, async (req, res) => {
    const parsed = z
      .object({
        code: z.string().min(1).max(32),
        subtotal: z.number().min(0),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid promo code.' });
      return;
    }
    try {
      await ensureSeeded();
      const normalized = parsed.data.code.trim().toUpperCase();
      const found = await db
        .select()
        .from(promos)
        .where(and(eq(promos.code, normalized), eq(promos.isActive, true)))
        .limit(1);
      if (found.length === 0) {
        res.status(404).json({ error: 'Coupon code is not valid or has expired.' });
        return;
      }
      const promo = found[0];
      if (parsed.data.subtotal < promo.minOrder) {
        res.status(400).json({
          error: `Add ₹${promo.minOrder - parsed.data.subtotal} more to apply ${promo.code}.`,
        });
        return;
      }
      const discount = calculatePromoDiscount(parsed.data.subtotal, promo);
      res.json({ promo, discount });
    } catch (error) {
      console.error('POST /api/promos/validate failed:', error);
      res.status(500).json({ error: 'Unable to validate coupon right now.' });
    }
  });

  // Create Order (Server-side pricing, lead-time & slot validation + Razorpay/Test session)
  app.post('/api/orders', orderLimiter, requireAuth, async (req: AuthRequest, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check your order details and try again.' });
      return;
    }

    try {
      const data = parsed.data;
      const [configRow] = await db.select().from(storeConfig).limit(1);
      if (!configRow) {
        res.status(500).json({ error: 'Store configuration unavailable.' });
        return;
      }

      if (data.fulfillmentType === 'delivery' && !data.address && !data.addressId) {
        res.status(400).json({ error: 'Please provide a delivery address.' });
        return;
      }

      let addressSnap = data.address ?? null;
      if (data.fulfillmentType === 'delivery' && data.addressId && !addressSnap) {
        const addrRows = await db
          .select()
          .from(addresses)
          .where(and(eq(addresses.id, data.addressId), eq(addresses.userId, req.dbUser!.id)))
          .limit(1);
        if (addrRows.length > 0) {
          const a = addrRows[0];
          addressSnap = {
            label: a.label,
            recipientName: a.recipientName,
            phone: a.phone,
            line1: a.line1,
            line2: a.line2 ?? '',
            city: a.city,
            pincode: a.pincode,
          };
        }
      }

      const productIds = Array.from(new Set(data.items.map((i) => i.productId)));
      const dbProducts = await db
        .select()
        .from(products)
        .where(and(inArray(products.id, productIds), eq(products.isActive, true)));
      const dbVariants = await db
        .select()
        .from(productVariants)
        .where(inArray(productVariants.productId, productIds));

      const prodMap = new Map(dbProducts.map((p) => [p.id, p]));
      const variantMap = new Map(dbVariants.map((v) => [v.id, v]));

      let subtotal = 0;
      let maxRequiredLeadHours = configRow.minLeadHours;
      const itemsSnapshot: Array<{
        productId: number;
        variantId: number | null;
        name: string;
        variantLabel: string;
        imageUrl: string;
        unitPrice: number;
        qty: number;
        customisation: {
          message?: string;
          photoDataUrl?: string;
          candles?: boolean;
          knifeAndPlates?: boolean;
          topperText?: string;
        };
      }> = [];

      for (const item of data.items) {
        const product = prodMap.get(item.productId);
        if (!product || !product.isAvailable) {
          res.status(400).json({
            error: `${product?.name ?? 'Selected cake'} is currently unavailable.`,
          });
          return;
        }
        const variant = item.variantId ? variantMap.get(item.variantId) : undefined;
        if (variant && variant.productId !== product.id) {
          res.status(400).json({ error: 'Selected cake weight does not match product.' });
          return;
        }

        maxRequiredLeadHours = Math.max(maxRequiredLeadHours, product.leadTimeHours);

        const rawPhotoInput = configRow.enablePhotoCake
          ? item.customisation?.photoDataUrl?.trim()
          : undefined;
        let hasPhotoAddon = false;
        if (rawPhotoInput) {
          if (
            rawPhotoInput.startsWith('/api/media/') ||
            rawPhotoInput.startsWith('/src/assets/images/') ||
            rawPhotoInput.startsWith('https://')
          ) {
            hasPhotoAddon = true;
          } else {
            hasPhotoAddon = Boolean(parseValidatedImageDataUrl(rawPhotoInput, 1_200_000));
          }
        }
        const photoAddon = hasPhotoAddon ? 150 : 0;
        const candleAddon = item.customisation?.candles ? 40 : 0;
        const unitPrice = product.basePrice + (variant?.priceDelta ?? 0) + photoAddon + candleAddon;
        subtotal += unitPrice * item.qty;

        itemsSnapshot.push({
          productId: product.id,
          variantId: variant?.id ?? null,
          name: product.name,
          variantLabel: variant?.label ?? '0.5 kg',
          imageUrl: product.imageUrl,
          unitPrice,
          qty: item.qty,
          customisation: {
            message: item.customisation?.message?.trim() || undefined,
            photoDataUrl: hasPhotoAddon ? rawPhotoInput : undefined,
            candles: Boolean(item.customisation?.candles),
            knifeAndPlates: item.customisation?.knifeAndPlates !== false,
            topperText: item.customisation?.topperText?.trim() || undefined,
          },
        });
      }

      // Server-side date & lead-time validation
      const scheduleCheck = validateDeliverySchedule({
        deliveryDate: data.deliveryDate,
        timeSlot: data.timeSlot,
        requiredLeadHours: maxRequiredLeadHours,
      });
      if (!scheduleCheck.valid) {
        res.status(400).json({ error: scheduleCheck.error });
        return;
      }

      // Server-side promo verification
      let discount = 0;
      let appliedPromoCode = '';
      if (configRow.enableCoupons && data.promoCode?.trim()) {
        const code = data.promoCode.trim().toUpperCase();
        const foundPromo = await db
          .select()
          .from(promos)
          .where(and(eq(promos.code, code), eq(promos.isActive, true)))
          .limit(1);
        if (foundPromo.length > 0 && subtotal >= foundPromo[0].minOrder) {
          discount = calculatePromoDiscount(subtotal, foundPromo[0]);
          appliedPromoCode = foundPromo[0].code;
        }
      }

      const totals = calculateOrderTotals({
        subtotal,
        discount,
        fulfillmentType: data.fulfillmentType,
        deliveryFee: configRow.deliveryFee,
        freeDeliveryAbove: configRow.freeDeliveryAbove,
        advancePercent: configRow.advancePercent,
        paymentMode: data.paymentMode,
      });

      const prefix = clientConfig.orderPrefix || 'LB';
      const orderNo = `${prefix}-${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

      // Check slot capacity before creating Razorpay order
      const slotCountRes = await db
        .select({ value: count() })
        .from(orders)
        .where(
          and(
            eq(orders.deliveryDate, data.deliveryDate),
            eq(orders.timeSlot, data.timeSlot),
            ne(orders.status, 'cancelled'),
          ),
        );
      if (Number(slotCountRes[0]?.value ?? 0) >= configRow.maxOrdersPerSlot) {
        res.status(409).json({
          error: 'Selected time slot is full. Please choose another delivery slot.',
        });
        return;
      }

      const liveRazorpay = isRazorpayLiveConfigured();
      let razorpayOrderId = `order_${crypto.randomBytes(6).toString('hex')}`;
      if (liveRazorpay) {
        const rpOrder = await createRazorpayOrder({
          amountInr: totals.advanceAmount,
          receipt: orderNo,
          notes: {
            orderNo,
            storeName: configRow.storeName,
            paymentMode: data.paymentMode,
          },
        });
        razorpayOrderId = rpOrder.id;
      }

      const { createdOrder, createdPayment } = await db.transaction(async (tx) => {
        for (const itemSnap of itemsSnapshot) {
          if (itemSnap.customisation.photoDataUrl) {
            itemSnap.customisation.photoDataUrl = await persistImageAsset(
              itemSnap.customisation.photoDataUrl,
              { maxBytes: 1_200_000, executor: tx },
            );
          }
        }

        const [insertedOrder] = await tx
          .insert(orders)
          .values({
            orderNo,
            userId: req.dbUser!.id,
            customerName: data.customerName.trim(),
            customerPhone: data.customerPhone.trim(),
            fulfillmentType: data.fulfillmentType,
            addressSnapshot: addressSnap,
            deliveryDate: data.deliveryDate,
            timeSlot: data.timeSlot,
            itemsSnapshot,
            subtotal,
            discount,
            deliveryFee: totals.deliveryFee,
            total: totals.total,
            advancePercent: totals.advancePercent,
            advanceAmount: totals.advanceAmount,
            paidAmount: 0,
            balanceDue: totals.total,
            paymentStatus: 'pending',
            status: 'placed',
            customerNotes: data.customerNotes?.trim() ?? '',
            promoCode: appliedPromoCode,
            balanceCollected: false,
          })
          .returning();

        await tx.insert(orderItems).values(
          itemsSnapshot.map((item) => ({
            orderId: insertedOrder.id,
            productId: item.productId,
            variantId: item.variantId,
            nameSnapshot: item.name,
            variantLabel: item.variantLabel,
            unitPrice: item.unitPrice,
            qty: item.qty,
            customisation: item.customisation,
          })),
        );

        await tx.insert(orderStatusHistory).values({
          orderId: insertedOrder.id,
          status: 'placed',
          note: `Order placed (${data.fulfillmentType === 'pickup' ? 'Store pickup' : 'Home delivery'}) — awaiting UPI payment`,
          updatedBy: data.customerName.trim(),
        });

        const [insertedPayment] = await tx
          .insert(payments)
          .values({
            orderId: insertedOrder.id,
            razorpayOrderId,
            amount: totals.advanceAmount,
            method: liveRazorpay ? 'razorpay' : 'upi_gpay',
            paymentMode: data.paymentMode,
            status: 'created',
          })
          .returning();

        if (!req.dbUser!.phone && data.customerPhone.trim()) {
          await tx
            .update(users)
            .set({ phone: data.customerPhone.trim() })
            .where(eq(users.id, req.dbUser!.id));
        }

        return { createdOrder: insertedOrder, createdPayment: insertedPayment };
      });

      const hydrated = await getHydratedOrderById(createdOrder.id);

      res.status(201).json({
        order: hydrated,
        paymentSession: buildPaymentSessionResponse({
          razorpayOrderId: createdPayment.razorpayOrderId,
          amount: totals.advanceAmount,
          fullTotal: totals.total,
          advancePercent: totals.advancePercent,
        }),
      });
    } catch (error) {
      console.error('POST /api/orders failed:', error);
      const message = error instanceof Error ? error.message : 'Unable to create order.';
      res.status(500).json({ error: message });
    }
  });

  // Retry or complete pending payment for an existing order
  app.post('/api/orders/:id/retry-payment', orderLimiter, requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const parsed = z
      .object({
        paymentMode: z.enum(['advance', 'full']).optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment mode.' });
      return;
    }

    try {
      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, id), eq(orders.userId, req.dbUser!.id)))
        .limit(1);

      if (!orderRow) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (orderRow.status === 'cancelled') {
        res.status(400).json({ error: 'Cancelled orders cannot be paid.' });
        return;
      }
      if (!['pending', 'failed'].includes(orderRow.paymentStatus)) {
        res.status(400).json({ error: 'Payment has already been completed for this order.' });
        return;
      }

      const [configRow] = await db.select().from(storeConfig).limit(1);
      const mode = parsed.data.paymentMode ?? (orderRow.advancePercent === 100 ? 'full' : 'advance');
      const advancePercent = mode === 'full' ? 100 : configRow?.advancePercent ?? orderRow.advancePercent;
      const amount = mode === 'full' ? orderRow.total : Math.ceil((orderRow.total * advancePercent) / 100);

      const liveRazorpay = isRazorpayLiveConfigured();
      let razorpayOrderId = `order_${crypto.randomBytes(6).toString('hex')}`;
      if (liveRazorpay) {
        const rpOrder = await createRazorpayOrder({
          amountInr: amount,
          receipt: `${orderRow.orderNo}-R`,
          notes: {
            orderNo: orderRow.orderNo,
            retry: 'true',
          },
        });
        razorpayOrderId = rpOrder.id;
      }

      await db.transaction(async (tx) => {
        await tx
          .update(orders)
          .set({
            advancePercent,
            advanceAmount: amount,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, orderRow.id));

        await tx.insert(payments).values({
          orderId: orderRow.id,
          razorpayOrderId,
          amount,
          method: liveRazorpay ? 'razorpay' : 'upi_gpay',
          paymentMode: mode,
          status: 'created',
        });
      });

      const hydrated = await getHydratedOrderById(orderRow.id);
      res.json({
        order: hydrated,
        paymentSession: buildPaymentSessionResponse({
          razorpayOrderId,
          amount,
          fullTotal: orderRow.total,
          advancePercent,
        }),
      });
    } catch (error) {
      console.error('POST /api/orders/:id/retry-payment failed:', error);
      const message = error instanceof Error ? error.message : 'Unable to start payment retry.';
      res.status(500).json({ error: message });
    }
  });

  // Verify UPI Advance Payment (strict signature required when live Razorpay keys are configured)
  app.post('/api/payments/verify', orderLimiter, requireAuth, async (req: AuthRequest, res) => {
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment verification payload.' });
      return;
    }

    try {
      const { orderId, razorpayOrderId, method, paymentMode, simulateFail } = parsed.data;
      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.userId, req.dbUser!.id)))
        .limit(1);

      if (!orderRow) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const [paymentRow] = await db
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, orderId), eq(payments.razorpayOrderId, razorpayOrderId)))
        .limit(1);

      if (!paymentRow) {
        res.status(404).json({ error: 'Payment session not found.' });
        return;
      }

      if (paymentRow.status === 'verified') {
        const existingHydrated = await getHydratedOrderById(orderId);
        res.json({ verified: true, idempotent: true, order: existingHydrated });
        return;
      }

      const liveRazorpay = isRazorpayLiveConfigured();

      if (liveRazorpay) {
        if (simulateFail) {
          res.status(400).json({ error: 'Simulated payment failure is disabled in live mode.' });
          return;
        }
        const rpPaymentId = parsed.data.razorpayPaymentId?.trim() ?? '';
        const rpSignature = parsed.data.razorpaySignature?.trim() ?? '';
        if (!rpPaymentId || !rpSignature) {
          res.status(400).json({ error: 'Missing Razorpay payment ID or signature.' });
          return;
        }
        const validSig = verifyRazorpayPaymentSignature({
          razorpayOrderId,
          razorpayPaymentId: rpPaymentId,
          razorpaySignature: rpSignature,
        });
        if (!validSig) {
          res.status(400).json({ error: 'Payment signature verification failed.' });
          return;
        }
      } else {
        if (simulateFail) {
          await db.transaction(async (tx) => {
            await tx
              .update(payments)
              .set({ status: 'failed', method })
              .where(eq(payments.id, paymentRow.id));
            await tx
              .update(orders)
              .set({ paymentStatus: 'failed', updatedAt: new Date() })
              .where(eq(orders.id, orderId));
          });
          const failedOrder = await getHydratedOrderById(orderId);
          res.status(402).json({
            error: 'UPI payment was declined or timed out. You can retry safely.',
            order: failedOrder,
          });
          return;
        }
      }

      const payAmount =
        paymentMode === 'full' ? orderRow.total : Math.min(paymentRow.amount, orderRow.total);
      const finalPaymentId =
        parsed.data.razorpayPaymentId?.trim() || `pay_${crypto.randomBytes(6).toString('hex')}`;

      if (!liveRazorpay) {
        const signedPayload = `${razorpayOrderId}|${finalPaymentId}`;
        const signature =
          parsed.data.razorpaySignature || signHmacSha256(signedPayload, RUNTIME_TEST_PAYMENT_SECRET);
        if (!verifyHmacSignature(signedPayload, signature, RUNTIME_TEST_PAYMENT_SECRET)) {
          res.status(400).json({ error: 'Test payment signature verification failed.' });
          return;
        }
      }

      const balanceDue = Math.max(0, orderRow.total - payAmount);
      const nextPaymentStatus = balanceDue === 0 ? 'paid' : 'partial';

      await db.transaction(async (tx) => {
        await tx
          .update(payments)
          .set({
            razorpayPaymentId: finalPaymentId,
            amount: payAmount,
            method,
            paymentMode,
            status: 'verified',
            webhookVerifiedAt: new Date(),
          })
          .where(eq(payments.id, paymentRow.id));

        await tx
          .update(orders)
          .set({
            paidAmount: payAmount,
            balanceDue,
            paymentStatus: nextPaymentStatus,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, orderId));

        await tx.insert(orderStatusHistory).values({
          orderId,
          status: orderRow.status,
          note: `₹${payAmount.toLocaleString('en-IN')} verified via ${method.replace('upi_', '').toUpperCase()} (${nextPaymentStatus === 'paid' ? 'Paid in full' : `Balance ₹${balanceDue.toLocaleString('en-IN')} on delivery`}) — awaiting owner confirmation`,
          updatedBy: liveRazorpay ? 'Razorpay' : 'Test Payment Gateway',
        });
      });

      const hydrated = await getHydratedOrderById(orderId);
      if (hydrated) {
        io.to('owners').emit('order.new', hydrated);
        io.to(`user:${orderRow.userId}`).emit('order.status.changed', hydrated);
        io.to(`order:${orderId}`).emit('order.status.changed', hydrated);
      }

      res.json({ verified: true, order: hydrated });
    } catch (error) {
      console.error('POST /api/payments/verify failed:', error);
      res.status(500).json({ error: 'Unable to verify payment right now.' });
    }
  });

  // Orders List with optional pagination, status filter, and search
  app.get('/api/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      const roleParam = req.query['role'];
      const isOwnerQuery = roleParam === 'owner' && req.dbUser!.role === 'owner';
      const page = Math.max(1, Number(req.query['page']) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query['limit']) || (isOwnerQuery ? 50 : 30)));
      const offset = (page - 1) * limit;
      const statusParam = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
      const searchParam = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';

      const conditions = [];
      if (!isOwnerQuery) {
        conditions.push(eq(orders.userId, req.dbUser!.id));
      }
      if (statusParam && VALID_STATUSES.includes(statusParam as OrderStatus)) {
        conditions.push(eq(orders.status, statusParam));
      }
      if (searchParam) {
        const pattern = `%${searchParam}%`;
        conditions.push(
          or(
            ilike(orders.orderNo, pattern),
            ilike(orders.customerName, pattern),
            ilike(orders.customerPhone, pattern),
          )!,
        );
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [rows, totalRows] = await Promise.all([
        whereClause
          ? db
            .select()
            .from(orders)
            .where(whereClause)
            .orderBy(desc(orders.createdAt))
            .limit(limit)
            .offset(offset)
          : db.select().from(orders).orderBy(desc(orders.createdAt)).limit(limit).offset(offset),
        whereClause
          ? db.select({ value: count() }).from(orders).where(whereClause)
          : db.select({ value: count() }).from(orders),
      ]);

      const total = Number(totalRows[0]?.value ?? 0);
      const hydrated = await hydrateOrders(rows);

      res.json({
        orders: hydrated,
        pagination: {
          page,
          limit,
          total,
          hasMore: offset + rows.length < total,
        },
      });
    } catch (error) {
      console.error('GET /api/orders failed:', error);
      res.status(500).json({ error: 'Unable to load orders.' });
    }
  });

  app.get('/api/orders/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    try {
      const order = await getHydratedOrderById(id);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (order.userId !== req.dbUser!.id && req.dbUser!.role !== 'owner') {
        res.status(403).json({ error: 'Not authorized to view this order.' });
        return;
      }
      res.json({ order });
    } catch (error) {
      console.error('GET /api/orders/:id failed:', error);
      res.status(500).json({ error: 'Unable to load order.' });
    }
  });

  // Customer cancel pre-baking order
  app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    try {
      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, id), eq(orders.userId, req.dbUser!.id)))
        .limit(1);
      if (!orderRow) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (!['placed', 'confirmed'].includes(orderRow.status)) {
        res.status(400).json({ error: 'Baking has already started — this order can no longer be cancelled.' });
        return;
      }

      const nextPaymentStatus = orderRow.paidAmount > 0 ? 'refunded' : orderRow.paymentStatus;
      await db.transaction(async (tx) => {
        await tx
          .update(orders)
          .set({
            status: 'cancelled',
            paymentStatus: nextPaymentStatus,
            declineReason: 'Cancelled by customer before baking started',
            updatedAt: new Date(),
          })
          .where(eq(orders.id, id));

        await tx.insert(orderStatusHistory).values({
          orderId: id,
          status: 'cancelled',
          note:
            orderRow.paidAmount > 0
              ? 'Cancelled by customer — advance refund initiated'
              : 'Cancelled by customer',
          updatedBy: req.dbUser!.name,
        });
      });

      const hydrated = await getHydratedOrderById(id);
      if (hydrated) {
        io.to('owners').emit('order.status.changed', hydrated);
        io.to(`user:${orderRow.userId}`).emit('order.status.changed', hydrated);
        io.to(`order:${id}`).emit('order.status.changed', hydrated);
      }
      res.json({ order: hydrated });
    } catch (error) {
      console.error('POST /api/orders/:id/cancel failed:', error);
      res.status(500).json({ error: 'Unable to cancel order.' });
    }
  });

  // Customer Review on Delivered Order
  app.post('/api/reviews', requireAuth, async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        orderId: z.number().int().positive(),
        rating: z.number().int().min(1).max(5),
        comment: z.string().max(400).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a rating between 1 and 5.' });
      return;
    }
    try {
      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, parsed.data.orderId), eq(orders.userId, req.dbUser!.id)))
        .limit(1);
      if (!orderRow) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (orderRow.status !== 'delivered') {
        res.status(400).json({ error: 'You can review an order once it is delivered.' });
        return;
      }
      const existing = await db
        .select()
        .from(reviews)
        .where(eq(reviews.orderId, orderRow.id))
        .limit(1);
      if (existing.length > 0) {
        res.status(400).json({ error: 'Review already submitted for this order.' });
        return;
      }

      const firstProdId = orderRow.itemsSnapshot[0]?.productId ?? null;
      const created = await db.transaction(async (tx) => {
        const [insertedReview] = await tx
          .insert(reviews)
          .values({
            orderId: orderRow.id,
            productId: firstProdId,
            userId: req.dbUser!.id,
            customerName: req.dbUser!.name,
            rating: parsed.data.rating,
            comment: parsed.data.comment?.trim() ?? '',
          })
          .returning();

        if (firstProdId) {
          const [prod] = await tx
            .select()
            .from(products)
            .where(eq(products.id, firstProdId))
            .limit(1);
          if (prod) {
            const newCount = prod.ratingCount + 1;
            const newAvg = Math.round(
              (prod.ratingAvg * prod.ratingCount + parsed.data.rating * 10) / newCount,
            );
            await tx
              .update(products)
              .set({ ratingAvg: newAvg, ratingCount: newCount })
              .where(eq(products.id, prod.id));
          }
        }
        return insertedReview;
      });

      invalidateBootstrapCache();
      res.status(201).json({ review: created });
    } catch (error) {
      console.error('POST /api/reviews failed:', error);
      res.status(500).json({ error: 'Unable to submit review.' });
    }
  });

  // ===================== OWNER ROUTES (RBAC PROTECTED) =====================

  // SQL-aggregated dashboard stats (avoids loading full order table into Node memory)
  app.get('/api/owner/dashboard', requireAuth, requireOwner, async (_req, res) => {
    try {
      await ensureSeeded();
      const todayStr = new Date().toISOString().slice(0, 10);

      const [orderStatsRows, stockStatsRows] = await Promise.all([
        db
          .select({
            newOrders: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} IN ('placed', 'confirmed'))`,
            inProgress: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} NOT IN ('delivered', 'cancelled'))`,
            deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'delivered')`,
            todayCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.deliveryDate} = ${todayStr} OR DATE(${orders.createdAt}) = ${todayStr})`,
            revenueTotal: sql<number>`COALESCE(SUM(${orders.total}) FILTER (WHERE ${orders.status} <> 'cancelled'), 0)`,
            advanceCollected: sql<number>`COALESCE(SUM(${orders.paidAmount}) FILTER (WHERE ${orders.status} <> 'cancelled'), 0)`,
          })
          .from(orders),
        db
          .select({
            outOfStockCount: sql<number>`COUNT(*) FILTER (WHERE ${products.isAvailable} = false)`,
          })
          .from(products)
          .where(eq(products.isActive, true)),
      ]);

      const o = orderStatsRows[0];
      const p = stockStatsRows[0];
      res.json({
        stats: {
          newOrders: Number(o?.newOrders ?? 0),
          inProgress: Number(o?.inProgress ?? 0),
          deliveredCount: Number(o?.deliveredCount ?? 0),
          todayCount: Number(o?.todayCount ?? 0),
          revenueTotal: Number(o?.revenueTotal ?? 0),
          advanceCollected: Number(o?.advanceCollected ?? 0),
          outOfStockCount: Number(p?.outOfStockCount ?? 0),
        },
      });
    } catch (error) {
      console.error('GET /api/owner/dashboard failed:', error);
      res.status(500).json({ error: 'Unable to load dashboard stats.' });
    }
  });

  app.patch('/api/owner/orders/:id/status', requireAuth, requireOwner, async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const parsed = z
      .object({
        status: z.enum(VALID_STATUSES as [OrderStatus, ...OrderStatus[]]),
        note: z.string().max(240).optional(),
        declineReason: z.string().max(240).optional(),
        markBalanceCollected: z.boolean().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order status update.' });
      return;
    }

    try {
      const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const { status, note, declineReason, markBalanceCollected } = parsed.data;
      const balanceCollected = Boolean(markBalanceCollected || existing.balanceCollected);
      const nextPaidAmount = balanceCollected ? existing.total : existing.paidAmount;
      const nextBalanceDue = balanceCollected ? 0 : existing.balanceDue;
      const nextPaymentStatus =
        status === 'cancelled' && existing.paidAmount > 0
          ? 'refunded'
          : balanceCollected
            ? 'paid'
            : existing.paymentStatus;

      await db.transaction(async (tx) => {
        await tx
          .update(orders)
          .set({
            status,
            declineReason: declineReason ?? existing.declineReason,
            balanceCollected,
            paidAmount: nextPaidAmount,
            balanceDue: nextBalanceDue,
            paymentStatus: nextPaymentStatus,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, id));

        await tx.insert(orderStatusHistory).values({
          orderId: id,
          status,
          note:
            note?.trim() ||
            declineReason?.trim() ||
            (balanceCollected && status === 'delivered'
              ? 'Delivered and remaining balance collected'
              : `Updated to ${status.replace(/_/g, ' ')}`),
          updatedBy: req.dbUser!.name || 'Bakery Owner',
        });
      });

      const hydrated = await getHydratedOrderById(id);
      if (hydrated) {
        io.to('owners').emit('order.status.changed', hydrated);
        io.to(`user:${existing.userId}`).emit('order.status.changed', hydrated);
        io.to(`order:${id}`).emit('order.status.changed', hydrated);
      }

      res.json({ order: hydrated });
    } catch (error) {
      console.error('PATCH /api/owner/orders/:id/status failed:', error);
      res.status(500).json({ error: 'Unable to update order status.' });
    }
  });

  // Owner Menu CRUD
  app.post('/api/owner/products', requireAuth, requireOwner, async (req, res) => {
    const parsed = productUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please fill in all cake details and at least one weight option.' });
      return;
    }
    try {
      const data = parsed.data;
      const storedImageUrl =
        (await persistImageAsset(data.imageUrl, {
          fallback: DEFAULT_CAKE_IMAGE,
          maxBytes: 1_800_000,
        })) ?? DEFAULT_CAKE_IMAGE;

      const fullProduct = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(products)
          .values({
            categoryId: data.categoryId,
            name: data.name.trim(),
            description: data.description.trim(),
            imageUrl: storedImageUrl,
            basePrice: data.basePrice,
            isEggless: data.isEggless,
            occasion: data.occasion,
            tags: data.tags,
            allergens: data.allergens,
            leadTimeHours: data.leadTimeHours,
            isPopular: data.isPopular,
            isNewArrival: data.isNewArrival,
            isAvailable: data.isAvailable,
            isActive: true,
          })
          .returning();

        const createdVariants = await tx
          .insert(productVariants)
          .values(
            data.variants.map((v) => ({
              productId: created.id,
              label: v.label.trim(),
              priceDelta: v.priceDelta,
              serves: v.serves.trim(),
              isActive: true,
            })),
          )
          .returning();

        return { ...created, variants: createdVariants };
      });

      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'created', productId: fullProduct.id });
      res.status(201).json({ product: fullProduct });
    } catch (error) {
      console.error('POST /api/owner/products failed:', error);
      const message = error instanceof Error ? error.message : 'Unable to add cake to menu.';
      res.status(500).json({ error: message });
    }
  });

  app.put('/api/owner/products/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const parsed = productUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check product fields.' });
      return;
    }
    try {
      const data = parsed.data;
      const storedImageUrl =
        (await persistImageAsset(data.imageUrl, {
          fallback: DEFAULT_CAKE_IMAGE,
          maxBytes: 1_800_000,
        })) ?? DEFAULT_CAKE_IMAGE;

      const updatedResult = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(products)
          .set({
            categoryId: data.categoryId,
            name: data.name.trim(),
            description: data.description.trim(),
            imageUrl: storedImageUrl,
            basePrice: data.basePrice,
            isEggless: data.isEggless,
            occasion: data.occasion,
            tags: data.tags,
            allergens: data.allergens,
            leadTimeHours: data.leadTimeHours,
            isPopular: data.isPopular,
            isNewArrival: data.isNewArrival,
            isAvailable: data.isAvailable,
          })
          .where(eq(products.id, id))
          .returning();

        if (!updated) return null;

        // Preserve existing variant IDs in place; soft-disable removed ones so customer carts stay valid
        const existingVariants = await tx
          .select()
          .from(productVariants)
          .where(eq(productVariants.productId, id));
        const existingById = new Map(existingVariants.map((v) => [v.id, v]));
        const retainedIds = new Set<number>();

        for (const v of data.variants) {
          if (v.id && existingById.has(v.id)) {
            retainedIds.add(v.id);
            await tx
              .update(productVariants)
              .set({
                label: v.label.trim(),
                priceDelta: v.priceDelta,
                serves: v.serves.trim(),
                isActive: true,
              })
              .where(eq(productVariants.id, v.id));
          } else {
            const [inserted] = await tx
              .insert(productVariants)
              .values({
                productId: id,
                label: v.label.trim(),
                priceDelta: v.priceDelta,
                serves: v.serves.trim(),
                isActive: true,
              })
              .returning();
            retainedIds.add(inserted.id);
          }
        }

        const toDisable = existingVariants
          .filter((v) => v.isActive && !retainedIds.has(v.id))
          .map((v) => v.id);
        if (toDisable.length > 0) {
          await tx
            .update(productVariants)
            .set({ isActive: false })
            .where(inArray(productVariants.id, toDisable));
        }

        const activeVariants = await tx
          .select()
          .from(productVariants)
          .where(and(eq(productVariants.productId, id), eq(productVariants.isActive, true)))
          .orderBy(asc(productVariants.priceDelta), asc(productVariants.id));

        return { ...updated, variants: activeVariants };
      });

      if (!updatedResult) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'updated', productId: id });
      res.json({ product: updatedResult });
    } catch (error) {
      console.error('PUT /api/owner/products/:id failed:', error);
      const message = error instanceof Error ? error.message : 'Unable to update cake.';
      res.status(500).json({ error: message });
    }
  });

  app.patch('/api/owner/products/:id/availability', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    const parsed = z.object({ isAvailable: z.boolean() }).safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid availability request.' });
      return;
    }
    try {
      const [updated] = await db
        .update(products)
        .set({ isAvailable: parsed.data.isAvailable })
        .where(eq(products.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'availability', productId: id });
      res.json({ product: updated });
    } catch (error) {
      console.error('PATCH availability failed:', error);
      res.status(500).json({ error: 'Unable to update stock status.' });
    }
  });

  app.delete('/api/owner/products/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    try {
      await db.update(products).set({ isActive: false }).where(eq(products.id, id));
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'deleted', productId: id });
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/owner/products/:id failed:', error);
      res.status(500).json({ error: 'Unable to remove cake.' });
    }
  });

  // Owner Categories CRUD
  app.post('/api/owner/categories', requireAuth, requireOwner, async (req, res) => {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid category name.' });
      return;
    }
    try {
      const baseSlug = slugify(parsed.data.name) || 'category';
      const existingSlug = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, baseSlug))
        .limit(1);
      const slug = existingSlug.length > 0 ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

      const [created] = await db
        .insert(categories)
        .values({
          name: parsed.data.name.trim(),
          slug,
          description: parsed.data.description?.trim() ?? '',
          sortOrder: parsed.data.sortOrder ?? 10,
          isActive: true,
        })
        .returning();

      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'category_created' });
      res.status(201).json({ category: created });
    } catch (error) {
      console.error('POST /api/owner/categories failed:', error);
      res.status(500).json({ error: 'Unable to create category.' });
    }
  });

  app.delete('/api/owner/categories/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid category ID.' });
      return;
    }
    try {
      const linked = await db
        .select({ value: count() })
        .from(products)
        .where(and(eq(products.categoryId, id), eq(products.isActive, true)));
      if (Number(linked[0]?.value ?? 0) > 0) {
        res.status(400).json({
          error: 'Move or remove cakes in this category before deleting it.',
        });
        return;
      }
      await db.update(categories).set({ isActive: false }).where(eq(categories.id, id));
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'category_deleted' });
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/owner/categories/:id failed:', error);
      res.status(500).json({ error: 'Unable to remove category.' });
    }
  });

  // Owner Promo Coupons CRUD
  app.get('/api/owner/promos', requireAuth, requireOwner, async (_req, res) => {
    try {
      await ensureSeeded();
      const rows = await db.select().from(promos).orderBy(asc(promos.id));
      res.json({ promos: rows });
    } catch (error) {
      console.error('GET /api/owner/promos failed:', error);
      res.status(500).json({ error: 'Unable to load promos.' });
    }
  });

  app.post('/api/owner/promos', requireAuth, requireOwner, async (req, res) => {
    const parsed = promoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check coupon fields.' });
      return;
    }
    try {
      const code = parsed.data.code.trim().toUpperCase();
      const [created] = await db
        .insert(promos)
        .values({
          code,
          title: parsed.data.title.trim(),
          type: parsed.data.type,
          value: parsed.data.value,
          minOrder: parsed.data.minOrder,
          maxDiscount: parsed.data.maxDiscount,
          isActive: parsed.data.isActive,
        })
        .returning();
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'promo_created' });
      res.status(201).json({ promo: created });
    } catch (error) {
      console.error('POST /api/owner/promos failed:', error);
      res.status(400).json({ error: 'Coupon code already exists or could not be saved.' });
    }
  });

  app.patch('/api/owner/promos/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid coupon update.' });
      return;
    }
    try {
      const [updated] = await db
        .update(promos)
        .set({ isActive: parsed.data.isActive })
        .where(eq(promos.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Coupon not found.' });
        return;
      }
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'promo_updated' });
      res.json({ promo: updated });
    } catch (error) {
      console.error('PATCH /api/owner/promos/:id failed:', error);
      res.status(500).json({ error: 'Unable to update coupon.' });
    }
  });

  app.delete('/api/owner/promos/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid coupon ID.' });
      return;
    }
    try {
      await db.delete(promos).where(eq(promos.id, id));
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'promo_deleted' });
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/owner/promos/:id failed:', error);
      res.status(500).json({ error: 'Unable to delete coupon.' });
    }
  });

  // Owner Banners Management
  app.post('/api/owner/banners', requireAuth, requireOwner, async (req, res) => {
    const parsed = bannerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid banner details.' });
      return;
    }
    try {
      const storedBannerUrl =
        (await persistImageAsset(parsed.data.imageUrl, {
          fallback: DEFAULT_CAKE_IMAGE,
          maxBytes: 1_800_000,
        })) ?? DEFAULT_CAKE_IMAGE;

      const [created] = await db
        .insert(banners)
        .values({
          title: parsed.data.title.trim(),
          subtitle: parsed.data.subtitle.trim(),
          ctaLabel: parsed.data.ctaLabel.trim(),
          promoCode: parsed.data.promoCode?.trim().toUpperCase() ?? '',
          imageUrl: storedBannerUrl,
          isActive: parsed.data.isActive,
          sortOrder: 10,
        })
        .returning();
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'banner_created' });
      res.status(201).json({ banner: created });
    } catch (error) {
      console.error('POST /api/owner/banners failed:', error);
      res.status(500).json({ error: 'Unable to save offer banner.' });
    }
  });

  app.delete('/api/owner/banners/:id', requireAuth, requireOwner, async (req, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid banner ID.' });
      return;
    }
    try {
      await db.delete(banners).where(eq(banners.id, id));
      invalidateBootstrapCache();
      io.emit('menu.updated', { type: 'banner_deleted' });
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/owner/banners/:id failed:', error);
      res.status(500).json({ error: 'Unable to delete banner.' });
    }
  });

  // Owner White-Label Store & Brand Config Update
  app.put('/api/owner/store-config', requireAuth, requireOwner, async (req, res) => {
    const parsed = storeConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check your store configuration values.' });
      return;
    }
    try {
      await ensureSeeded();
      const [existing] = await db.select().from(storeConfig).limit(1);
      const [updated] = await db
        .update(storeConfig)
        .set({
          ...parsed.data,
          deliverySlots: parsed.data.deliverySlots.map((s) => s.trim()).filter(Boolean),
          updatedAt: new Date(),
        })
        .where(eq(storeConfig.id, existing.id))
        .returning();
      invalidateBootstrapCache();
      io.emit('store.updated', updated);
      res.json({ storeConfig: updated });
    } catch (error) {
      console.error('PUT /api/owner/store-config failed:', error);
      res.status(500).json({ error: 'Unable to update store settings.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite dev server or production static bundle
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('index.html')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=60');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const paymentMode = isRazorpayLiveConfigured()
      ? 'live_config (Razorpay Checkout)'
      : 'test_upi_intent (built-in test checkout)';
    console.log(
      `${clientConfig.storeName} server running on http://0.0.0.0:${PORT} [${IS_PROD ? 'production' : 'development'} | payment: ${paymentMode}]`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

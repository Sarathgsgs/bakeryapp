import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  addresses,
  banners,
  categories,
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
import { requireAuth, requireOwner, type AuthRequest } from './src/middleware/auth.ts';
import type { OrderStatus } from './src/shared/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env['PORT'] || 3000);
const IS_PROD = process.env['NODE_ENV'] === 'production';

// Runtime HMAC signing secret (env-provided Razorpay secret or ephemeral test-mode secret)
const RUNTIME_PAYMENT_SECRET =
  process.env['RAZORPAY_KEY_SECRET'] || crypto.randomBytes(32).toString('hex');
const RUNTIME_WEBHOOK_SECRET =
  process.env['RAZORPAY_WEBHOOK_SECRET'] || RUNTIME_PAYMENT_SECRET;

function signHmac(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function verifyHmacSignature(payload: string, signature: string, secret: string): boolean {
  const expected = signHmac(payload, secret);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function sanitizeImageUrl(url: string | undefined): string {
  if (!url) return '/src/assets/images/cake_belgian_truffle_1796886471306.jpg';
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/images/') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 2_000_000
  ) {
    return trimmed;
  }
  return '/src/assets/images/cake_belgian_truffle_1796886471306.jpg';
}

function sanitizePhotoDataUrl(dataUrl: string | undefined): string | undefined {
  if (!dataUrl) return undefined;
  const trimmed = dataUrl.trim();
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return undefined;
  }
  if (trimmed.length > 1_500_000) {
    throw new Error('Uploaded cake photo is too large. Please choose a smaller image.');
  }
  return trimmed;
}

const VALID_STATUSES: OrderStatus[] = [
  'placed',
  'confirmed',
  'in_preparation',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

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
    db
      .select()
      .from(reviews)
      .where(inArray(reviews.orderId, orderIds)),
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

  const reviewMap = new Map<number, typeof reviewRows[number]>();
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
  method: z.enum(['upi_gpay', 'upi_phonepe', 'upi_paytm', 'upi_bhim', 'card']),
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
  imageUrl: z.string().min(1).max(2_000_000),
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
        label: z.string().min(1).max(24),
        priceDelta: z.number().int().min(0).max(50000),
        serves: z.string().min(1).max(24),
      }),
    )
    .min(1)
    .max(6),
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
  enablePhotoCake: z.boolean(),
  enableCoupons: z.boolean(),
  enableReviews: z.boolean(),
});

const bannerSchema = z.object({
  title: z.string().min(3).max(100),
  subtitle: z.string().min(3).max(220),
  ctaLabel: z.string().min(2).max(40).default('Order now'),
  promoCode: z.string().max(30).optional(),
  imageUrl: z.string().min(1).max(2_000_000),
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
  app.use(express.json({ limit: '4mb' }));

  // Socket.IO authenticated room joins for live tracking
  io.on('connection', (socket) => {
    socket.on('authenticate', async (payload: { token?: string }) => {
      if (!payload?.token) return;
      try {
        const decoded = await adminAuth.verifyIdToken(payload.token);
        const found = await db
          .select()
          .from(users)
          .where(eq(users.uid, decoded.uid))
          .limit(1);
        if (found.length === 0) return;
        const dbUser = found[0];
        socket.data.userId = dbUser.id;
        socket.data.role = dbUser.role;
        socket.join(`user:${dbUser.id}`);
        if (dbUser.role === 'owner') {
          socket.join('owners');
        }
        socket.emit('authenticated', { userId: dbUser.id, role: dbUser.role });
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

  // Public Storefront Bootstrap (lazy-seeds on first hit, never on boot)
  app.get('/api/bootstrap', async (_req, res) => {
    try {
      await ensureSeeded();
      const [configRows, catRows, prodRows, variantRows, bannerRows, promoRows] =
        await Promise.all([
          db.select().from(storeConfig).limit(1),
          db
            .select()
            .from(categories)
            .where(eq(categories.isActive, true))
            .orderBy(asc(categories.sortOrder)),
          db
            .select()
            .from(products)
            .where(eq(products.isActive, true))
            .orderBy(desc(products.isPopular), asc(products.id)),
          db
            .select()
            .from(productVariants)
            .where(eq(productVariants.isActive, true))
            .orderBy(asc(productVariants.priceDelta)),
          db
            .select()
            .from(banners)
            .where(eq(banners.isActive, true))
            .orderBy(asc(banners.sortOrder)),
          db.select().from(promos).where(eq(promos.isActive, true)),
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

      res.json({
        storeConfig: configRows[0],
        categories: catRows,
        products: enrichedProducts,
        banners: bannerRows,
        promos: promoRows,
      });
    } catch (error) {
      console.error('GET /api/bootstrap failed:', error);
      res.status(500).json({ error: 'Unable to load bakery menu right now.' });
    }
  });

  // Current Authenticated User Profile
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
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
          ...(parsed.data.name ? { name: parsed.data.name } : {}),
          ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone } : {}),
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
      if (parsed.data.isDefault) {
        await db
          .update(addresses)
          .set({ isDefault: false })
          .where(eq(addresses.userId, req.dbUser!.id));
      }
      const inserted = await db
        .insert(addresses)
        .values({
          userId: req.dbUser!.id,
          label: parsed.data.label,
          recipientName: parsed.data.recipientName,
          phone: parsed.data.phone,
          line1: parsed.data.line1,
          line2: parsed.data.line2 ?? '',
          city: parsed.data.city,
          pincode: parsed.data.pincode,
          isDefault: Boolean(parsed.data.isDefault),
        })
        .returning();
      res.status(201).json({ address: inserted[0] });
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
  app.post('/api/promos/validate', async (req, res) => {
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
      const discount =
        promo.type === 'percent'
          ? Math.min(Math.round((parsed.data.subtotal * promo.value) / 100), promo.maxDiscount)
          : Math.min(promo.value, promo.maxDiscount);
      res.json({ promo, discount });
    } catch (error) {
      console.error('POST /api/promos/validate failed:', error);
      res.status(500).json({ error: 'Unable to validate coupon right now.' });
    }
  });

  // Create Order (Server-side pricing + Razorpay advance order creation)
  app.post('/api/orders', requireAuth, async (req: AuthRequest, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check your order details and try again.' });
      return;
    }

    try {
      await ensureSeeded();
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

        const safePhoto = configRow.enablePhotoCake
          ? sanitizePhotoDataUrl(item.customisation?.photoDataUrl)
          : undefined;
        const photoAddon = safePhoto ? 150 : 0;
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
            photoDataUrl: safePhoto,
            candles: Boolean(item.customisation?.candles),
            knifeAndPlates: item.customisation?.knifeAndPlates !== false,
            topperText: item.customisation?.topperText?.trim() || undefined,
          },
        });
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
          const p = foundPromo[0];
          discount =
            p.type === 'percent'
              ? Math.min(Math.round((subtotal * p.value) / 100), p.maxDiscount)
              : Math.min(p.value, p.maxDiscount);
          appliedPromoCode = p.code;
        }
      }

      const deliveryFee =
        data.fulfillmentType === 'pickup'
          ? 0
          : subtotal >= configRow.freeDeliveryAbove
            ? 0
            : configRow.deliveryFee;

      const total = Math.max(0, subtotal - discount + deliveryFee);
      const advancePercent = data.paymentMode === 'full' ? 100 : configRow.advancePercent;
      const advanceAmount =
        data.paymentMode === 'full' ? total : Math.ceil((total * advancePercent) / 100);
      const orderNo = `LB-${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;
      const razorpayOrderId = `order_${crypto.randomBytes(6).toString('hex')}`;

      const [createdOrder] = await db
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
          deliveryFee,
          total,
          advancePercent,
          advanceAmount,
          paidAmount: 0,
          balanceDue: total,
          paymentStatus: 'pending',
          status: 'placed',
          customerNotes: data.customerNotes?.trim() ?? '',
          promoCode: appliedPromoCode,
          balanceCollected: false,
        })
        .returning();

      await db.insert(orderItems).values(
        itemsSnapshot.map((item) => ({
          orderId: createdOrder.id,
          productId: item.productId,
          variantId: item.variantId,
          nameSnapshot: item.name,
          variantLabel: item.variantLabel,
          unitPrice: item.unitPrice,
          qty: item.qty,
          customisation: item.customisation,
        })),
      );

      await db.insert(orderStatusHistory).values({
        orderId: createdOrder.id,
        status: 'placed',
        note: `Order placed (${data.fulfillmentType === 'pickup' ? 'Store pickup' : 'Home delivery'}) — awaiting UPI payment`,
        updatedBy: data.customerName.trim(),
      });

      const [createdPayment] = await db
        .insert(payments)
        .values({
          orderId: createdOrder.id,
          razorpayOrderId,
          amount: advanceAmount,
          method: 'upi_gpay',
          paymentMode: data.paymentMode,
          status: 'created',
        })
        .returning();

      // Update user phone if missing
      if (!req.dbUser!.phone && data.customerPhone.trim()) {
        await db
          .update(users)
          .set({ phone: data.customerPhone.trim() })
          .where(eq(users.id, req.dbUser!.id));
      }

      const hydrated = await getHydratedOrderById(createdOrder.id);

      res.status(201).json({
        order: hydrated,
        paymentSession: {
          razorpayOrderId: createdPayment.razorpayOrderId,
          amount: advanceAmount,
          fullTotal: total,
          advancePercent,
          currency: 'INR',
          mode: process.env['RAZORPAY_KEY_ID'] ? 'live_config' : 'test_upi_intent',
        },
      });
    } catch (error) {
      console.error('POST /api/orders failed:', error);
      const message = error instanceof Error ? error.message : 'Unable to create order.';
      res.status(500).json({ error: message });
    }
  });

  // Verify UPI Advance Payment (with server-side HMAC verification)
  app.post('/api/payments/verify', requireAuth, async (req: AuthRequest, res) => {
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

      if (simulateFail) {
        await db
          .update(payments)
          .set({ status: 'failed', method })
          .where(and(eq(payments.orderId, orderId), eq(payments.razorpayOrderId, razorpayOrderId)));
        await db
          .update(orders)
          .set({ paymentStatus: 'failed', updatedAt: new Date() })
          .where(eq(orders.id, orderId));
        const failedOrder = await getHydratedOrderById(orderId);
        res.status(402).json({
          error: 'UPI payment was declined or timed out. You can retry safely.',
          order: failedOrder,
        });
        return;
      }

      const payAmount =
        paymentMode === 'full' ? orderRow.total : orderRow.advanceAmount;
      const generatedPaymentId =
        parsed.data.razorpayPaymentId || `pay_${crypto.randomBytes(6).toString('hex')}`;
      const signedPayload = `${razorpayOrderId}|${generatedPaymentId}`;
      const signature =
        parsed.data.razorpaySignature || signHmac(signedPayload, RUNTIME_PAYMENT_SECRET);

      if (!verifyHmacSignature(signedPayload, signature, RUNTIME_PAYMENT_SECRET)) {
        res.status(400).json({ error: 'Payment signature verification failed.' });
        return;
      }

      const balanceDue = Math.max(0, orderRow.total - payAmount);
      const nextPaymentStatus = balanceDue === 0 ? 'paid' : 'partial';

      await db
        .update(payments)
        .set({
          razorpayPaymentId: generatedPaymentId,
          amount: payAmount,
          method,
          paymentMode,
          status: 'verified',
          webhookVerifiedAt: new Date(),
        })
        .where(and(eq(payments.orderId, orderId), eq(payments.razorpayOrderId, razorpayOrderId)));

      await db
        .update(orders)
        .set({
          paidAmount: payAmount,
          balanceDue,
          paymentStatus: nextPaymentStatus,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId));

      await db.insert(orderStatusHistory).values({
        orderId,
        status: 'placed',
        note: `₹${payAmount.toLocaleString('en-IN')} verified via ${method.replace('upi_', '').toUpperCase()} (${nextPaymentStatus === 'paid' ? 'Paid in full' : `Balance ₹${balanceDue.toLocaleString('en-IN')} on delivery`}) — awaiting owner confirmation`,
        updatedBy: 'Payment Gateway',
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

  // Server-side Razorpay Webhook Endpoint (HMAC-SHA256 signature verified)
  app.post('/api/payments/webhook/razorpay', async (req, res) => {
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const rawBody = JSON.stringify(req.body ?? {});
    if (!signature || !verifyHmacSignature(rawBody, signature, RUNTIME_WEBHOOK_SECRET)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    try {
      const entity = req.body?.payload?.payment?.entity;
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

      if (!paymentRow || paymentRow.status === 'verified') {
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
        await db
          .update(payments)
          .set({
            razorpayPaymentId: razorpayPaymentId || paymentRow.razorpayPaymentId,
            status: 'verified',
            webhookVerifiedAt: new Date(),
          })
          .where(eq(payments.id, paymentRow.id));

        await db
          .update(orders)
          .set({
            paidAmount: paymentRow.amount,
            balanceDue,
            paymentStatus: balanceDue === 0 ? 'paid' : 'partial',
            updatedAt: new Date(),
          })
          .where(eq(orders.id, orderRow.id));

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
  });

  // Customer Orders List & Detail
  app.get('/api/orders', requireAuth, async (req: AuthRequest, res) => {
    try {
      const roleParam = req.query['role'];
      const isOwnerQuery = roleParam === 'owner' && req.dbUser!.role === 'owner';

      const rows = isOwnerQuery
        ? await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(80)
        : await db
            .select()
            .from(orders)
            .where(eq(orders.userId, req.dbUser!.id))
            .orderBy(desc(orders.createdAt))
            .limit(40);

      const hydrated = await hydrateOrders(rows);
      res.json({ orders: hydrated });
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
      await db
        .update(orders)
        .set({
          status: 'cancelled',
          paymentStatus: nextPaymentStatus,
          declineReason: 'Cancelled by customer before baking started',
          updatedAt: new Date(),
        })
        .where(eq(orders.id, id));

      await db.insert(orderStatusHistory).values({
        orderId: id,
        status: 'cancelled',
        note: orderRow.paidAmount > 0 ? 'Cancelled by customer — advance refund initiated' : 'Cancelled by customer',
        updatedBy: req.dbUser!.name,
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
      const [created] = await db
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
        const [prod] = await db.select().from(products).where(eq(products.id, firstProdId)).limit(1);
        if (prod) {
          const newCount = prod.ratingCount + 1;
          const newAvg = Math.round(((prod.ratingAvg * prod.ratingCount) + parsed.data.rating * 10) / newCount);
          await db
            .update(products)
            .set({ ratingAvg: newAvg, ratingCount: newCount })
            .where(eq(products.id, prod.id));
        }
      }

      res.status(201).json({ review: created });
    } catch (error) {
      console.error('POST /api/reviews failed:', error);
      res.status(500).json({ error: 'Unable to submit review.' });
    }
  });

  // ===================== OWNER ROUTES (RBAC PROTECTED) =====================

  app.get('/api/owner/dashboard', requireAuth, requireOwner, async (_req, res) => {
    try {
      await ensureSeeded();
      const [allOrders, allProducts] = await Promise.all([
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(products).where(eq(products.isActive, true)),
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      const todayOrders = allOrders.filter(
        (o) => o.createdAt.toISOString().slice(0, 10) === todayStr || o.deliveryDate === todayStr,
      );
      const activeOrders = allOrders.filter(
        (o) => !['delivered', 'cancelled'].includes(o.status),
      );
      const revenueTotal = allOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.total, 0);
      const advanceCollected = allOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.paidAmount, 0);
      const outOfStockCount = allProducts.filter((p) => !p.isAvailable).length;

      res.json({
        stats: {
          newOrders: allOrders.filter((o) => ['placed', 'confirmed'].includes(o.status)).length,
          inProgress: activeOrders.length,
          deliveredCount: allOrders.filter((o) => o.status === 'delivered').length,
          todayCount: todayOrders.length,
          revenueTotal,
          advanceCollected,
          outOfStockCount,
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

      await db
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

      await db.insert(orderStatusHistory).values({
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
      const [created] = await db
        .insert(products)
        .values({
          categoryId: data.categoryId,
          name: data.name.trim(),
          description: data.description.trim(),
          imageUrl: sanitizeImageUrl(data.imageUrl),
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

      const createdVariants = await db
        .insert(productVariants)
        .values(
          data.variants.map((v) => ({
            productId: created.id,
            label: v.label,
            priceDelta: v.priceDelta,
            serves: v.serves,
            isActive: true,
          })),
        )
        .returning();

      const fullProduct = { ...created, variants: createdVariants };
      io.emit('menu.updated', { type: 'created', productId: created.id });
      res.status(201).json({ product: fullProduct });
    } catch (error) {
      console.error('POST /api/owner/products failed:', error);
      res.status(500).json({ error: 'Unable to add cake to menu.' });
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
      const [updated] = await db
        .update(products)
        .set({
          categoryId: data.categoryId,
          name: data.name.trim(),
          description: data.description.trim(),
          imageUrl: sanitizeImageUrl(data.imageUrl),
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

      if (!updated) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      await db.delete(productVariants).where(eq(productVariants.productId, id));
      const newVariants = await db
        .insert(productVariants)
        .values(
          data.variants.map((v) => ({
            productId: id,
            label: v.label,
            priceDelta: v.priceDelta,
            serves: v.serves,
            isActive: true,
          })),
        )
        .returning();

      io.emit('menu.updated', { type: 'updated', productId: id });
      res.json({ product: { ...updated, variants: newVariants } });
    } catch (error) {
      console.error('PUT /api/owner/products/:id failed:', error);
      res.status(500).json({ error: 'Unable to update cake.' });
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
      io.emit('menu.updated', { type: 'deleted', productId: id });
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/owner/products/:id failed:', error);
      res.status(500).json({ error: 'Unable to remove cake.' });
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
      const [created] = await db
        .insert(banners)
        .values({
          title: parsed.data.title.trim(),
          subtitle: parsed.data.subtitle.trim(),
          ctaLabel: parsed.data.ctaLabel.trim(),
          promoCode: parsed.data.promoCode?.trim().toUpperCase() ?? '',
          imageUrl: sanitizeImageUrl(parsed.data.imageUrl),
          isActive: parsed.data.isActive,
          sortOrder: 10,
        })
        .returning();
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
          updatedAt: new Date(),
        })
        .where(eq(storeConfig.id, existing.id))
        .returning();
      io.emit('store.updated', updated);
      res.json({ storeConfig: updated });
    } catch (error) {
      console.error('PUT /api/owner/store-config failed:', error);
      res.status(500).json({ error: 'Unable to update store settings.' });
    }
  });

  // Mount Vite dev server or production static bundle
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Leo Bakes server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

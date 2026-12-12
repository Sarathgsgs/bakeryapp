import { count } from 'drizzle-orm';
import clientConfig from '../../client.config.json';
import { DELIVERY_SLOTS } from '../shared/types.ts';
import { db, pool } from './index.ts';
import {
  banners,
  categories,
  products,
  productVariants,
  promos,
  storeConfig,
} from './schema.ts';

const IMG = {
  hero: '/src/assets/images/hero_signature_cake_1796886472697.jpg',
  truffle: '/src/assets/images/cake_belgian_truffle_1796886471306.jpg',
  redVelvet: '/src/assets/images/cake_red_velvet_1796886474234.jpg',
  rasmalai: '/src/assets/images/cake_rasmalai_fusion_1796886474079.jpg',
  berry: '/src/assets/images/cake_berry_shortcake_1796886473896.jpg',
  biscoff: '/src/assets/images/cake_lotus_biscoff_1796886474758.jpg',
};

let seedPromise: Promise<void> | null = null;

async function ensureTablesExist(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS store_config (
      id serial PRIMARY KEY,
      store_name text NOT NULL,
      tagline text NOT NULL,
      accent_color text NOT NULL DEFAULT '#D92D42',
      advance_percent integer NOT NULL DEFAULT 50,
      delivery_fee integer NOT NULL DEFAULT 60,
      free_delivery_above integer NOT NULL DEFAULT 1499,
      min_lead_hours integer NOT NULL DEFAULT 4,
      open_hours text NOT NULL DEFAULT '9:00 AM – 10:00 PM',
      support_phone text NOT NULL DEFAULT '+91 93611 52385',
      support_whatsapp text NOT NULL DEFAULT '919361152385',
      default_city text NOT NULL DEFAULT 'Bengaluru',
      default_pincode text NOT NULL DEFAULT '560034',
      delivery_slots jsonb NOT NULL DEFAULT '["10:00 AM – 12:00 PM","12:00 PM – 2:00 PM","2:00 PM – 4:00 PM","4:00 PM – 6:00 PM","6:00 PM – 8:00 PM","8:00 PM – 10:00 PM"]'::jsonb,
      max_orders_per_slot integer NOT NULL DEFAULT 25,
      enable_photo_cake boolean NOT NULL DEFAULT true,
      enable_coupons boolean NOT NULL DEFAULT true,
      enable_reviews boolean NOT NULL DEFAULT true,
      updated_at timestamp NOT NULL DEFAULT now()
    );

    ALTER TABLE store_config ADD COLUMN IF NOT EXISTS default_city text NOT NULL DEFAULT 'Bengaluru';
    ALTER TABLE store_config ADD COLUMN IF NOT EXISTS default_pincode text NOT NULL DEFAULT '560034';
    ALTER TABLE store_config ADD COLUMN IF NOT EXISTS delivery_slots jsonb NOT NULL DEFAULT '["10:00 AM – 12:00 PM","12:00 PM – 2:00 PM","2:00 PM – 4:00 PM","4:00 PM – 6:00 PM","6:00 PM – 8:00 PM","8:00 PM – 10:00 PM"]'::jsonb;
    ALTER TABLE store_config ADD COLUMN IF NOT EXISTS max_orders_per_slot integer NOT NULL DEFAULT 25;

    CREATE TABLE IF NOT EXISTS media_assets (
      id text PRIMARY KEY,
      mime_type text NOT NULL,
      data_base64 text NOT NULL,
      size_bytes integer NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS users (
      id serial PRIMARY KEY,
      uid text NOT NULL UNIQUE,
      name text NOT NULL,
      phone text DEFAULT '',
      email text NOT NULL,
      role text NOT NULL DEFAULT 'customer',
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS categories (
      id serial PRIMARY KEY,
      name text NOT NULL,
      slug text NOT NULL UNIQUE,
      description text DEFAULT '',
      sort_order integer NOT NULL DEFAULT 0,
      is_active boolean NOT NULL DEFAULT true
    );

    CREATE TABLE IF NOT EXISTS products (
      id serial PRIMARY KEY,
      category_id integer NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name text NOT NULL,
      description text NOT NULL,
      image_url text NOT NULL,
      base_price integer NOT NULL,
      is_eggless boolean NOT NULL DEFAULT true,
      occasion text NOT NULL DEFAULT 'Birthday',
      tags jsonb NOT NULL DEFAULT '[]'::jsonb,
      allergens text NOT NULL DEFAULT 'Contains dairy, gluten',
      lead_time_hours integer NOT NULL DEFAULT 4,
      rating_avg integer NOT NULL DEFAULT 48,
      rating_count integer NOT NULL DEFAULT 24,
      is_popular boolean NOT NULL DEFAULT false,
      is_new_arrival boolean NOT NULL DEFAULT false,
      is_available boolean NOT NULL DEFAULT true,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS product_variants (
      id serial PRIMARY KEY,
      product_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      label text NOT NULL,
      price_delta integer NOT NULL DEFAULT 0,
      serves text NOT NULL DEFAULT '4–6',
      is_active boolean NOT NULL DEFAULT true
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id serial PRIMARY KEY,
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label text NOT NULL,
      recipient_name text NOT NULL,
      phone text NOT NULL,
      line1 text NOT NULL,
      line2 text DEFAULT '',
      city text NOT NULL,
      pincode text NOT NULL,
      is_default boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS promos (
      id serial PRIMARY KEY,
      code text NOT NULL UNIQUE,
      title text NOT NULL,
      type text NOT NULL,
      value integer NOT NULL,
      min_order integer NOT NULL DEFAULT 500,
      max_discount integer NOT NULL DEFAULT 300,
      is_active boolean NOT NULL DEFAULT true
    );

    CREATE TABLE IF NOT EXISTS banners (
      id serial PRIMARY KEY,
      title text NOT NULL,
      subtitle text NOT NULL,
      cta_label text NOT NULL DEFAULT 'Order now',
      promo_code text DEFAULT '',
      image_url text NOT NULL,
      sort_order integer NOT NULL DEFAULT 0,
      is_active boolean NOT NULL DEFAULT true
    );

    CREATE TABLE IF NOT EXISTS orders (
      id serial PRIMARY KEY,
      order_no text NOT NULL UNIQUE,
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_name text NOT NULL,
      customer_phone text NOT NULL,
      fulfillment_type text NOT NULL DEFAULT 'delivery',
      address_snapshot jsonb,
      delivery_date text NOT NULL,
      time_slot text NOT NULL,
      items_snapshot jsonb NOT NULL,
      subtotal integer NOT NULL,
      discount integer NOT NULL DEFAULT 0,
      delivery_fee integer NOT NULL DEFAULT 0,
      total integer NOT NULL,
      advance_percent integer NOT NULL DEFAULT 50,
      advance_amount integer NOT NULL,
      paid_amount integer NOT NULL DEFAULT 0,
      balance_due integer NOT NULL,
      payment_status text NOT NULL DEFAULT 'pending',
      status text NOT NULL DEFAULT 'placed',
      customer_notes text DEFAULT '',
      promo_code text DEFAULT '',
      decline_reason text DEFAULT '',
      balance_collected boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id serial PRIMARY KEY,
      order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id integer NOT NULL,
      variant_id integer,
      name_snapshot text NOT NULL,
      variant_label text NOT NULL,
      unit_price integer NOT NULL,
      qty integer NOT NULL,
      customisation jsonb NOT NULL DEFAULT '{}'::jsonb
    );

    CREATE TABLE IF NOT EXISTS order_status_history (
      id serial PRIMARY KEY,
      order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      status text NOT NULL,
      note text DEFAULT '',
      updated_by text NOT NULL DEFAULT 'system',
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS payments (
      id serial PRIMARY KEY,
      order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      razorpay_order_id text NOT NULL,
      razorpay_payment_id text DEFAULT '',
      amount integer NOT NULL,
      method text NOT NULL DEFAULT 'upi_gpay',
      payment_mode text NOT NULL DEFAULT 'advance',
      status text NOT NULL DEFAULT 'created',
      webhook_verified_at timestamp,
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id serial PRIMARY KEY,
      order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id integer,
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_name text NOT NULL,
      rating integer NOT NULL,
      comment text DEFAULT '',
      created_at timestamp NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_products_category_active ON products(category_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);
    CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_slot ON orders(delivery_date, time_slot);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(order_id);
    CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
    CREATE INDEX IF NOT EXISTS idx_payments_rp_order ON payments(razorpay_order_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_order ON reviews(order_id);
  `);
}

async function runSeedInternal(): Promise<void> {
  await ensureTablesExist();
  const existingConfig = await db.select({ value: count() }).from(storeConfig);
  if (Number(existingConfig[0]?.value ?? 0) === 0) {
    await db.insert(storeConfig).values({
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
    });
  } else {
    // Upgrade legacy template placeholder phone numbers without overwriting owner-customized numbers
    await pool.query(
      `UPDATE store_config
       SET support_phone = $1,
           support_whatsapp = $2,
           updated_at = now()
       WHERE support_phone IN ('+91 98401 44210', '9840144210', '919840144210')
          OR support_whatsapp IN ('919840144210', '+91 98401 44210', '9840144210')`,
      [clientConfig.supportPhone, clientConfig.supportWhatsapp],
    );
  }

  const existingCats = await db.select({ value: count() }).from(categories);
  if (Number(existingCats[0]?.value ?? 0) === 0) {
    const insertedCats = await db
      .insert(categories)
      .values([
        { name: 'Signature Cakes', slug: 'signature-cakes', description: 'Belgian chocolate and patisserie classics', sortOrder: 1 },
        { name: 'Eggless Specials', slug: 'eggless-specials', description: '100% eggless light and velvety sponges', sortOrder: 2 },
        { name: 'Indian Fusion', slug: 'indian-fusion', description: 'Saffron, cardamom, pistachio, and rose creations', sortOrder: 3 },
        { name: 'Cheesecakes', slug: 'cheesecakes', description: 'Slow-baked creamy mascarpone and Biscoff', sortOrder: 4 },
        { name: 'Celebration Tiers', slug: 'celebration-tiers', description: 'Multi-tier centrepieces for milestones', sortOrder: 5 },
      ])
      .returning();

    const catBySlug = new Map(insertedCats.map((c) => [c.slug, c.id]));

    const seedProducts = [
      {
        categoryId: catBySlug.get('signature-cakes')!,
        name: 'Belgian 54% Dark Truffle',
        description: 'Three dense cocoa sponge layers coated in silky Callebaut 54% dark chocolate ganache, finished with hand-curled chocolate shavings.',
        imageUrl: IMG.truffle,
        basePrice: 749,
        isEggless: true,
        occasion: 'Birthday',
        tags: ['Bestseller', 'Belgian Cocoa', 'Midnight Ready'],
        allergens: 'Contains dairy, gluten, soy lecithin',
        leadTimeHours: 3,
        ratingAvg: 49,
        ratingCount: 184,
        isPopular: true,
        isNewArrival: false,
      },
      {
        categoryId: catBySlug.get('eggless-specials')!,
        name: 'Crimson Red Velvet Cream Cheese',
        description: 'Buttermilk crimson sponge layered with whipped Philadelphia cream cheese frosting and toasted ruby velvet crumb.',
        imageUrl: IMG.redVelvet,
        basePrice: 829,
        isEggless: true,
        occasion: 'Anniversary',
        tags: ['Bestseller', 'Cream Cheese', 'Eggless'],
        allergens: 'Contains dairy, gluten',
        leadTimeHours: 4,
        ratingAvg: 48,
        ratingCount: 142,
        isPopular: true,
        isNewArrival: false,
      },
      {
        categoryId: catBySlug.get('indian-fusion')!,
        name: 'Royal Kesar Rasmalai Fusion',
        description: 'Cardamom-infused milk sponge soaked in saffron rabri, finished with roasted green pistachios and dried organic rose petals.',
        imageUrl: IMG.rasmalai,
        basePrice: 899,
        isEggless: true,
        occasion: 'Festive',
        tags: ['Chef Signature', 'Eggless', 'Saffron & Pistachio'],
        allergens: 'Contains dairy, tree nuts (pistachio, almond), gluten',
        leadTimeHours: 4,
        ratingAvg: 49,
        ratingCount: 218,
        isPopular: true,
        isNewArrival: true,
      },
      {
        categoryId: catBySlug.get('cheesecakes')!,
        name: 'Caramelized Lotus Biscoff Bake',
        description: 'Velvety slow-baked vanilla cheesecake on a spiced speculoos crust, crowned with warm Biscoff cookie butter drip and mascarpone swirls.',
        imageUrl: IMG.biscoff,
        basePrice: 999,
        isEggless: true,
        occasion: 'Birthday',
        tags: ['Trending', 'Baked Cheesecake', 'Eggless'],
        allergens: 'Contains dairy, gluten, soy',
        leadTimeHours: 5,
        ratingAvg: 49,
        ratingCount: 163,
        isPopular: true,
        isNewArrival: true,
      },
      {
        categoryId: catBySlug.get('eggless-specials')!,
        name: 'Madagascar Vanilla Berry Shortcake',
        description: 'Feather-light vanilla bean genoise stacked with fresh Mahabaleshwar strawberries, blueberries, and lightly sweetened chantilly cream.',
        imageUrl: IMG.berry,
        basePrice: 849,
        isEggless: false,
        occasion: 'Birthday',
        tags: ['Fresh Fruit', 'Light Cream'],
        allergens: 'Contains eggs, dairy, gluten',
        leadTimeHours: 4,
        ratingAvg: 47,
        ratingCount: 95,
        isPopular: true,
        isNewArrival: true,
      },
      {
        categoryId: catBySlug.get('celebration-tiers')!,
        name: 'Grand Fig & Raspberry Ganache Tier',
        description: 'Showstopping dark ganache celebration cake dressed with fresh black mission figs, ripe raspberries, and edible 24k gold leaf.',
        imageUrl: IMG.hero,
        basePrice: 1899,
        isEggless: true,
        occasion: 'Wedding',
        tags: ['Luxury Tier', 'Custom Plaque', '24k Gold Leaf'],
        allergens: 'Contains dairy, gluten, soy',
        leadTimeHours: 12,
        ratingAvg: 50,
        ratingCount: 64,
        isPopular: true,
        isNewArrival: false,
      },
      {
        categoryId: catBySlug.get('signature-cakes')!,
        name: 'Hazelnut Praline Crunch Truffle',
        description: 'Dark chocolate mousse and roasted Piedmont hazelnut praline feuilletine layered between espresso-brushed sponge.',
        imageUrl: IMG.truffle,
        basePrice: 879,
        isEggless: false,
        occasion: 'Anniversary',
        tags: ['Nutty Crunch', 'Single Origin Cocoa'],
        allergens: 'Contains eggs, dairy, hazelnuts, gluten',
        leadTimeHours: 4,
        ratingAvg: 48,
        ratingCount: 77,
        isPopular: false,
        isNewArrival: true,
      },
      {
        categoryId: catBySlug.get('indian-fusion')!,
        name: 'Rose Pistachio Tres Leches',
        description: 'Delicate rose-water milk soaked sponge topped with whipped malai cream, Iranian pistachios, and edible silver varq.',
        imageUrl: IMG.rasmalai,
        basePrice: 849,
        isEggless: true,
        occasion: 'Festive',
        tags: ['Eggless', 'Chilled Dessert'],
        allergens: 'Contains dairy, tree nuts, gluten',
        leadTimeHours: 4,
        ratingAvg: 47,
        ratingCount: 59,
        isPopular: false,
        isNewArrival: true,
      },
      {
        categoryId: catBySlug.get('cheesecakes')!,
        name: 'Salted Caramel Speculoos Torte',
        description: 'Silky mascarpone cream folded with sea-salted caramel and crushed caramelized biscuits on a butter shortbread base.',
        imageUrl: IMG.biscoff,
        basePrice: 949,
        isEggless: true,
        occasion: 'Birthday',
        tags: ['Eggless', 'Salted Caramel'],
        allergens: 'Contains dairy, gluten',
        leadTimeHours: 5,
        ratingAvg: 48,
        ratingCount: 48,
        isPopular: false,
        isNewArrival: false,
      },
      {
        categoryId: catBySlug.get('celebration-tiers')!,
        name: 'Berry Chantilly Two-Tier Classic',
        description: 'Two-tier vanilla bean celebration cake finished with piped cream rosettes and seasonal berries for weddings and milestone dinners.',
        imageUrl: IMG.berry,
        basePrice: 2199,
        isEggless: true,
        occasion: 'Wedding',
        tags: ['Eggless', 'Two-Tier', 'Serves 16+'],
        allergens: 'Contains dairy, gluten',
        leadTimeHours: 16,
        ratingAvg: 49,
        ratingCount: 41,
        isPopular: false,
        isNewArrival: false,
      },
    ];

    const insertedProducts = await db.insert(products).values(seedProducts).returning();

    const variantRows: Array<{
      productId: number;
      label: string;
      priceDelta: number;
      serves: string;
      isActive: boolean;
    }> = [];

    for (const prod of insertedProducts) {
      const isTier = prod.basePrice >= 1800;
      if (isTier) {
        variantRows.push(
          { productId: prod.id, label: '1.5 kg', priceDelta: 0, serves: '12–15', isActive: true },
          { productId: prod.id, label: '2 kg', priceDelta: 650, serves: '18–22', isActive: true },
          { productId: prod.id, label: '3 kg', priceDelta: 1700, serves: '28–35', isActive: true },
        );
      } else {
        variantRows.push(
          { productId: prod.id, label: '0.5 kg', priceDelta: 0, serves: '4–6', isActive: true },
          { productId: prod.id, label: '1 kg', priceDelta: Math.round(prod.basePrice * 0.82), serves: '8–10', isActive: true },
          { productId: prod.id, label: '1.5 kg', priceDelta: Math.round(prod.basePrice * 1.62), serves: '12–15', isActive: true },
          { productId: prod.id, label: '2 kg', priceDelta: Math.round(prod.basePrice * 2.38), serves: '18–22', isActive: true },
        );
      }
    }

    await db.insert(productVariants).values(variantRows);
  }

  const existingPromos = await db.select({ value: count() }).from(promos);
  if (Number(existingPromos[0]?.value ?? 0) === 0) {
    await db.insert(promos).values([
      {
        code: 'LEO15',
        title: '15% off celebration cakes above ₹799 (up to ₹250)',
        type: 'percent',
        value: 15,
        minOrder: 799,
        maxDiscount: 250,
        isActive: true,
      },
      {
        code: 'FIRSTCAKE',
        title: 'Flat ₹150 off on orders above ₹899',
        type: 'flat',
        value: 150,
        minOrder: 899,
        maxDiscount: 150,
        isActive: true,
      },
      {
        code: 'FESTIVE10',
        title: '10% off festive & fusion cakes above ₹699',
        type: 'percent',
        value: 10,
        minOrder: 699,
        maxDiscount: 200,
        isActive: true,
      },
    ]);
  }

  const existingBanners = await db.select({ value: count() }).from(banners);
  if (Number(existingBanners[0]?.value ?? 0) === 0) {
    await db.insert(banners).values([
      {
        title: 'Same-day custom cakes, baked fresh',
        subtitle: 'Book with 50% UPI advance and pay the rest on delivery. Use LEO15 for 15% off.',
        ctaLabel: 'Explore signature cakes',
        promoCode: 'LEO15',
        imageUrl: IMG.hero,
        sortOrder: 1,
        isActive: true,
      },
      {
        title: 'Royal Kesar Rasmalai & Festive Specials',
        subtitle: '100% eggless Indian fusion cakes crafted with Kashmiri saffron and roasted pistachios.',
        ctaLabel: 'Browse fusion menu',
        promoCode: 'FESTIVE10',
        imageUrl: IMG.rasmalai,
        sortOrder: 2,
        isActive: true,
      },
      {
        title: 'Caramelized Biscoff & Slow-Baked Cheesecakes',
        subtitle: 'Flat ₹150 off your first cake order above ₹899 with code FIRSTCAKE.',
        ctaLabel: 'Apply FIRSTCAKE',
        promoCode: 'FIRSTCAKE',
        imageUrl: IMG.biscoff,
        sortOrder: 3,
        isActive: true,
      },
    ]);
  }
}

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeedInternal().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

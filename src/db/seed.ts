import { count } from 'drizzle-orm';
import { db } from './index.ts';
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

async function runSeedInternal(): Promise<void> {
  const existingConfig = await db.select({ value: count() }).from(storeConfig);
  if (Number(existingConfig[0]?.value ?? 0) === 0) {
    await db.insert(storeConfig).values({
      storeName: 'Leo Bakes',
      tagline: 'Handcrafted Celebration Cakes',
      accentColor: '#D92D42',
      advancePercent: 50,
      deliveryFee: 60,
      freeDeliveryAbove: 1499,
      minLeadHours: 4,
      openHours: '9:00 AM – 10:00 PM',
      supportPhone: '+91 98401 44210',
      supportWhatsapp: '919840144210',
      enablePhotoCake: true,
      enableCoupons: true,
      enableReviews: true,
    });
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

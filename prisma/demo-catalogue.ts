/* Demo shops, products, offers and greetings so the storefront has real content in development. */
import { PrismaClient, ShopSize, ShopType } from '@prisma/client';
import bcrypt from 'bcryptjs';

const img = (id: string) => `https://images.unsplash.com/${id}?w=800&q=75&auto=format&fit=crop`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

interface DemoProduct {
  name: string; category: string; brand?: string; description: string; image: string; keywords: string[];
  variants: { name: string; price: number; mrp: number; stock: number; wholesalePrice?: number; minWholesaleQty?: number }[];
  featured?: boolean; sold?: number; rating?: number;
}
interface DemoShop {
  slug: string; name: string; owner: { name: string; email: string }; type: ShopType; size: ShopSize; city: string; state: string;
  description: string; theme: { primaryColor: string; accentColor: string }; rating: number; products: DemoProduct[];
}

const SHOPS: DemoShop[] = [
  {
    slug: 'namma-fresh-mart', name: 'Namma Fresh Mart', owner: { name: 'Demo Seller', email: 'seller@nammacart.com' },
    type: 'RETAIL', size: 'SMALL', city: 'Bengaluru', state: 'Karnataka', rating: 4.6,
    description: 'Fresh groceries delivered from your neighbourhood store.', theme: { primaryColor: '#036826', accentColor: '#7DD017' },
    products: [
      { name: 'Fresh Bananas', category: 'fruits-vegetables', description: 'Naturally ripened Robusta bananas from Hosur farms.', image: img('photo-1571771894821-ce9b6c11b08e'), keywords: ['banana', 'fruit'], variants: [{ name: '1 dozen', price: 49, mrp: 60, stock: 120 }], featured: true, sold: 340, rating: 4.7 },
      { name: 'Organic Tomatoes', category: 'fruits-vegetables', description: 'Pesticide-free country tomatoes, perfect for rasam and curries.', image: img('photo-1592924357228-91a4daadcfea'), keywords: ['tomato', 'vegetable'], variants: [{ name: '1 kg', price: 35, mrp: 45, stock: 200 }], sold: 280, rating: 4.5 },
      { name: 'Sona Masoori Rice', category: 'rice-grains', description: 'Aged, lightweight Sona Masoori rice for everyday meals.', image: img('photo-1586201375761-83865001e31c'), keywords: ['rice', 'sona masoori'], variants: [{ name: '10 kg', price: 699, mrp: 799, stock: 60 }, { name: '5 kg', price: 369, mrp: 420, stock: 80 }], featured: true, sold: 190, rating: 4.8 },
      { name: 'Sweet Watermelon', category: 'fruits-vegetables', description: 'Juicy, seedless-style watermelon — a summer favourite.', image: img('photo-1587049352846-4a222e784d38'), keywords: ['watermelon', 'fruit'], variants: [{ name: '1 pc (~2.5 kg)', price: 79, mrp: 99, stock: 45 }], sold: 120, rating: 4.4 },
      { name: 'Seasonal Fruit Basket', category: 'fruits-vegetables', description: 'Papaya, oranges, kiwi, grapes and more — hand-picked each morning.', image: img('photo-1610832958506-aa56368176cf'), keywords: ['fruits', 'basket', 'gift'], variants: [{ name: '3 kg basket', price: 449, mrp: 599, stock: 25 }], featured: true, sold: 75, rating: 4.9 },
      { name: 'Farm Vegetable Box', category: 'fruits-vegetables', description: 'A week of fresh vegetables for a family of four.', image: img('photo-1610348725531-843dff563e2c'), keywords: ['vegetables', 'box', 'weekly'], variants: [{ name: '5 kg box', price: 399, mrp: 480, stock: 30 }], sold: 98, rating: 4.6 },
      { name: 'Cold Pressed Groundnut Oil', category: 'oil-ghee', description: 'Traditional wood-pressed (marachekku) groundnut oil.', image: img('photo-1474979266404-7eaacbcd87c5'), keywords: ['oil', 'groundnut', 'cooking oil'], variants: [{ name: '1 litre', price: 289, mrp: 340, stock: 70 }], sold: 160, rating: 4.7 },
      { name: 'Masala Potato Chips', category: 'snacks', description: 'Crunchy kettle-cooked chips with a South Indian masala.', image: img('photo-1599490659213-e2b9527bd087'), keywords: ['chips', 'snacks'], variants: [{ name: '150 g', price: 45, mrp: 50, stock: 150 }], sold: 410, rating: 4.3 },
      { name: 'Party Samosa Pack', category: 'snacks', description: 'Ready-to-fry vegetable samosas, 12 pieces.', image: img('photo-1601050690597-df0568f70950'), keywords: ['samosa', 'snacks', 'frozen'], variants: [{ name: '12 pcs', price: 149, mrp: 180, stock: 40 }], sold: 130, rating: 4.5 },
    ],
  },
  {
    slug: 'chennai-electronics-hub', name: 'Chennai Electronics Hub', owner: { name: 'Karthik Raman', email: 'electronics@nammacart.com' },
    type: 'RETAIL', size: 'LARGE', city: 'Chennai', state: 'Tamil Nadu', rating: 4.5,
    description: 'Phones, laptops and accessories with genuine warranty.', theme: { primaryColor: '#0f3d5c', accentColor: '#0ea216' },
    products: [
      { name: 'Smartphone 128 GB', category: 'mobiles', brand: 'Volt', description: '6.5" display, 50 MP camera, 5000 mAh battery.', image: img('photo-1511707171634-5f897ff02aa9'), keywords: ['phone', 'mobile', 'smartphone'], variants: [{ name: '6 GB / 128 GB', price: 14999, mrp: 17999, stock: 25 }, { name: '8 GB / 256 GB', price: 17999, mrp: 20999, stock: 15 }], featured: true, sold: 88, rating: 4.4 },
      { name: 'Ultrabook Laptop 14"', category: 'laptops', brand: 'Volt', description: 'Thin and light, 16 GB RAM, 512 GB SSD, all-day battery.', image: img('photo-1496181133206-80ce9b88a853'), keywords: ['laptop', 'notebook', 'computer'], variants: [{ name: '16 GB / 512 GB', price: 54990, mrp: 64990, stock: 10 }], featured: true, sold: 21, rating: 4.6 },
      { name: 'Wireless Headphones', category: 'accessories', brand: 'Soundbay', description: 'Over-ear Bluetooth headphones with 40-hour battery.', image: img('photo-1505740420928-5e560c06d30e'), keywords: ['headphones', 'bluetooth', 'audio'], variants: [{ name: 'Black', price: 2499, mrp: 3999, stock: 60 }], sold: 150, rating: 4.5 },
      { name: 'Fitness Smartwatch', category: 'accessories', brand: 'Soundbay', description: 'Heart rate, SpO2, sleep tracking and 7-day battery.', image: img('photo-1523275335684-37898b6baf30'), keywords: ['watch', 'smartwatch', 'fitness'], variants: [{ name: 'White strap', price: 1999, mrp: 2999, stock: 40 }], sold: 110, rating: 4.2 },
      { name: 'Studio Wired Headphones', category: 'accessories', brand: 'Soundbay', description: 'Comfortable wired headphones for calls and music.', image: img('photo-1583394838336-acd977736f90'), keywords: ['headphones', 'wired', 'audio'], variants: [{ name: 'Grey', price: 899, mrp: 1299, stock: 80 }], sold: 64, rating: 4.1 },
    ],
  },
  {
    slug: 'kovai-fashion-street', name: 'Kovai Fashion Street', owner: { name: 'Priya Sundar', email: 'fashion@nammacart.com' },
    type: 'RETAIL', size: 'MEDIUM', city: 'Coimbatore', state: 'Tamil Nadu', rating: 4.4,
    description: 'Everyday cotton wear straight from Tiruppur and Coimbatore mills.', theme: { primaryColor: '#7c2d12', accentColor: '#f59e0b' },
    products: [
      { name: 'Classic Cotton T-Shirt', category: 'fashion-men', description: '100% combed cotton, pre-shrunk, breathable.', image: img('photo-1521572163474-6864f9cf17ab'), keywords: ['tshirt', 't-shirt', 'cotton'], variants: [{ name: 'M', price: 349, mrp: 599, stock: 100 }, { name: 'L', price: 349, mrp: 599, stock: 90 }, { name: 'XL', price: 379, mrp: 649, stock: 60 }], featured: true, sold: 520, rating: 4.5 },
      { name: 'Lightweight Bomber Jacket', category: 'fashion-women', description: 'Water-resistant bomber jacket for the monsoon.', image: img('photo-1591047139829-d91aecb6caea'), keywords: ['jacket', 'bomber'], variants: [{ name: 'S', price: 1299, mrp: 2199, stock: 30 }, { name: 'M', price: 1299, mrp: 2199, stock: 30 }], sold: 70, rating: 4.3 },
      { name: 'Everyday Sneakers', category: 'fashion-men', description: 'Cushioned sole, breathable mesh upper.', image: img('photo-1595341888016-a392ef81b7de'), keywords: ['shoes', 'sneakers', 'footwear'], variants: [{ name: 'UK 8', price: 1799, mrp: 2999, stock: 25 }, { name: 'UK 9', price: 1799, mrp: 2999, stock: 25 }], featured: true, sold: 95, rating: 4.4 },
    ],
  },
  {
    slug: 'madurai-wholesale-traders', name: 'Madurai Wholesale Traders', owner: { name: 'Murugan Pandian', email: 'wholesale@nammacart.com' },
    type: 'WHOLESALE', size: 'LARGE', city: 'Madurai', state: 'Tamil Nadu', rating: 4.7,
    description: 'Bulk rice, oil and staples for shops, hotels and caterers.', theme: { primaryColor: '#036826', accentColor: '#4eb810' },
    products: [
      { name: 'Ponni Rice Bulk Bag', category: 'rice-grains', description: 'Premium Ponni boiled rice in 25 kg bags. Bulk price from 10 bags.', image: img('photo-1586201375761-83865001e31c'), keywords: ['rice', 'ponni', 'bulk', 'wholesale'], variants: [{ name: '25 kg', price: 1450, mrp: 1650, stock: 400, wholesalePrice: 1320, minWholesaleQty: 10 }], sold: 260, rating: 4.8 },
      { name: 'Groundnut Oil Tin', category: 'oil-ghee', description: 'Filtered groundnut oil in 15 litre tins for hotels.', image: img('photo-1474979266404-7eaacbcd87c5'), keywords: ['oil', 'groundnut', 'bulk', 'tin'], variants: [{ name: '15 litre tin', price: 3150, mrp: 3500, stock: 120, wholesalePrice: 2950, minWholesaleQty: 5 }], sold: 140, rating: 4.6 },
    ],
  },
  {
    slug: 'mysuru-home-kitchen', name: 'Mysuru Home & Kitchen', owner: { name: 'Ananya Rao', email: 'home@nammacart.com' },
    type: 'CUSTOM', size: 'MEDIUM', city: 'Mysuru', state: 'Karnataka', rating: 4.5,
    description: 'Handpicked cookware, ceramics and home decor.', theme: { primaryColor: '#134e4a', accentColor: '#84cc16' },
    products: [
      { name: 'Power Blender 750W', category: 'cookware', description: 'Three jars, stainless steel blades, overload protection.', image: img('photo-1585515320310-259814833e62'), keywords: ['blender', 'mixer', 'juicer'], variants: [{ name: '750 W', price: 3299, mrp: 4499, stock: 35 }], featured: true, sold: 58, rating: 4.4 },
      { name: 'Handmade Ceramic Cup Set', category: 'decor', description: 'Set of 6 stoneware cups, microwave safe.', image: img('photo-1610701596007-11502861dcfa'), keywords: ['cups', 'ceramic', 'kitchen'], variants: [{ name: 'Set of 6', price: 899, mrp: 1299, stock: 50 }], sold: 82, rating: 4.7 },
      { name: 'Mustard Accent Chair', category: 'decor', description: 'Solid wood legs with a soft velvet seat.', image: img('photo-1586023492125-27b2c045efd7'), keywords: ['chair', 'furniture', 'decor'], variants: [{ name: 'Mustard', price: 6499, mrp: 8999, stock: 12 }], sold: 14, rating: 4.6 },
    ],
  },
];

export async function seedDemoCatalogue(prisma: PrismaClient) {
  const passwordHash = await bcrypt.hash('Seller@123', 10);
  const categories = new Map((await prisma.category.findMany()).map((c) => [c.slug, c.id]));

  for (const s of SHOPS) {
    const owner = await prisma.user.upsert({
      where: { email: s.owner.email },
      update: {},
      create: { name: s.owner.name, email: s.owner.email, passwordHash, role: 'SELLER', status: 'ACTIVE', referralCode: `S${slug(s.slug).replace(/-/g, '').slice(0, 9).toUpperCase()}` },
    });
    const shop = await prisma.shop.upsert({
      where: { slug: s.slug },
      update: { ratingAvg: s.rating, themeConfig: s.theme, description: s.description },
      create: {
        ownerId: owner.id, name: s.name, slug: s.slug, type: s.type, size: s.size, status: 'APPROVED', approvedAt: new Date(),
        city: s.city, state: s.state, description: s.description, themeConfig: s.theme, ratingAvg: s.rating,
        paymentMethods: { create: [{ method: 'COD' }, { method: 'UPI' }, { method: 'CARD' }] },
      },
    });

    for (const [i, p] of s.products.entries()) {
      const categoryId = categories.get(p.category);
      if (!categoryId) throw new Error(`Unknown category ${p.category}`);
      const existing = await prisma.product.findUnique({ where: { shopId_slug: { shopId: shop.id, slug: slug(p.name) } }, include: { images: true } });
      if (existing) {
        await prisma.product.update({
          where: { id: existing.id },
          data: {
            description: p.description, brand: p.brand, isFeatured: !!p.featured, ratingAvg: p.rating ?? 0, ratingCount: p.rating ? 12 + i * 7 : 0, soldCount: Math.max(existing.soldCount, p.sold ?? 0),
            ...(existing.images.length === 0 && { images: { create: { url: p.image, alt: p.name } } }),
          },
        });
        continue;
      }
      await prisma.product.create({
        data: {
          shopId: shop.id, categoryId, name: p.name, slug: slug(p.name), brand: p.brand, description: p.description, status: 'ACTIVE',
          isFeatured: !!p.featured, searchKeywords: p.keywords, soldCount: p.sold ?? 0, ratingAvg: p.rating ?? 0, ratingCount: p.rating ? 12 + i * 7 : 0,
          images: { create: { url: p.image, alt: p.name } },
          variants: { create: p.variants.map((v, k) => ({ ...v, sku: `${slug(s.slug).slice(0, 6).toUpperCase()}-${i + 1}-${k + 1}` })) },
        },
      });
    }
  }

  // Offers (platform-wide + shop) valid for the next 30 days
  if ((await prisma.offer.count()) === 0) {
    const now = new Date();
    const until = new Date(Date.now() + 30 * 86_400_000);
    const fresh = await prisma.shop.findUniqueOrThrow({ where: { slug: 'namma-fresh-mart' } });
    const tech = await prisma.shop.findUniqueOrThrow({ where: { slug: 'chennai-electronics-hub' } });
    const fashion = await prisma.shop.findUniqueOrThrow({ where: { slug: 'kovai-fashion-street' } });
    await prisma.offer.createMany({
      data: [
        { title: 'Fresh Fruit Festival', description: 'Up to 25% off on fruits and vegetables across all shops', discountType: 'PERCENT', value: 25, categoryId: categories.get('fruits-vegetables'), startsAt: now, endsAt: until, bannerUrl: img('photo-1610832958506-aa56368176cf') },
        { title: 'Gadget Days', description: 'Flat ₹2,000 off on laptops this week', discountType: 'FLAT', value: 2000, shopId: tech.id, categoryId: categories.get('laptops'), startsAt: now, endsAt: until, bannerUrl: img('photo-1496181133206-80ce9b88a853') },
        { title: 'Cotton Comfort Sale', description: 'Buy any T-shirt at 40% off', discountType: 'PERCENT', value: 40, shopId: fashion.id, startsAt: now, endsAt: until, bannerUrl: img('photo-1521572163474-6864f9cf17ab') },
        { title: 'Weekly Veggie Box', description: '₹80 off the farm vegetable box', discountType: 'FLAT', value: 80, shopId: fresh.id, startsAt: now, endsAt: until, bannerUrl: img('photo-1610348725531-843dff563e2c') },
      ],
    });
  }

  // Promo codes
  const year = new Date(Date.now() + 365 * 86_400_000);
  await prisma.promoCode.upsert({ where: { code: 'NAMMA10' }, update: {}, create: { code: 'NAMMA10', description: '10% off up to ₹150 on orders above ₹500', discountType: 'PERCENT', value: 10, maxDiscount: 150, minOrderAmount: 500, perUserLimit: 3, validFrom: new Date(), validTo: year } });

  // Festival greetings
  if ((await prisma.greeting.count()) === 0) {
    const now = new Date();
    await prisma.greeting.createMany({
      data: [
        {
          title: 'Happy New Year 2027!', message: 'Start the year fresh — special offers from every NammaCart shop.',
          translations: { ta: { title: 'இனிய புத்தாண்டு நல்வாழ்த்துகள்!', message: 'ஒவ்வொரு கடையிலிருந்தும் சிறப்பு சலுகைகள்.' }, hi: { title: 'नया साल मुबारक!', message: 'हर दुकान से खास ऑफ़र।' } },
          eventDate: new Date('2027-01-01'), showFrom: now, showUntil: new Date('2027-01-05'),
        },
        {
          title: 'Happy Pongal!', message: 'Celebrate the harvest with fresh rice, jaggery and sugarcane delivered home.',
          translations: { ta: { title: 'இனிய பொங்கல் நல்வாழ்த்துகள்!', message: 'புதிய அரிசி, வெல்லம், கரும்பு வீட்டிற்கே.' } },
          eventDate: new Date('2027-01-14'), showFrom: new Date('2027-01-06'), showUntil: new Date('2027-01-17'),
        },
      ],
    });
  }
}

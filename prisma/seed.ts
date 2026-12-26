/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seedDemoCatalogue } from './demo-catalogue';

const prisma = new PrismaClient();

// ⚠️ Development credentials only — change before any real deployment.
const SUPER_ADMIN = { name: 'NammaCart Admin', email: 'admin@nammacart.com', password: 'Admin@123' };
const DEMO_SELLER = { name: 'Demo Seller', email: 'seller@nammacart.com', password: 'Seller@123' };
const DEMO_BUYER = { name: 'Demo Buyer', email: 'buyer@nammacart.com', password: 'Buyer@123' };

const categories = [
  { name: 'Groceries', slug: 'groceries', translations: { ta: 'மளிகை', hi: 'किराना' }, children: ['Fruits & Vegetables', 'Rice & Grains', 'Oil & Ghee', 'Snacks'] },
  { name: 'Electronics', slug: 'electronics', translations: { ta: 'மின்னணு', hi: 'इलेक्ट्रॉनिक्स' }, children: ['Mobiles', 'Laptops', 'Accessories'] },
  { name: 'Fashion', slug: 'fashion', translations: { ta: 'ஆடைகள்', hi: 'फैशन' }, children: ['Men', 'Women', 'Kids'] },
  { name: 'Home & Kitchen', slug: 'home-kitchen', translations: { ta: 'வீடு & சமையலறை', hi: 'घर और रसोई' }, children: ['Cookware', 'Decor', 'Cleaning'] },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

async function main() {
  const hash = (p: string) => bcrypt.hash(p, 10);

  // 1. Main user (super admin)
  const admin = await prisma.user.upsert({
    where: { email: SUPER_ADMIN.email },
    update: {},
    create: {
      name: SUPER_ADMIN.name, email: SUPER_ADMIN.email, passwordHash: await hash(SUPER_ADMIN.password),
      role: 'SUPER_ADMIN', status: 'ACTIVE', referralCode: 'ADMIN0001',
    },
  });

  // 2. Categories
  for (const [i, c] of categories.entries()) {
    const parent = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {},
      create: { name: c.name, slug: c.slug, translations: c.translations, sortOrder: i },
    });
    for (const [j, child] of c.children.entries()) {
      // generic names like "Men" get the parent prefix to stay unique
      const childSlug = ['Men', 'Women', 'Kids'].includes(child) ? `${c.slug}-${slug(child)}` : slug(child);
      await prisma.category.upsert({
        where: { slug: childSlug },
        update: {},
        create: { name: child, slug: childSlug, parentId: parent.id, sortOrder: j },
      });
    }
  }

  // 3. Subscription plans for wholesale dealers
  const plans = [
    { name: 'Wholesale Basic', price: 499, billingCycle: 'MONTHLY' as const, maxProducts: 200, features: { bulkPricing: true, prioritySupport: false } },
    { name: 'Wholesale Pro', price: 1299, billingCycle: 'QUARTERLY' as const, maxProducts: 1000, features: { bulkPricing: true, prioritySupport: true } },
    { name: 'Wholesale Enterprise', price: 4999, billingCycle: 'YEARLY' as const, maxProducts: null, features: { bulkPricing: true, prioritySupport: true, dedicatedManager: true } },
  ];
  if ((await prisma.subscriptionPlan.count()) === 0) {
    await prisma.subscriptionPlan.createMany({ data: plans });
  }

  // 4. Demo seller with an approved shop + products
  const seller = await prisma.user.upsert({
    where: { email: DEMO_SELLER.email },
    update: {},
    create: {
      name: DEMO_SELLER.name, email: DEMO_SELLER.email, passwordHash: await hash(DEMO_SELLER.password),
      role: 'SELLER', status: 'ACTIVE', referralCode: 'SELLER0001',
    },
  });

  const shop = await prisma.shop.upsert({
    where: { slug: 'namma-fresh-mart' },
    update: {},
    create: {
      ownerId: seller.id, name: 'Namma Fresh Mart', slug: 'namma-fresh-mart', type: 'RETAIL', size: 'SMALL',
      status: 'APPROVED', approvedAt: new Date(), city: 'Bengaluru', state: 'Karnataka',
      description: 'Fresh groceries delivered from your neighbourhood store.',
      themeConfig: { primaryColor: '#036826', accentColor: '#7DD017', layout: 'grid' },
      paymentMethods: { create: [{ method: 'COD' }, { method: 'UPI' }, { method: 'CARD' }] },
    },
  });

  const fruits = await prisma.category.findUniqueOrThrow({ where: { slug: 'fruits-vegetables' } });
  const rice = await prisma.category.findUniqueOrThrow({ where: { slug: 'rice-grains' } });
  const demoProducts = [
    { name: 'Fresh Bananas', categoryId: fruits.id, price: 49, mrp: 60, variant: '1 dozen', kw: ['banana', 'fruit'] },
    { name: 'Organic Tomatoes', categoryId: fruits.id, price: 35, mrp: 45, variant: '1 kg', kw: ['tomato', 'vegetable'] },
    { name: 'Sona Masoori Rice', categoryId: rice.id, price: 699, mrp: 799, variant: '10 kg', kw: ['rice', 'sona masoori'] },
  ];
  for (const [i, p] of demoProducts.entries()) {
    await prisma.product.upsert({
      where: { shopId_slug: { shopId: shop.id, slug: slug(p.name) } },
      update: {},
      create: {
        shopId: shop.id, categoryId: p.categoryId, name: p.name, slug: slug(p.name), status: 'ACTIVE',
        isFeatured: i === 0, searchKeywords: p.kw,
        variants: { create: { sku: `NFM-${i + 1}`, name: p.variant, price: p.price, mrp: p.mrp, stock: 100 } },
      },
    });
  }

  // 5. Demo buyer
  await prisma.user.upsert({
    where: { email: DEMO_BUYER.email },
    update: {},
    create: {
      name: DEMO_BUYER.name, email: DEMO_BUYER.email, passwordHash: await hash(DEMO_BUYER.password),
      role: 'BUYER', status: 'ACTIVE', referralCode: 'BUYER0001', referredById: admin.id,
      cart: { create: {} },
    },
  });

  // 6. Login promo + greeting
  await prisma.promoCode.upsert({
    where: { code: 'WELCOME50' },
    update: {},
    create: {
      code: 'WELCOME50', description: 'Flat ₹50 off on your first order', discountType: 'FLAT', value: 50,
      minOrderAmount: 299, isLoginPromo: true, validFrom: new Date(), validTo: new Date(Date.now() + 365 * 86_400_000),
    },
  });

  // 7. Demo catalogue: more shops, product images, offers, greetings
  await seedDemoCatalogue(prisma);

  console.log('✔ Seed complete');
  console.table([
    { role: 'SUPER_ADMIN', email: SUPER_ADMIN.email, password: SUPER_ADMIN.password },
    { role: 'SELLER', email: DEMO_SELLER.email, password: DEMO_SELLER.password },
    { role: 'BUYER', email: DEMO_BUYER.email, password: DEMO_BUYER.password },
  ]);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());

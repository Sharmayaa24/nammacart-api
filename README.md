# nammacart-api

REST API for NammaCart — Node.js, Express 5, TypeScript, Prisma, PostgreSQL.

## Setup

```bash
npm install
cp .env.example .env        # set DATABASE_URL (postgres on localhost:5432)
npm run db:create           # create database "nammacart" if missing
npm run db:migrate          # prisma migrate dev
npm run db:seed             # demo users, 5 shops, 22 products, offers, plans, greetings
npm run dev                 # http://localhost:5000
```

Other scripts: `build`, `start`, `typecheck`, `db:studio`, `db:reset`.

## Structure

```
nammacart-api/
├── prisma/
│   ├── schema.prisma        # full data model (users, shops, catalogue, orders, offers, subscriptions…)
│   ├── migrations/
│   └── seed.ts
├── scripts/create-db.mjs
├── src/
│   ├── app.ts               # express app (helmet, cors, compression, rate-limit, routes)
│   ├── server.ts            # http server + graceful shutdown
│   ├── config/              # env (zod-validated), database (Prisma), logger (pino)
│   ├── constants/roles.ts
│   ├── middlewares/         # authenticate / authorize(role), validate(zod), errors, rate limits
│   ├── routes/index.ts      # mounts every module under /api/v1
│   ├── lib/                 # http helpers, notify(), order/ticket numbers, seller-shop access
│   ├── constants/business.ts# delivery fee, 3-hour promise, points rules, return window
│   ├── modules/             # one folder per feature (all implemented)
│   │   ├── auth/            register buyer / seller (+shop, pending) · login · refresh · logout · me
│   │   ├── users/ addresses/ profile, admin user management, buyer addresses
│   │   ├── shops/           public storefronts · seller shop & theme · admin approve/reject/suspend
│   │   ├── categories/ products/   catalogue, search/sort, seller CRUD + inventory, admin moderation
│   │   ├── search/          suggestions · price comparison across shops
│   │   ├── cart/ wishlist/  multi-shop cart (+ guest-cart merge) · wishlist
│   │   ├── orders/          preview · checkout (one order per shop, stock-safe) · cancel · fulfilment flow
│   │   ├── payments/        per-shop payment methods · mock gateway pay · ledger
│   │   ├── deliveries/ returns/   tracking, late deliveries · refund / replacement / late compensation
│   │   ├── offers/ promo-codes/ referrals/   daily offers · promo + login promos · points ledger
│   │   ├── reviews/ subscriptions/  verified reviews · wholesale plans & subscriptions
│   │   ├── support/ notifications/ greetings/   tickets & chat · in-app notifications · festival greetings
│   │   └── dashboard/       admin & seller stats, 14-day sales trend, top products
│   ├── utils/               # ApiError, asyncHandler, tokens (JWT), password, pagination, slugify
│   ├── types/express.d.ts   # req.user
│   └── jobs/                # background jobs (notifications, search indexing) — planned
├── tests/
└── uploads/
```

## Roles & access

Sessions live in httpOnly cookies (`nc_access` 15 min, `nc_refresh` 30 days) set by login/register. `authenticate` reads a Bearer header first, then the `nc_access` cookie, and silently renews an expired access token from `nc_refresh`. `GET /auth/session` returns `{ authenticated, user }` and never 401s. Cookie-authenticated writes must come from an origin in `CORS_ORIGINS`. `authorize(Role.SUPER_ADMIN | SELLER | BUYER)` guards each route.

Locally the storefront (:3000) and the panel (:5173) share one session, because browsers don't separate cookies by port. Logging in or out in one does the same in the other. In production, serve the API on the same registrable domain (e.g. `api.nammacart.com`) and set `COOKIE_DOMAIN=.nammacart.com`.
Sellers register with a shop that starts as `PENDING`; the account becomes `ACTIVE` when the super admin approves the shop.

## Scalability notes (100k concurrent target)

- Stateless JWT auth → run many API instances behind a load balancer.
- Use PgBouncer + read replicas for PostgreSQL; tune `connection_limit` in `DATABASE_URL`.
- `REDIS_URL` placeholder: shared rate-limit store, caching, job queues.
- `ELASTICSEARCH_URL` placeholder: `modules/search` will index products for search and suggestions.
- Indexes are defined for the hot paths (products by shop/category/status, orders by buyer/shop/date).
- Load-test before release (k6 / Artillery) against the agreed acceptance criteria.

## Payments

`POST /payments/orders/:id/pay` is a **mock gateway** (marks the payment successful). To go live, create the
gateway order there, verify the signature in a webhook, and run the same updates.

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
│   │   ├── support/ notifications/ greetings/   tickets · in-app notifications · festival greetings
│   │   ├── chat/                live chat: admin ↔ shop, shop ↔ buyer
│   │   └── dashboard/       admin & seller stats, 14-day sales trend, top products
│   ├── utils/               # ApiError, asyncHandler, tokens (JWT), password, pagination, slugify
│   ├── types/express.d.ts   # req.user
│   └── jobs/                # background jobs (notifications, search indexing) — planned
├── tests/
└── uploads/
```

## Roles & access

### Sessions and tokens

- **Access token:** a JWT in the httpOnly `nc_access` cookie, valid for **30 seconds** (`JWT_ACCESS_EXPIRES_IN`).
- **Refresh token:** an opaque token in the httpOnly `nc_refresh` cookie, stored hashed. It is **rotated on every refresh**. All rotations of one login belong to a *family* (one session).
- **Explicit refresh:** login, register, `GET /auth/session` and `POST /auth/refresh` return `session.accessExpiresAt`. The front-ends call `POST /auth/refresh` about 5 s before it expires. A request that still meets an expired token gets `401 { details.code: "TOKEN_EXPIRED" }`; the client refreshes once and retries. Set `AUTH_SILENT_REFRESH=true` to renew on ordinary requests instead.
- **Automatic logout:** a refresh is rejected (`401 SESSION_EXPIRED`) when:
  - the token is unknown or expired;
  - no refresh happened for `REFRESH_IDLE_MINUTES` (default 30);
  - an old, already-rotated token is reused. This is treated as theft and ends the whole session.

  The client then logs out in every open tab, and the session's sockets get `session:ended`.
- **`GET /auth/session`** is called on page load and never 401s. It restores an expired access token from the refresh cookie, which counts as a refresh.
- **Other rules:** cookie-authenticated writes must come from an origin in `CORS_ORIGINS`. `authorize(Role.SUPER_ADMIN | SELLER | BUYER)` guards each route.

### Realtime (Socket.IO on `/socket.io`)

- **Authentication:** the same cookies (or `auth.token` for apps). Each browser socket is tied to its login session and closed when that session ends.
- **Rooms:** `user:<id>`, `role:<ROLE>`, `session:<familyId>`.
- **Events:** `notification:new` / `notification:refresh`, `chat:message` / `chat:read` / `chat:typing`, `support:message`, `session:ended`.
- **Notifications:** created inside a transaction are pushed only after commit.
- **Scaling:** for several API instances, add `@socket.io/redis-adapter`.

### Live chat (`/api/v1/chat`)

- **Threads:** one per pair, either NammaCart team ↔ shop (`ADMIN_SHOP`, a shared inbox for all admins) or shop ↔ buyer (`SHOP_BUYER`).
- **Endpoints:**
  - `GET /conversations`, `POST /conversations`:
    - buyer: `{ shopId | orderId }`;
    - seller: `{ withAdmin }` or `{ orderId }`;
    - admin: `{ shopId }`.
  - `GET /conversations/:id/messages?before=`, `POST /conversations/:id/messages`, `POST /conversations/:id/read`, `GET /unread`.
- **Offline users:** if the recipient is offline, they get one in-app notification per thread.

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

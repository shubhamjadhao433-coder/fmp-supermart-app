# S Kirana

**S Kirana** is a single dark-store online grocery and kirana delivery Progressive Web App (PWA) built with React, TypeScript, Express, and Cloud Firestore. It supports three role-isolated operational panels: **Customer**, **Admin**, and **Delivery Boy (Rider)**.

---

## Key Features

- **Single Dark-Store Grocery Model**: Centralized catalog, inventory, and fulfillment with Cash on Delivery (COD) checkout.
- **Quantity-Slab & Packaging Pricing**: Supports retail and bulk slab discounts across `loose` (weight/kg) and `packaged` (unit) items (`src/shared/quantityPricing.ts`).
- **Location & Admin-Controlled Delivery Fees**: Interactive OpenStreetMap (Leaflet) pinning, distance calculation, store delivery radius enforcement, and Admin-configured distance slabs or per-KM fees (with no automatic free-delivery threshold).
- **Instant & Scheduled Delivery Slots**: Atomic scheduled slot capacity reservations (`slot_bookings`) with automatic capacity release on cancellation.
- **Atomic Firestore Transactions**: Prevents overselling under concurrent checkouts, aborts all writes on insufficient stock or validation failures, and restores stock on cancellation.
- **OTP-Verified Fulfillment & COD Settlement**: Mandatory 4-digit customer OTP delivery verification with brute-force lockout protection and rider COD collection reconciliation.
- **Supplier & Procurement Workflows**: Supplier management, purchase orders (PO), transactional PO stock receiving, and audit logs.
- **Installable PWA**: Service worker, Web App Manifests, maskable Android icons, and offline indicator.

---

## User Roles & Panels

| Role | Route | Capabilities |
| --- | --- | --- |
| **Customer** | `#/` | Browse categories & products, search, view slab pricing, manage addresses & map pins, place COD orders (instant or scheduled slots), view 4-digit delivery OTP, track/cancel orders, manage favorites, submit reviews & support tickets, install PWA |
| **Admin** | `#/admin` | Manage categories, products, stock adjustments, pricing slabs, suppliers, purchase orders, customer orders, delivery slots, fee slabs, riders & order assignments, COD reconciliation, password-reset requests, support complaints, and reports |
| **Delivery Boy (Rider)** | `#/rider` | Sign in with phone & password, view assigned orders & delivery coordinates, pick up orders, verify 4-digit customer delivery OTP, report failed deliveries, and track pending COD settlement |

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide React, Motion, Leaflet, `vite-plugin-pwa`
- **Backend**: Node.js 20+, Express 4, TypeScript (`tsx` in dev, `esbuild` bundle in production)
- **Database**: Cloud Firestore (`firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`)
- **Auth & Security**: JWT (`jsonwebtoken`), `bcryptjs`, role-based middleware, origin/CORS validation, rate limiting

---

## Project Structure

```text
.
├── api/
│   └── index.ts                 # Vercel serverless Express entry point
├── public/                      # PWA manifests, service worker (sw.js), and app icons
├── scripts/
│   └── verify-pwa.ts            # PWA compliance and manifest/icon verification script
├── src/
│   ├── components/
│   │   ├── AdminDashboard.tsx   # Admin console (#/admin)
│   │   ├── AuthModal.tsx        # Login, registration & password reset modal
│   │   ├── CustomerApp.tsx      # Customer storefront (#/)
│   │   ├── OfflineIndicator.tsx # Network status banner
│   │   └── RiderDashboard.tsx   # Delivery partner portal (#/rider)
│   ├── server/
│   │   ├── auth.ts              # JWT auth, RBAC middleware & audit helpers
│   │   ├── deliveryDistance.ts  # Road/haversine distance calculation
│   │   ├── firestoreDb.ts       # Firestore repositories & atomic transactions
│   │   └── osmGeocoding.ts      # OpenStreetMap geocoding helpers
│   ├── services/
│   │   └── api.ts               # Typed frontend API client & auth storage
│   ├── shared/
│   │   ├── productSearch.ts     # Shared product search matcher
│   │   └── quantityPricing.ts   # Shared slab pricing & stock validation
│   ├── test/
│   │   └── runTests.ts          # End-to-end backend & concurrency test suite
│   ├── App.tsx                  # Hash router & role guard shell
│   └── types.ts                 # Shared TypeScript interfaces
├── firestore.rules              # Zero-trust Firestore security rules
├── firebase-blueprint.json      # Firestore schema blueprint
├── package.json
├── server.ts                    # Express API + Vite/static frontend server
└── vercel.json                  # Vercel API & SPA rewrite configuration
```

---

## Getting Started

### Prerequisites

- **Node.js** 20+
- **npm** 10+
- Valid `firebase-applet-config.json` in the repository root

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` for local development or configure the variables in your hosting dashboard (never commit `.env` or secrets):

```bash
cp .env.example .env
```

| Variable | Description |
| --- | --- |
| `PORT` | HTTP port for the Express server (default: `3000`) |
| `NODE_ENV` | `development` or `production` |
| `JWT_SECRET` | Secret for signing JWT auth tokens (**required in production**, minimum 32 random characters) |
| `APP_URL` | Optional canonical public origin used for CORS, `/robots.txt`, and `/sitemap.xml` |
| `ALLOWED_ORIGINS` | Comma-separated list of allowed production CORS origins |
| `ALLOW_INSECURE_SEED_DEFAULTS` | Enables demo catalog/credential seeding only when explicitly set to `true` (keep `false` in production) |
| `INITIAL_ADMIN_PHONE` | Phone number used for initial admin bootstrap if no admin exists for that phone |
| `INITIAL_ADMIN_PASSWORD` | Password used only during initial admin bootstrap |

### 3. Run Locally

```bash
npm run dev
```

The Express API and Vite development middleware run together on `http://localhost:3000`.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start full-stack development server (`tsx server.ts`) |
| `npm run lint` | Run TypeScript typecheck (`tsc --noEmit`) |
| `npm test` | Run backend + concurrency (`src/test/runTests.ts`) and PWA (`scripts/verify-pwa.ts`) suites |
| `npm run build` | Build frontend (`dist/`) and bundle server (`dist/server.js`) |
| `npm start` | Start production server (`node dist/server.js`) |

---

## Firestore & Security Notes

- `firestore.rules` restricts direct client reads/writes across transactional and operational collections.
- `src/server/firestoreDb.ts` currently uses the `firebase/firestore` SDK configured via `firebase-applet-config.json`.
- Before deploying strict server-only Firestore rules (`allow read, write: if false`) to a user-owned Firebase project in production, ensure server-side Firestore access is migrated to `firebase-admin` with service-account credentials.

---

## Deployment

### Vercel

The repository includes `vercel.json` and `api/index.ts`:

- `/api/*` requests route to `api/index.ts` (exporting the Express app from `server.ts`).
- Client routes fall back to `/index.html` for SPA navigation.
- Configure `NODE_ENV=production`, `JWT_SECRET`, `APP_URL`, and `ALLOWED_ORIGINS` in Vercel Environment Variables before deploying.

### Self-Hosted Node.js

```bash
npm run build
NODE_ENV=production JWT_SECRET="<32+ char secret>" npm start
```

---

## Support

- **Email**: [contactfindmyproduct@gmail.com](mailto:contactfindmyproduct@gmail.com)
- **Helpline**: `+91 9699925206`

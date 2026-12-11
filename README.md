# S Kirana

**S Kirana** is a single dark-store online grocery & kirana delivery Progressive Web App (PWA) supporting three distinct operational panels: **Customer**, **Admin**, and **Delivery Boy (Rider)**.

## Business Model & User Roles

S Kirana operates exclusively as a single dark-store grocery retail platform with three roles:

- **Customer (`#/`)**: Browse categories and products, search, view quantity-slab wholesale/retail pricing, manage delivery addresses and map pinpoints, place Cash on Delivery (COD) orders (instant or scheduled delivery slots), track order status, view 4-digit delivery OTP, manage favorites, submit product reviews and support tickets, and install the PWA.
- **Admin (`#/admin`)**: Manage products, categories, inventory adjustments, bulk pricing slabs, suppliers, purchase orders (PO creation & receiving), customer orders, delivery slots, delivery fee slabs, rider accounts & assignments, COD collection reconciliation, customer password-reset requests, support complaints, and reports.
- **Delivery Boy / Rider (`#/rider`)**: Log in with phone and password, inspect assigned orders and customer delivery details/map links, pick up orders, complete deliveries via mandatory 4-digit customer OTP verification, report failed deliveries, and track pending COD settlement.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Motion, Leaflet (OpenStreetMap), `vite-plugin-pwa`
- **Backend**: Node.js, Express 4, TypeScript (`tsx` in dev, `esbuild` bundle in production)
- **Database**: Cloud Firestore (`firebase-applet-config.json` + `firestore.rules`)
- **Auth & Security**: JWT (`jsonwebtoken`), `bcryptjs` password hashing, role-based access control (`customer`, `admin`, `rider`), strict origin/CORS checks, rate limiting, and atomic Firestore transactions for orders, stock, purchase orders, slot capacity, and COD reconciliation

## Prerequisites

- Node.js 20+
- npm 10+
- Valid `firebase-applet-config.json` in the project root pointing to your Firestore project/database

## Environment Variables

Copy `.env.example` to `.env` for local development or configure these variables in your hosting environment (never commit secrets):

| Variable | Description |
| --- | --- |
| `PORT` | HTTP port for the Express server (defaults to `3000`) |
| `NODE_ENV` | `development` or `production` |
| `JWT_SECRET` | Secret used to sign JWT auth tokens (**required in production**, minimum 32 random characters) |
| `APP_URL` | Optional canonical public origin used for CORS, `/robots.txt`, and `/sitemap.xml` |
| `ALLOWED_ORIGINS` | Comma-separated list of allowed production CORS origins |
| `ALLOW_INSECURE_SEED_DEFAULTS` | Enables demo catalog/credential seeding only when explicitly set to `true` (keep `false` in production) |
| `INITIAL_ADMIN_PHONE` | Phone number for initial admin provisioning if no admin account exists for that phone |
| `INITIAL_ADMIN_PASSWORD` | Password for initial admin provisioning (only used during initial bootstrap) |

## Installation & Scripts

```bash
# Install dependencies
npm install

# Run full-stack development server (Express + Vite middleware on port 3000)
npm run dev

# Typecheck
npm run lint

# Run automated backend & PWA verification suite
npm test

# Build frontend (dist/) and server bundle (dist/server.js)
npm run build

# Run production build
npm start
```

## Firestore & Security Rules Note

- `firestore.rules` locks down all transactional, operational, and sensitive collections against direct client writes.
- Currently, `src/server/firestoreDb.ts` uses the client Firebase SDK (`firebase/firestore`) configured via `firebase-applet-config.json`.
- If you deploy strict server-only Firestore rules (`allow read, write: if false`) in production, ensure server-side operations are migrated to `firebase-admin` with service-account credentials on a user-owned Firebase project before deploying those locked rules.

## Vercel Deployment

The repository includes `vercel.json` and `api/index.ts`:

- `/api/*` routes are forwarded to `api/index.ts` (exporting the Express app from `server.ts`).
- Non-asset client routes fall back to `/index.html` for SPA routing.
- Set `NODE_ENV=production`, `JWT_SECRET`, `APP_URL`, and `ALLOWED_ORIGINS` in Vercel Project Environment Variables before deploying.

## Support

- **Email**: [contactfindmyproduct@gmail.com](mailto:contactfindmyproduct@gmail.com)
- **Helpline**: `+91 9699925206`

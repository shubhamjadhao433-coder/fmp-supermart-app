# S Kirana — Production Deployment Guide

**Architecture:** React 19 SPA (Vite + Workbox PWA) + Express API (`server.ts` / `dist/server.js`) + Cloud Firestore  
**Business Model:** Single Dark-Store Grocery Delivery (`Customer`, `Admin`, `Delivery Boy / Rider`) with COD & 4-Digit OTP Verification

---

## 1. Environment Variables

Configure environment secrets in your hosting provider (never commit `.env` files or service account keys). Reference template: `.env.example`.

| Variable | Required In Production | Description |
|---|---|---|
| `NODE_ENV` | **Yes** | Set to `production`. Enables strict `JWT_SECRET` enforcement, CORS/CSRF enforcement, HTTPS `Secure; SameSite=None; Partitioned` cookies, HSTS, and masked 500 errors. |
| `PORT` | Optional (Node host) | HTTP port for `node dist/server.js` (defaults to `3000` when unset). |
| `JWT_SECRET` | **Yes** | Random secret **at least 32 characters long** (`openssl rand -hex 32`). Server refuses to start in production with missing, short, or placeholder secrets. |
| `ALLOWED_ORIGINS` | **Recommended** | Comma-separated origin allowlist (e.g. `https://skirana.example.com`). If omitted in production, server enforces exact same-origin matching against `Host` / `X-Forwarded-Host`. |
| `ALLOW_INSECURE_SEED_DEFAULTS` | **Keep `false`** | Must remain `false` in production; `NODE_ENV=production` also unconditionally blocks demo/test account seeding. |
| `INITIAL_ADMIN_PHONE` | Optional | Primary admin phone number checked during startup (defaults to `9699925206`). Existing admin accounts are never overwritten. |
| `INITIAL_ADMIN_PASSWORD` | Initial setup only | Bootstrap password used **only** when no admin account exists for `INITIAL_ADMIN_PHONE`; ignored once provisioned. |
| `APP_URL` | Optional | Canonical HTTPS URL used when generating `robots.txt` and `sitemap.xml` when proxy host headers are absent. |

### Firebase Admin SDK Access (Required Before Strict Production Lock-Down)
When deploying to a user-owned Google Cloud / Firebase project (`gen-lang-client-0899325634` or your own project) with `firebase-admin/firestore`:
- Ensure the project has Cloud Billing and IAM enabled (AI Studio Starter Tier projects must be upgraded to a standard GCP project before Admin SDK IAM operations are permitted).
- Grant the runtime service account least-privilege IAM roles: `roles/datastore.user` (and `roles/firebaseauth.admin` / `roles/firebaseauth.viewer` if using Firebase Auth user management or revocation checks), using Application Default Credentials (`initializeApp({ projectId })`). **Never** commit private keys or place credentials in `VITE_*` variables.

---

## 2. Build & Run Commands (Node.js Host)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Type-check and verify build:
   ```bash
   npm run lint
   npm run build
   ```
   - `npm run lint` runs TypeScript validation (`tsc --noEmit`).
   - `npm run build` runs `vite build` (frontend, SEO fallbacks, PWA service worker in `dist/`) and bundles `server.ts` to `dist/server.js`.
3. Run automated backend & PWA tests:
   ```bash
   npm test
   ```
4. Start the production server:
   ```bash
   NODE_ENV=production JWT_SECRET="<32+-char-random-secret>" node dist/server.js
   ```

---

## 3. Vercel Deployment Notes

`vercel.json` rewrites `/api/(.*)` requests to `api/index.ts` (which exports the Express `app` from `server.ts`), while Vite static assets in `dist/` serve the frontend, SEO files, and PWA service worker:

- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- Configure `NODE_ENV=production`, `JWT_SECRET`, `ALLOWED_ORIGINS`, and `ALLOW_INSECURE_SEED_DEFAULTS=false` in Vercel Environment Variables.
- Because `server.ts` sets `app.set('trust proxy', 1)`, `X-Forwarded-Proto` and `X-Forwarded-For` headers are honored for rate limiting and HTTPS cookie attributes.

---

## 4. Firebase & Firestore Security Setup (Critical Before Go-Live)

`firestore.rules` denies browser-side writes across every collection (`allow write: if false`).

**Important Backend Audit Note:**  
`src/server/firestoreDb.ts` currently connects via the `firebase` Web Client SDK (`firebase-applet-config.json`), and routes authenticate via custom `HS256` JWTs. Before launching publicly with locked-down `firestore.rules` (`allow read, write: if false`):

1. Confirm project ownership, billing, and IAM access for the target Firebase project.
2. Migrate `src/server/firestoreDb.ts` from `firebase/firestore` to `firebase-admin/firestore` using server-side service-account credentials.
3. Deploy `firestore.rules`:
   ```bash
   firebase deploy --only firestore:rules
   ```

---

## 5. Pre-Launch Checklist

- [ ] Strong `JWT_SECRET` (32+ random chars) configured in production secrets manager.
- [ ] `ALLOW_INSECURE_SEED_DEFAULTS=false` confirmed and any synthetic/test records removed from Firestore.
- [ ] Admin delivery settings (`slabs` / `per_km`, `warehouse_lat`, `warehouse_lng`, `max_delivery_distance_km`, `handling_fee`, `min_order_amount`) verified in Admin Dashboard.
- [ ] `ALLOWED_ORIGINS` set to exact production HTTPS origin(s).
- [ ] `src/server/firestoreDb.ts` migrated to `firebase-admin/firestore` (with service-account IAM credentials configured) before deploying zero-trust `firestore.rules`.
- [ ] Resolve/upgrade flagged transitive npm dependencies where compatible updates exist.
- [ ] Run `npm run lint && npm run build && npm test` cleanly on the release commit.

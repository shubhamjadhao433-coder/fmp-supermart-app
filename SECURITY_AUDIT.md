# S Kirana — Security Audit & Safeguards Report

**System Scope:** Express API (`server.ts`, `src/server/*`), React SPA (`src/App.tsx`, `src/components/*`, `src/services/api.ts`), Cloud Firestore (`firestore.rules`), and Legacy Snapshot (`data/fmp_db_state.json`).  
**Business Model:** Single Dark-Store Grocery Delivery Application with strictly three roles (`customer`, `admin`, `rider`).

---

## 1. Threat Model & Trust Boundaries

1. **Untrusted Public Entry Points**:
   - Authentication routes (`/api/auth/register`, `/api/auth/login`, `/api/auth/forgot-password-request`)
   - Location lookup & delivery quote routes (`/api/locations/search`, `/api/locations/reverse`, `/api/delivery/calculate-fee`)
   - Authenticated Customer, Delivery Boy (Rider), and Admin endpoints (`/api/orders`, `/api/rider/*`, `/api/admin/*`, `/api/complaints`, `/api/addresses`)
   - Client map labels and uploaded/linked product & store image values
2. **Authentication & Authorization Model**:
   - Signed JWTs (`jsonwebtoken`, `HS256`-pinned, 30-day expiry, monotonic `tv` token version) verified server-side in `src/server/auth.ts` (`requireAuth`) via `Authorization: Bearer` header or `HttpOnly` session cookie.
   - Server loads the authoritative user record from Firestore (`usersRepo.findById`), checks `is_active !== false`, enforces monotonic `token_version` (`tv` vs `user.token_version`) and `password_changed_at` checks, and applies fail-closed role gates via `requireRole('customer' | 'admin' | 'rider')`.
   - Public self-registration (`/api/auth/register`) enforces `role = 'customer'` and rejects `admin` or `store_owner` spoofing attempts with `403`.
   - Retired multi-store routes (`/api/stores/nearby`, `/api/store-owner/*`, `/api/stores/register`) do not exist in the single dark-store API (`404`).
3. **Database, Pricing & PII Controls**:
   - Server strips `password_hash`, wholesale cost/supplier metadata (`purchase_cost`, `supplier_id`, `supplier_name`, `gross_margin`, `margin_percent`) from customer/public catalog responses.
   - `orders.delivery_otp` (CSPRNG 4-digit code) is exposed **only** to the owning customer (`GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders`), and stripped from Admin and Rider list/dispatch payloads. OTP verification enforces a 5-attempt lockout on `/api/rider/orders/:id/verify-otp-deliver`.
   - Delivery fees are computed strictly server-side from Admin-configured distance slabs or per-KM settings (`slabs` / `per_km` / `default_delivery_fee` / `handling_fee`) with **no automatic free-delivery subtotal threshold**.

---

## 2. Vulnerabilities & Business-Rule Gaps Identified & Remediated

| Finding | Severity | Location | Issue & Resolution | Status |
|---|---|---|---|---|
| Hardcoded Free-Delivery Subtotal Threshold (`₹499`) | High | `src/types.ts`, `src/server/firestoreDb.ts`, `server.ts`, `src/components/AdminDashboard.tsx`, `src/components/CustomerApp.tsx` | `free_delivery_threshold` (`499`) existed in shared types, Firestore settings, `calculateTieredDeliveryFee`, Admin Settings UI, and Customer UI, overriding Admin-configured delivery fees automatically when subtotal reached ₹499. Removed `free_delivery_threshold` across schema, API, Admin form, and Customer storefront so delivery fees follow Admin settings exclusively. | Fixed |
| Stale Multi-Store & `store_owner` Type/Code Remnants | Medium | `src/server/firestoreDb.ts`, `src/server/auth.ts`, `server.ts` | Legacy `'store_owner'` role union, `storeAdjustStock`, `listInventoryLogsForStore`, and `'Pay at Store'` / `pickup_code` fields remained in repository signatures. Narrowed roles strictly to `'customer' \| 'admin' \| 'rider'` and removed dead multi-store/pickup helpers. | Fixed |
| Hardcoded Fallback Seed Passwords & Production Seeding Risk | Critical | `src/server/firestoreDb.ts`, `.env.example` | Restricted initial admin bootstrap to `INITIAL_ADMIN_PASSWORD` only when missing and blocked demo/test seeding unconditionally when `NODE_ENV=production`. | Fixed |
| Admin Support Password Reset Overwrite Guard | High | `server.ts` | `POST /api/admin/reset-user-password` excludes `admin` accounts from phone lookup and returns `403` when targeting an admin account. | Fixed |
| JWT Algorithm Pinning & Complete Logout Revocation | High | `src/server/auth.ts`, `src/server/firestoreDb.ts`, `server.ts` | Pinned `HS256` on `jwt.sign`/`jwt.verify`, enforced `token_version` (`tv` claim) incremented on `POST /api/auth/logout` and password reset, and cleared all auth cookies on logout. | Fixed |
| Sensitive Legacy Data Snapshot on Disk | High | `data/fmp_db_state.json` | Replaced legacy snapshot contents with an empty schema skeleton (`users: []`, `orders: []`) and added an automated regression check. | Fixed |
| CORS, Cookie CSRF & Rate Limiting | High | `server.ts` | Enforced `ALLOWED_ORIGINS` (or exact dynamic same-origin `Host` / `X-Forwarded-Host` fallback) in production, added sliding-window rate limiters (`429` + `Retry-After`), and enabled `trust proxy`. | Fixed |
| Client Token Storage & Proxy Cookie Flags | High | `src/services/api.ts`, `server.ts` | Bearer tokens kept in JS memory (`HttpOnly` cookies persist reloads with proxy-aware `Secure; SameSite=None; Partitioned` flags). | Fixed |
| SSRF Image Host Bypass (Including IPv4-Mapped IPv6) & Map Pin HTML | Medium | `server.ts`, `src/components/OsmMapPicker.tsx` | Blocked private/loopback/link-local/metadata IP ranges (including `::ffff:7f00:1`, `::ffff:a9fe:a9fe`, CGNAT, and numeric hosts) + SVG payloads with `400`, and escaped map pin HTML labels. | Fixed |
| Verbose 500 Internal Errors & Security Headers | Medium | `server.ts` | Added `Strict-Transport-Security`, `X-DNS-Prefetch-Control`, `Permissions-Policy`, and `safeServerError()` masking in `NODE_ENV=production`. | Fixed |

---

## 3. Dependency Security Check (`bun audit`)

Upgraded `vite` (`8.3.5` -> `8.4.4`), `firebase` (`13.2.0` -> `13.5.1`), and `firebase-admin` (`14.5.0` -> `14.7.0`), resolving the Vite dev-server RCE and `@grpc/grpc-js` advisories. A subsequent read-only `bun audit` scan against `bun.lock` reported **20 remaining transitive advisories** (`2 critical, 10 high, 8 moderate`) inside deep upstream packages:
- `ws` (via `@google/genai`, unused at runtime when Gemini client is unused)
- `fast-xml-parser` and `websocket-driver` (via `firebase` / `firebase-admin`, where Realtime Database / Storage compat layers are unused at runtime)
- `glob`, `minimatch`, `cross-spawn`, `terser`, and `semver` (via `vite-plugin-pwa`, build-time only, `firebase-admin`, and `jsonwebtoken`)

Track upstream releases of `firebase`, `firebase-admin`, `vite-plugin-pwa`, and `@google/genai` before public production launch and patch compatible versions via lockfile updates.

---

## 4. Critical Firebase Backend Audit Status (Pending GCP Project Ownership Confirmation)

- `firestore.rules` blocks direct client-browser writes across collections (`allow write: if false`).
- **Critical Finding:** `src/server/firestoreDb.ts` currently connects to Cloud Firestore using the **Firebase Web Client SDK** (`firebase/firestore` + `firebase-applet-config.json`), and authentication uses **custom `HS256` JWTs** rather than Firebase Auth ID tokens (`verifyIdToken`), even though `"firebase-admin"` is installed (`14.7.0`).
- **Action Required Before Production Launch:**
  1. Confirm whether Firebase project `gen-lang-client-0899325634` is a **user-owned Google Cloud project** (with billing & IAM where `roles/datastore.user` and `roles/firebaseauth.admin` can be granted) vs **Google-hosted Starter Tier** (where Admin SDK IAM operations are unavailable).
  2. Once confirmed on a user-owned project, grant the runtime service account `roles/datastore.user` (and `roles/firebaseauth.admin` / `roles/firebaseauth.viewer` if managing/checking Auth revocation), configure `firebase-admin/firestore` using Application Default Credentials (never expose credentials in `VITE_*` or frontend code, and never commit keys), and deploy locked-down `firestore.rules`.

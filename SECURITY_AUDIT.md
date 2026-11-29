# FMP Supermart — Security Audit & Safeguards Report

**System Scope:** Express API (`server.ts`, `src/server/*`), React SPA (`src/App.tsx`, `src/components/*`, `src/services/api.ts`), Cloud Firestore (`firestore.rules`), and Legacy Snapshot (`data/fmp_db_state.json`).

---

## 1. Threat Model & Trust Boundaries

1. **Untrusted Public Entry Points**:
   - Authentication & onboarding routes (`/api/auth/register`, `/api/auth/login`, `/api/auth/forgot-password-request`, `/api/stores/register`)
   - Location lookup proxies (`/api/locations/search`, `/api/locations/reverse`)
   - Authenticated customer, store-owner, and admin API endpoints (`/api/orders`, `/api/store-owner/*`, `/api/admin/*`, `/api/complaints`, `/api/addresses`)
   - Client map labels and uploaded/linked store & product image values
2. **Authentication & Authorization Model**:
   - Signed JWTs (`jsonwebtoken`, `HS256`-pinned, 30-day expiry, monotonic `tv` token version) verified on the server in `src/server/auth.ts` (`requireAuth`) via either `Authorization: Bearer` header or `HttpOnly` session cookie.
   - Server fetches the authoritative user record by numeric ID from Firestore (`usersRepo.findById`), checks `is_active !== false`, blocks retired `rider` accounts with `403`, invalidates tokens whose `tv` mismatches `user.token_version` (explicit logout / password reset) or issued before `password_changed_at`, and enforces fail-closed role gates via `requireRole(...)` (including Admin product moderation routes `PUT /api/admin/products/:id/status` and `DELETE /api/admin/products/:id`).
   - Public self-registration (`/api/auth/register`) forces `role = 'customer'` and rejects admin roles with `403`. Store registration (`/api/stores/register`) forces `approval_status = 'pending'`.
3. **Database & PII Controls**:
   - Server strips `password_hash`, wholesale cost/margin fields, internal email/admin metadata from public store listings (`sanitizePublicStore`), and pre-completion/post-completion customer contact PII where appropriate (`pickup_code` visible only to the owning customer; admin views mask `customer_phone` and `delivery_address`; store-owner order views mask/redact customer contact details once an order is `delivered` or `cancelled`).

---

## 2. Vulnerabilities Identified & Remediated

| Finding | Severity | Location | Issue & Resolution | Status |
|---|---|---|---|---|
| Hardcoded Fallback Seed Passwords & Production Seeding Risk | Critical | `src/server/firestoreDb.ts`, `.env.example` | `seedFirestoreIfEmpty` contained hardcoded password literals and could seed demo users if `ALLOW_INSECURE_SEED_DEFAULTS=true` was set in production. Removed all hardcoded passwords, unconditionally blocked demo/test seeding when `NODE_ENV=production`, and restricted primary admin provisioning (`INITIAL_ADMIN_PASSWORD`) strictly to initial missing-admin creation without overwriting existing admins. | Fixed |
| Retired Rider Role Authentication & Admin Support Reset Protection | High | `src/server/auth.ts`, `server.ts` | Legacy `rider` records in Firestore could still authenticate or use prior tokens, and `POST /api/admin/reset-user-password` could match an admin account by phone. Blocked retired `rider` accounts across login, password-reset request, and `requireAuth` (`403`), and protected `admin` accounts from support resets (`403`). | Fixed |
| JWT Algorithm Pinning & Complete Logout Cookie Cleanup | Medium | `src/server/auth.ts`, `server.ts` | `jwt.sign` / `jwt.verify` omitted explicit `HS256` algorithm pinning, and logout cleared only `token`. Pinned `HS256` on sign and verify, expanded insecure default secret checks, and cleared `token`, `fmp_supermart_token`, and `fmp_token` on logout. | Fixed |
| Sensitive Legacy Data File on Disk | High | `data/fmp_db_state.json` | Unused JSON snapshot from archived `src/server/db.ts.archived` still held 87 user records (passwords hashed with bcrypt, phone numbers, emails, addresses) and 117 historical orders. Replaced file contents with an empty schema skeleton and added an automated regression check. | Fixed |
| Permissive Fallback CORS & Missing Cookie CSRF Check When `ALLOWED_ORIGINS` Is Unset | High | `server.ts` | Cross-origin requests in production succeeded whenever `ALLOWED_ORIGINS` was blank, and cookie-authenticated mutating routes skipped origin validation in that state. Updated CORS and CSRF middleware to strictly require `ALLOWED_ORIGINS` or exact dynamic same-origin matching (`Host` / `X-Forwarded-Host`) in production and return JSON `403` responses. | Fixed |
| Missing Endpoint Rate Limiting | High | `server.ts` | Login, registration, store onboarding, password reset requests, order creation, and OpenStreetMap proxy endpoints had no request-rate limits. Enabled `trust proxy = 1` and sliding-window IP rate limiters returning HTTP `429` JSON with `Retry-After`. | Fixed |
| Client Token Storage in `localStorage`/`sessionStorage` & Cookie Flags | High | `src/services/api.ts`, `src/App.tsx`, `server.ts` | Auth tokens were cached in Web Storage (`fmp_supermart_token`), exposing bearer tokens to script reads. Kept bearer tokens strictly in JS memory (purging legacy storage keys), relied on `HttpOnly` session cookies across reloads, and updated cookie helpers for proxied HTTPS (`x-forwarded-proto`) and `Partitioned` cookies. | Fixed |
| Unvalidated External Image URLs & Map Pin HTML Interpolation | Medium | `server.ts`, `src/components/OsmMapPicker.tsx` | `sanitizeImageValue` did not block loopback/private/link-local metadata URLs or URLs with embedded credentials, and `createPinIcon` inserted pin labels into HTML without escaping. Blocked private/metadata hosts and invalid URL schemes with `400` errors, and escaped HTML special characters in map pin labels. | Fixed |
| Verbose 500 Internal Errors & Missing Hardening Headers | Medium | `server.ts` | Unexpected 500 catch blocks returned raw internal `err.message` strings and omitted `Strict-Transport-Security`, `X-DNS-Prefetch-Control`, and `Permissions-Policy`. Added these headers and masked unexpected 500 responses in `NODE_ENV=production`. | Fixed |
| Stateless JWT Persisting After Explicit Logout | High | `src/server/auth.ts`, `src/server/firestoreDb.ts`, `server.ts` | Calling `POST /api/auth/logout` cleared cookies only; bearer JWTs remained valid until expiry. Added monotonic `token_version` (`tv` JWT claim) incremented on `POST /api/auth/logout` and password resets and checked in `requireAuth` (`401`). | Fixed |
| IPv4-Mapped IPv6 SSRF Host Validation Bypass | Medium | `server.ts` | `isDisallowedImageHost` did not decode WHATWG-normalized IPv4-mapped IPv6 addresses (`[::ffff:7f00:1]`, `[::ffff:a9fe:a9fe]`) or decimal/hex IP literals. Added octet extraction for dotted and hex-normalized IPv4-mapped IPv6, CGNAT `100.64.0.0/10`, `0.0.0.0/8`, multicast/reserved ranges, and integer/hex hosts. | Fixed |
| Unbounded Combined Store Media Payload & Shadowed Route | Medium | `server.ts` | Store onboarding/profile updates could combine `logo_url`, `banner_url`, and `photos[]` beyond Firestore's 1 MiB document ceiling, and an unreachable legacy `PUT /api/admin/settings/delivery` handler remained below the `410 Gone` guard. Added deduplication + `assertTotalStoreMediaSize` (850 KB cap) and removed the shadowed handler. | Fixed |
| Overbroad Error Suppression, Duplicate Manifest & `alert()` Fallback | Low | `index.html`, `src/components/PWAInstallButton.tsx` | `index.html` matched any filename containing `vite` in error listeners and declared both `/manifest.webmanifest` and `/manifest.json`, while `PWAInstallButton` used `alert()` on unsupported browsers. Scoped listeners strictly to `@vite/client`/`vite-hmr`, kept single `/manifest.webmanifest` link, and replaced `alert()` with an accessible inline modal. | Fixed |

---

## 3. Dependency Security Check (`bun audit`)

A read-only `bun audit` scan against `bun.lock` flagged **4 transitive advisories** inside upstream dependencies (`@grpc/grpc-js` via `firebase` / `firebase-admin`, and `glob` / `minimatch` via `vite-plugin-pwa` / `firebase-admin`). No custom package code introduces these advisories, and `vite-plugin-pwa` runs strictly during build time (`vite build`). Track upstream releases of `firebase`, `firebase-admin`, and `vite-plugin-pwa` when major updates become compatible.

---

## 4. Production Architectural Requirement (Firestore Admin SDK)

`firestore.rules` correctly denies browser-side writes across every collection. However, `src/server/firestoreDb.ts` currently uses the `firebase` Web Client SDK instead of server service-account credentials (`firebase-admin/firestore`). Before deploying strict zero-trust `firestore.rules` to production Firebase, confirm user-owned GCP project, billing, and `roles/datastore.user` IAM configuration, then migrate `src/server/firestoreDb.ts` to `firebase-admin/firestore` with server-side credentials. (Status: Documented in `DEPLOYMENT_GUIDE.md` — **Follow-up required before deploying `firestore.rules` publicly**.)

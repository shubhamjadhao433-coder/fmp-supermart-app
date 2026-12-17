# S Kirana Security Specification

## 1. Architecture & Trust Boundaries
- **Business Model**: Single Dark-Store Grocery & Kirana Delivery Application (`Customer`, `Admin`, and `Delivery Boy / Rider` only). Multi-store marketplace, `store_owner`, and `staff` roles are prohibited.
- **Database Access Model**: Application reads, writes, and atomic Firestore transactions flow through the Express API (`server.ts` -> `src/server/firestoreDb.ts`). Direct browser writes are blocked in `firestore.rules`.
- **Firebase Admin SDK Status**: `src/server/firestoreDb.ts` currently uses the Firebase Web Client SDK (`firebase/firestore`) and custom `HS256` JWTs (`src/server/auth.ts`). Before deploying strict `allow read, write: if false` rules publicly, migrate `firestoreDb.ts` to `firebase-admin/firestore` using provisioned service-account credentials on a user-owned GCP project.

## 2. Role & Access Control Matrix

| Resource / Action | Public (Unauth) | Customer | Delivery Boy (Rider) | Admin |
|---|---|---|---|---|
| Catalog & Categories (`GET /api/products`, `GET /api/categories`) | Active only (no cost fields) | Active only (no cost fields) | Active only (no cost fields) | All via `/api/admin/products` |
| Delivery Fee Quote (`POST /api/delivery/calculate-fee`) | Allow (distance & Admin rules) | Allow | Allow | Allow |
| Register Customer (`POST /api/auth/register`) | Allow (`role` forced to `customer`; `admin`/`store_owner` -> `403`) | — | — | — |
| Manage Own Profile (`PUT /api/auth/profile`) | Deny (`401`) | Own profile only | Own profile only | Own profile only |
| Saved Addresses (`/api/addresses`) | Deny (`401`) | Own addresses only | Own addresses only | Own addresses only |
| Place COD Order (`POST /api/orders`) | Deny (`401`) | Allow | Allow (own customer orders) | Allow |
| View Orders (`GET /api/orders`, `GET /api/orders/:id`) | Deny (`401`) | Own orders only (`delivery_otp` visible here) | Assigned orders via `/api/rider/*` (OTP hidden) | All orders (OTP hidden) |
| Cancel Order (`POST /api/orders/:id/cancel`) | Deny (`401`) | Own pre-dispatch orders only | Deny (`403`) | Any non-terminal order |
| Rider Delivery Operations (`/api/rider/*`) | Deny (`401`) | Deny (`403`) | Assigned orders only (4-digit OTP, max 5 attempts) | Deny (`403`) |
| Admin Store Governance (`/api/admin/*`, `/api/suppliers`, `/api/purchase-orders*`, `POST/PUT/DELETE /api/products*`) | Deny (`401`) | Deny (`403`) | Deny (`403`) | Allow (support reset protects `admin` accounts -> `403`) |

## 3. Sensitive Fields & PII Protection
- `users.password_hash`: Stripped from all API responses.
- `orders.delivery_otp`: 4-digit CSPRNG code returned **only** to the owning customer (`GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders`), and stripped from all Admin and Rider responses.
- Wholesale cost & supplier fields (`purchase_cost`, `gross_margin`, `margin_percent`, `supplier_id`, `supplier_name`): Stripped from all public and customer responses.

## 4. Server-Derived Fields & Business Invariants
- `JWT_SECRET`: Required (`>= 32` chars) in production; ephemeral CSPRNG secret in non-production only.
- Session Revocation: `token_version` (`tv` claim) incremented on `POST /api/auth/logout` and password reset; tokens issued prior to `password_changed_at` or with stale `tv` fail `requireAuth` (`401`).
- Cart & Order Pricing: `subtotal`, `regular_subtotal`, `total_savings`, `delivery_fee`, `handling_fee`, and `total_amount` are calculated strictly server-side inside the Firestore transaction from active product & Admin delivery setting documents.
- **No Automatic Free Delivery**: `free_delivery_threshold` is removed; delivery fees depend exclusively on Admin-configured distance `slabs` or `per_km` settings and store delivery radius (`max_delivery_distance_km`).
- Cookie & CORS Hardening: Production CORS enforces `ALLOWED_ORIGINS` (or exact dynamic `Host` / `X-Forwarded-Host` match); cookies use `httpOnly`, proxy-aware `secure`, `sameSite`, and `Partitioned`.

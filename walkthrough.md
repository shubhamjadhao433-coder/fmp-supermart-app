# Security Summary

**Reviewed Areas**: Express API (`server.ts`, `src/server/*`), Firestore Repositories (`src/server/firestoreDb.ts`), React Frontend (`src/App.tsx`, `src/components/*`, `src/services/api.ts`), Security Rules (`firestore.rules`), and Automated Tests (`src/test/runTests.ts`).  
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Free-Delivery Threshold (`₹499`) | `src/server/firestoreDb.ts`, `server.ts`, `src/types.ts`, `src/components/AdminDashboard.tsx`, `src/components/CustomerApp.tsx` | 2060 | A hardcoded `free_delivery_threshold` (`499`) overrode Admin distance slabs / per-KM rates automatically whenever order subtotal reached ₹499, and appeared in Admin/Customer UI. | High | Fixed | Removed `free_delivery_threshold` across shared types, Firestore normalization/pricing, Admin Delivery Settings UI, and Customer UI so delivery charges always match Admin settings. |
| Legacy Multi-Store Role & Helper Remnants | `src/server/firestoreDb.ts`, `src/server/auth.ts`, `server.ts` | 48 | Unused `'store_owner'` union values, `storeAdjustStock`, `listInventoryLogsForStore`, and `'Pay at Store'` / `pickup_code` fields lingered in repository types and helpers. | Medium | Fixed | Restricted user and cancellation roles strictly to `'customer' \| 'admin' \| 'rider'` and removed dead multi-store/pickup helpers. |
| Hardcoded Seed Credentials & Production Seeding | `src/server/firestoreDb.ts`, `.env.example` | 2690 | Startup seeding required strict gating so demo accounts or default credentials could never populate a production database. | Critical | Fixed | Removed hardcoded password fallbacks, blocked demo/test seeding unconditionally when `NODE_ENV=production`, and gated initial admin creation via `INITIAL_ADMIN_PASSWORD` only when missing. |
| Admin Support Password Reset Protection | `server.ts` | 1091 | Support password reset queries needed strict exclusion of `admin` accounts so support workflows could never overwrite admin credentials. | High | Fixed | Filtered admin accounts out of support password-reset lookups and returned HTTP `403` whenever an admin phone is targeted. |
| JWT Algorithm Pinning & Post-Logout Revocation | `src/server/auth.ts`, `src/server/firestoreDb.ts`, `server.ts` | 64 | Copied `Authorization: Bearer` tokens could persist after explicit logout without server-side version validation, and `jwt` needed explicit `HS256` pinning. | High | Fixed | Pinned `HS256` on sign/verify, added monotonic `token_version` (`tv` claim) incremented on `POST /api/auth/logout` and password resets, and cleared auth cookies on logout. |
| Legacy Account Snapshot | `data/fmp_db_state.json` | 1 | Unused JSON snapshot file on disk previously retained historical user and order data despite Firestore being the primary database. | High | Fixed | Sanitized `data/fmp_db_state.json` to an empty schema structure (`users: []`, `orders: []`) and added a test guard. |
| Production CORS, Cookie CSRF & Rate Limiting | `server.ts` | 109 | Cross-origin requests, cookie-authenticated mutations, and sensitive auth/order/location routes needed strict production origin validation and rate limits. | High | Fixed | Enforced `ALLOWED_ORIGINS` (or exact dynamic `Host` / `X-Forwarded-Host` fallback) in production (`403` JSON), enabled `trust proxy`, and added IP rate limiters (`429` + `Retry-After`). |
| Client Token Storage & Session Cookie Flags | `src/services/api.ts`, `server.ts` | 25 | Auth tokens needed memory-only storage on client scripts while relying on `HttpOnly` proxy-aware cookies across browser refreshes. | High | Fixed | Kept bearer tokens solely in JS memory, purged legacy storage keys, and configured proxy-aware `HttpOnly; Secure; SameSite=None; Partitioned` cookies. |
| IPv4-Mapped IPv6 SSRF & Map Pin HTML | `server.ts`, `src/components/OsmMapPicker.tsx` | 217 | Image URL filtering needed IPv4-mapped IPv6 (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`), CGNAT, and SVG rejection, while Leaflet pin labels needed HTML escaping. | Medium | Fixed | Added dotted/hex IPv4-mapped IPv6 host checks, SVG rejection (`400`), and `escapePinHtml()` sanitization on map pin labels. |
| 4-Digit Delivery OTP Privacy & Lockout | `server.ts`, `src/server/firestoreDb.ts` | 1890 | Rider and Admin endpoints must never view customer delivery OTPs, and verification must stop brute-force guessing. | High | Fixed | Stripped `delivery_otp` from Admin and Rider API payloads, exposed it solely to the owning customer, and locked verification after 5 wrong attempts. |
| Concurrent Stock Overselling & Failed Order Rollback | `src/server/firestoreDb.ts` | 1245 | High-concurrency checkouts or multi-item failures must never oversell inventory or deduct partial stock on rejected orders. | High | Fixed | Executed stock reads, slab pricing, slot bookings, and deductions atomically inside Firestore `runTransaction` so any insufficient stock aborts all writes. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Signing Key & Session Invalidation | `src/server/auth.ts` | Requires `JWT_SECRET` (`32+` chars) in production, pins `HS256`, enforces `token_version` (`tv`), and invalidates tokens issued prior to `password_changed_at`. |
| Three-Role Isolation (`customer`, `admin`, `rider`) | `server.ts`, `src/server/auth.ts` | Loads authoritative user from Firestore on every protected call, rejects spoofed registration roles (`403`), blocks cross-role and cross-customer access (`403`), and confirms removed marketplace endpoints return `404`. |
| Server-Side Pricing & Atomic Inventory | `src/server/firestoreDb.ts`, `server.ts` | Computes slab prices, Admin-configured delivery fees (with zero free threshold), handling fee, and COD totals inside Firestore transactions, ignoring forged client pricing fields. |
| Firebase Admin SDK Prerequisite | `src/server/firestoreDb.ts`, `firestore.rules` | `firestore.rules` restricts direct client writes (`allow write: if false`). Migration of `src/server/firestoreDb.ts` from Firebase Web Client SDK to `firebase-admin/firestore` with service-account IAM credentials is required before public production launch once GCP project ownership is confirmed. |

---

## PoC Verification

### Forged Client Delivery Fee & Subtotal Threshold Override on Checkout
#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Side Price Manipulation & Hardcoded Delivery Threshold |
| Impact | High |
| Affected Files | `src/server/firestoreDb.ts` (`calculateTieredDeliveryFee`), `server.ts` (`POST /api/orders`, `POST /api/delivery/calculate-fee`) |
| Test Scenario | Configure Admin distance slab `0-2 km -> ₹15` and submit `POST /api/orders` with subtotal `₹640` (`>= ₹499`) alongside forged `delivery_fee: 0` and `total_amount: 1`. |

#### How It Was Fixed
Removed `free_delivery_threshold` from `DeliverySettingsDoc`, `calculateTieredDeliveryFee`, and `POST /api/delivery/calculate-fee`. Inside `ordersRepo.createTransactional`, the server resolves product prices and Admin delivery settings directly from Firestore and computes `delivery_fee` purely from distance (`calculateTieredDeliveryFee`) while ignoring client-supplied `delivery_fee` or `total_amount`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated customer posts `{ items: [{ product_id, quantity: 2 }], delivery_fee: 0, total_amount: 1 }` (`subtotal = ₹640`) to `POST /api/orders`. | Request enters order checkout handler in `server.ts`. |
| 2 | Server calls `settingsRepo.getDeliverySettings()` and `calculateTieredDeliveryFee(distanceKm, deliverySettings)` without checking subtotal thresholds. | Distance within `0–2 km` resolves to Admin slab `₹15`. |
| 3 | Firestore transaction persists `subtotal: 640`, `delivery_fee: 15`, `handling_fee: 5`, `tip_amount: 10`, `total_amount: 670`. | **Handled Safely** — client `delivery_fee: 0` and `total_amount: 1` are ignored; no automatic free delivery is granted at `₹499+`. |

#### Conclusion
**Fix Verified** — Admin-configured delivery charges apply consistently across all order values and cannot be bypassed via subtotal thresholds or forged payload totals.

---

### Concurrent Overselling & Partial Multi-Item Failure Rollback
#### Summary
| Field | Value |
|---|---|
| Issue Type | Inventory Race Condition & Partial Stock Deduction |
| Impact | High |
| Affected File | `src/server/firestoreDb.ts` (`ordersRepo.createTransactional`) |
| Test Scenario | (a) Submit a multi-item order with Item A (`qty: 3`, stock `5`) and Item B (`qty: 8`, stock `5`); (b) Submit 2 simultaneous orders of `4` units each (`8` total) against stock `5`, and 3 simultaneous orders of `2` units each (`6` total) against stock `5`. |

#### How It Was Fixed
All product reads, stock checks (`Number(prodData.stock) < qty`), and stock decrements execute within a single Firestore `runTransaction` block, ensuring conflicting concurrent writes retry safely and any insufficient-stock error aborts all writes atomically.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Multi-item checkout validates Item A (`3 <= 5`) and reaches Item B (`8 > 5`) inside `runTransaction`. | Transaction throws `400` insufficient-stock error before commit. |
| 2 | Firestore aborts the uncommitted transaction write set (`Item A` and `Item B`). | Both items remain untouched at stock `5`. |
| 3 | Parallel requests (`Promise.all`) race on stock `5`; Firestore optimistic concurrency serializes commits and rejects losing requests when remaining stock drops below requested quantity. | **Handled Safely** — exactly 1 win (`4` units, `1` left) in the `4+4` race and 2 wins (`4` units, `1` left) in the `2+2+2` race, zero negative stock. |

#### Conclusion
**Fix Verified** — Concurrent orders cannot oversell limited dark-store inventory and failed checkouts leave stock untouched.

---

### Delivery OTP Privacy, Brute-Force Lockout & Support Reset Isolation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Verification Code Leakage, Brute-Force Verification & Support Reset Abuse |
| Impact | High |
| Affected Files | `server.ts` (`GET /api/orders`, `GET /api/rider/assigned-orders`, `POST /api/rider/orders/:id/verify-otp-deliver`, `POST /api/admin/reset-user-password`) |
| Test Scenario | (a) Inspect `delivery_otp` visibility across Customer, Rider, and Admin views and send 6 OTP attempts (5 wrong + 1 valid); (b) Attempt `POST /api/admin/reset-user-password` targeting an active `admin` phone number. |

#### How It Was Fixed
Order serializers return `delivery_otp` exclusively when `req.user.id === order.customer_id` and `req.user.role === 'customer'`. OTP verification tracks failed attempts atomically and locks at 5 attempts. Support password resets filter out `admin` accounts and return `403`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Admin dispatches order with Rider assigned; Rider queries `/api/rider/assigned-orders` while Customer queries `/api/orders/:id`. | Rider receives `delivery_otp: undefined`; Customer receives the 4-digit OTP. |
| 2 | Rider submits 5 incorrect OTPs followed by the valid OTP on the 6th request. | First 5 fail (`400`), 6th stays locked (`400`). |
| 3 | Caller posts Admin's phone to `POST /api/admin/reset-user-password`. | Handler detects `admin` account and returns `403 Forbidden`. |

#### Conclusion
**Fix Verified** — Customer OTP privacy, brute-force attempt caps, and admin account integrity are enforced server-side.

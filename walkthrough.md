# Security Summary

**Reviewed Files**: 19  
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Seed Credentials & Production Seeding | `src/server/firestoreDb.ts`, `.env.example` | 2466 | Database startup contained hardcoded fallback passwords and could seed sample users if `ALLOW_INSECURE_SEED_DEFAULTS=true` was left enabled in production. | Critical | Fixed | Removed all hardcoded passwords from `firestoreDb.ts`, blocked demo/test seeding unconditionally when `NODE_ENV=production`, and restricted initial admin creation to `INITIAL_ADMIN_PASSWORD` only when missing. |
| Retired Rider Role Authentication | `src/server/auth.ts`, `server.ts` | 106, 513 | Legacy `rider` records in Firestore could still authenticate on login, request password resets, or present older tokens in `requireAuth`. | High | Fixed | Blocked `rider` accounts at login, password reset request, and inside `requireAuth` (`403 Forbidden`), preserving existing database documents untouched. |
| Admin Password Reset Overwrite Risk | `server.ts` | 1018 | `POST /api/admin/reset-user-password` looked up any user by phone number without filtering out admin accounts. | High | Fixed | Filtered out `admin` and `rider` records from the support password-reset query and returned `403` when targeting an admin account. |
| JWT Algorithm Pinning & Cookie Cleanup | `src/server/auth.ts`, `server.ts` | 64, 93 | JWT verification did not explicitly pin `HS256`, and logout cleared only `token` while legacy `fmp_supermart_token`/`fmp_token` cookie names were also accepted. | Medium | Fixed | Pinned `{ algorithm: 'HS256' }` on `jwt.sign` and `{ algorithms: ['HS256'] }` on `jwt.verify`, expanded weak JWT secret blocklist, and cleared all auth cookie names on logout. |
| Legacy Account Snapshot | `data/fmp_db_state.json` | 1 | An unused JSON snapshot from an older file store remained on disk with customer phone numbers, addresses, order history, and hashed passwords. | High | Fixed | Replaced the file with an empty schema skeleton containing zero user or order records and added an automated test check. |
| Production Cross-Origin & Cookie CSRF Controls | `server.ts` | 168 | When `ALLOWED_ORIGINS` was left empty in production, cross-origin requests and cookie-authenticated state-changing calls were not restricted to the app's own origin. | High | Fixed | Enforced `ALLOWED_ORIGINS` or exact same-origin (`Host` / `X-Forwarded-Host`) checks in production and returned structured JSON `403` rejections. |
| Missing Request Rate Limiting | `server.ts` | 109 | Authentication, store registration, password reset requests, checkout creation, and location search endpoints allowed unlimited repeated requests from a single IP. | High | Fixed | Configured `trust proxy` and added sliding-window IP rate limiters returning HTTP `429` with `Retry-After` headers. |
| Browser Token Storage & Session Cookie Attributes | `src/services/api.ts`, `server.ts` | 25, 93 | Auth tokens were saved into `localStorage` and `sessionStorage`, and auth cookies lacked `x-forwarded-proto` HTTPS detection and `Partitioned` attributes. | High | Fixed | Kept bearer tokens strictly in JavaScript memory while purging legacy Web Storage keys, relying on `HttpOnly` cookies across reloads with proxy-aware `Secure; SameSite=None; Partitioned` flags. |
| Unsafe External Image URLs & Map Pin HTML | `server.ts`, `src/components/OsmMapPicker.tsx` | 217, 36 | Image URL filtering did not block private/loopback/metadata network hosts or unsafe schemes, and Leaflet map pin labels were placed inside an HTML string without escaping. | Medium | Fixed | Added URL parsing to block internal/private/loopback/metadata hosts, credentials, and disallowed schemes with HTTP `400`, and HTML-escaped map pin labels before rendering. |
| Verbose Error Responses & Security Headers | `server.ts` | 163 | Production 500 error handlers forwarded raw internal error text and omitted `Strict-Transport-Security`, `X-DNS-Prefetch-Control`, and `Permissions-Policy`. | Medium | Fixed | Masked unexpected 500 error details in production using `safeServerError()` and added baseline security headers. |
| Post-Logout Bearer Token Reuse | `src/server/auth.ts`, `src/server/firestoreDb.ts`, `server.ts` | 88, 129, 844 | Explicit logout cleared cookies only, leaving copied `Authorization: Bearer` tokens valid until expiration. | High | Fixed | Added monotonic `token_version` (`tv` claim) incremented on `POST /api/auth/logout` and password reset and verified inside `requireAuth`. |
| IPv4-Mapped IPv6 Image SSRF Bypass | `server.ts` | 405 | Host validator blocked plain `127.0.0.1` / `169.254.*` but missed WHATWG URL-normalized `::ffff:7f00:1` and `::ffff:a9fe:a9fe` forms. | Medium | Fixed | Added `isDisallowedIpv4Octets` parsing both dotted and hex-normalized IPv4-mapped IPv6 forms, CGNAT, `0.0.0.0/8`, and numeric hosts. |
| Store Combined Media Limit & Dead Route Cleanup | `server.ts` | 486, 501 | Combined store logo/banner/photos had no aggregate document budget, and a shadowed legacy `PUT /api/admin/settings/delivery` handler sat below `410 Gone`. | Medium | Fixed | Deduplicated `photos[]`, enforced 850 KB combined media cap (`assertTotalStoreMediaSize`), and removed the shadowed handler. |
| Broad `window.error` Filter & `alert()` Fallback | `index.html`, `src/components/PWAInstallButton.tsx` | 22, 24 | Global error filter matched any path containing `vite`, `<head>` had two manifest links, and unsupported browsers fell back to `alert()`. | Low | Fixed | Scoped listeners strictly to `@vite/client`/`vite-hmr` HMR errors, deduplicated manifest link, and added an inline desktop/Android install guide modal. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Signing Key & Session Invalidation | `src/server/auth.ts` | Requires a strong `JWT_SECRET` (32+ chars) in production, pins `HS256`, rejects `rider` roles, validates monotonic `token_version` (`tv`) on every request, and rejects tokens issued prior to any password reset (`password_changed_at`). |
| Role & Store Ownership Isolation | `server.ts`, `src/server/firestoreDb.ts` | Verifies authenticated user identity from Firestore on every protected route, enforces explicit fail-closed role checks (`customer`, `store_owner`, `admin`), scopes store-owner updates to their own `store_id`, and uses parameterized Firestore queries (`where`/`in`/`orderBy`/`limit`) rather than full-collection scans. |
| Server-Side Pricing & Order Invariants | `server.ts`, `src/server/firestoreDb.ts` | Computes item prices, savings, store delivery fees, free pickup charges (`0`), stock/availability checks (`is_active !== false && stock > 0`), and 6-digit pickup verification codes inside atomic Firestore transactions. |
| Retired Central Warehouse & Rider Routes | `server.ts` | Permanently blocks legacy warehouse stock, rider, supplier, and fee calculation endpoints with `410 Gone`. |
| Production Static Asset & SEO Routes | `server.ts` | Dynamically resolves built frontend assets (`dist/index.html`) and PWA assets (`public/`) when running bundled `dist/server.js`, and serves crawler-safe `/robots.txt` (disallowing `/api/` and `/admin`) and `/sitemap.xml`. |
| Direct Database Rules Model | `firestore.rules` | Denies direct browser writes to all collections (`allow write: if false`). *(Follow-up: confirm user-owned Google Cloud IAM & billing setup before migrating `src/server/firestoreDb.ts` from Firebase Web SDK to `firebase-admin/firestore` and deploying strict rules publicly.)* |

---

## PoC Verification

### Unsafe External Image URLs on Store Product Creation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Internal Network / Unsafe URL Scheme Acceptance |
| Impact | Medium |
| Affected File | `server.ts:217` (`sanitizeImageValue`) |
| Test Scenario | Send `POST /api/store-owner/products` with `image_url: "http://169.254.169.254/latest/meta-data/"`, `"http://127.0.0.1:3000/api/admin/stats"`, `"http://localhost:8080/secret.png"`, and `"javascript:alert(1)"`. |

#### How It Was Fixed
`sanitizeImageValue` validates image strings before persistence: inline images must match an explicit JPEG/PNG/WebP data-URI pattern under size limits, and remote URLs are parsed with `new URL()` to ensure only `http:` or `https:` schemes without embedded credentials are permitted and that loopback, private IPv4/IPv6 ranges, link-local metadata hosts (`169.254.*`), and `.local`/`.internal` hostnames are rejected with an explicit error.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated store-owner request enters `POST /api/store-owner/products` with `image_url: "http://169.254.169.254/latest/meta-data/"`. | Request reaches `sanitizeImageValue(image_url)`. |
| 2 | `sanitizeImageValue` parses the URL and checks `isDisallowedImageHost("169.254.169.254")`. | Matches link-local range (`a === 169 && b === 254`) and throws `'Image URL host is not allowed.'`. |
| 3 | Route catch block intercepts the validation error. | **Handled Safely** — returns HTTP `400` without storing or fetching the URL (verified in Test 50). |

#### Conclusion
**Fix Verified** - Unsafe URL schemes and internal/metadata hosts are rejected at validation time with HTTP `400` before reaching product or store documents.

---

### Unescaped Map Pin Label Rendering
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unescaped HTML Interpolation |
| Impact | Medium |
| Affected File | `src/components/OsmMapPicker.tsx:45` (`createPinIcon`) |
| Test Scenario | Pass a store name containing `<img src=x onerror=alert(1)>` as `pinLabel` or `warehouseLabel` into `OsmMapPicker`. |

#### How It Was Fixed
Added `escapePinHtml()` to encode `&`, `<`, `>`, `"`, and `'` as HTML entities before interpolating the label into the Leaflet `divIcon` markup string.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Store or map label containing `<img src=x onerror=alert(1)>` is passed to `createPinIcon(color, label)` (`src/components/OsmMapPicker.tsx:45`). | Input enters pin icon builder. |
| 2 | `escapePinHtml(label)` converts `<` to `&lt;`, `>` to `&gt;`, and quotes to entities (`src/components/OsmMapPicker.tsx:36`). | Markup characters are neutralized as inert text. |
| 3 | Leaflet inserts the icon markup into the map overlay (`src/components/OsmMapPicker.tsx:60`). | **Handled Safely** — the label displays literally as plain text with zero script execution. |

#### Conclusion
**Fix Verified** - HTML metacharacters in map pin labels are escaped before DOM insertion, preventing injected markup from executing.

---

### Unthrottled Password Reset & Auth Endpoint Flooding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Request Rate Limiting |
| Impact | High |
| Affected File | `server.ts:109` (`createRateLimiter`) |
| Test Scenario | Send 8 rapid `POST /api/auth/forgot-password-request` requests from the same client IP within 15 minutes. |

#### How It Was Fixed
Enabled `app.set('trust proxy', 1)` and attached sliding-window IP rate limiters to login, registration, store onboarding, password reset requests, order placement, and location lookup routes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Consecutive requests arrive at `POST /api/auth/forgot-password-request` through `forgotPasswordLimiter`. | Limiter records timestamps per client IP. |
| 2 | On the 7th request within 15 minutes (`recent.length >= 6`), the limiter computes remaining window time (`Retry-After`). | Exceeds threshold and skips route handler. |
| 3 | Limiter sends JSON error response. | **Handled Safely** — returns HTTP `429` with `Retry-After` header (verified in Test 50). |

#### Conclusion
**Fix Verified** - Repeated bursts from a single IP are throttled with HTTP `429` and a `Retry-After` header before touching database or external API resources.

---

### Admin Account Protection & Retired Role Blocking
#### Summary
| Field | Value |
|---|---|
| Issue Type | Support Password-Reset Abuse & Legacy Retired Role Access |
| Impact | High |
| Affected Files | `server.ts` (`POST /api/admin/reset-user-password`), `src/server/auth.ts` (`requireAuth`) |
| Test Scenario | (a) Call `POST /api/admin/reset-user-password` targeting primary admin phone `9699925206` with an admin token; (b) Call `/api/auth/me` or `/api/orders` using a signed JWT for the retired `rider` record (`id: 2`). |

#### How It Was Fixed
1. `POST /api/admin/reset-user-password` now filters out `admin` and `rider` roles (`targetUsers`), returning `403` when an admin account is targeted so support resets can never overwrite super-admin credentials.
2. `requireAuth` (`src/server/auth.ts`), `POST /api/auth/login`, and `POST /api/auth/forgot-password-request` explicitly reject `rider` records with HTTP `403` (`Platform delivery rider accounts have been retired.`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/admin/reset-user-password` queries `usersRepo.findAllByPhone('9699925206')` and filters out `admin` and `rider` roles. | No customer/store-owner target matches while an `admin` account exists. |
| 2 | Route checks whether the phone belongs to an `admin` account and returns HTTP `403`. | Primary admin `password_hash` remains untouched (verified in Test 55). |
| 3 | Signed JWT for legacy `rider` record enters `requireAuth`, passes `HS256` signature verification, and loads `user` from Firestore. | `if (user.role === 'rider')` immediately blocks request with HTTP `403` (verified in Test 55). |

#### Conclusion
**Fix Verified** - Admin accounts cannot be overwritten through support password reset flows, and legacy retired rider accounts are blocked across login and authenticated API routes without deleting historical database records.

---

### Post-Logout JWT Reuse & IPv4-Mapped IPv6 SSRF Hardening
#### Summary
| Field | Value |
|---|---|
| Issue Type | Stale Session Reuse After Logout & URL Host Parsing Normalization Bypass |
| Impact | High / Medium |
| Affected Files | `src/server/auth.ts`, `server.ts`, `src/server/firestoreDb.ts` |
| Test Scenario | (a) Register/login, call `POST /api/auth/logout`, then replay the previous Bearer JWT against `GET /api/auth/me`; (b) Send `PUT /api/store-owner/products/:id` with `image_url: "http://[::ffff:127.0.0.1]/x.png"` and `"http://[::ffff:169.254.169.254]/x.png"`. |

#### How It Was Fixed
1. `generateToken` embeds the user's current `token_version` (`tv`), `POST /api/auth/logout` increments `token_version` in Firestore (`usersRepo.update`), and `requireAuth` rejects any JWT whose `tv` does not match `user.token_version` with `401`.
2. `isDisallowedImageHost` extracts both dotted and WHATWG-normalized hex IPv4-mapped IPv6 (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`) octets and blocks loopback, private, link-local, CGNAT, and `0.0.0.0/8` ranges with `400`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/auth/logout` extracts the Bearer/cookie token, resolves `userId`, and increments `token_version` in Firestore (`server.ts:844`). | Prior `tv: 0` tokens are invalidated server-side. |
| 2 | Subsequent `GET /api/auth/me` with the old token enters `requireAuth`, checks `decoded.tv !== currentVersion`, and returns HTTP `401` (`src/server/auth.ts:130`). | **Handled Safely** — replayed token rejected immediately (verified in Test 54). |
| 3 | `PUT /api/store-owner/products/:id` parses `http://[::ffff:169.254.169.254]/x.png` (`[::ffff:a9fe:a9fe]`), extracts octets `[169, 254, 169, 254]`, and rejects with HTTP `400` (`server.ts:405`). | **Handled Safely** — normalized IPv6 metadata host blocked before persistence (verified in Test 53). |

#### Conclusion
**Fix Verified** - Logged-out sessions are invalidated server-side immediately, and normalized IPv4-mapped IPv6 SSRF payloads are rejected cleanly with HTTP `400`.

import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import {
  firestoreDb,
  seedFirestoreIfEmpty,
  usersRepo,
  categoriesRepo,
  productsRepo,
  ordersRepo,
  settingsRepo,
  notificationsRepo,
  favoritesRepo,
  reviewsRepo,
  auditLogsRepo,
  passwordResetsRepo,
  complaintsRepo,
  addressesRepo,
  suppliersRepo,
  purchaseOrdersRepo,
  codReconciliationsRepo,
  deliverySlotsRepo,
  calculateTieredDeliveryFee,
  DeliverySlab,
  UserDoc,
  ProductDoc,
  OrderDoc,
  DeliverySlotDoc,
  storeImagesRepo,
  sanitizeProductForCustomer
} from './src/server/firestoreDb.ts';
import {
  requireAuth,
  requireRole,
  generateToken,
  logAudit,
  generateDeliveryOTP,
  extractAuthToken,
  verifyTokenUserId,
  AuthenticatedRequest
} from './src/server/auth.ts';
import {
  calculateRoadDistanceKm,
  isValidCoordinate
} from './src/server/deliveryDistance.ts';
import {
  searchOsmLocationsDetailed,
  reverseGeocodeOsm,
  LocationServiceUnavailableError
} from './src/server/osmGeocoding.ts';
import {
  normalizeProductType,
  validateAdminPriceSlabs,
  resolveProductQuantityPricing
} from './src/shared/quantityPricing.ts';
import { collection, getDocs, query, where } from 'firebase/firestore';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.NODE_ENV === 'production' && process.env.PORT ? Number(process.env.PORT) : 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(o => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function isValidHostnameHeader(rawHost: string): boolean {
  if (!rawHost || rawHost.length > 253) return false;
  if (/[\s/@\\<>'"]/.test(rawHost)) return false;
  return /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) && !rawHost.startsWith('.') && !rawHost.startsWith('-');
}

function getConfiguredBaseOrigins(): string[] {
  const configured: string[] = [];
  if (process.env.APP_URL) {
    try {
      configured.push(new URL(process.env.APP_URL.trim()).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (process.env.VERCEL_URL && isValidHostnameHeader(process.env.VERCEL_URL.trim())) {
    configured.push(`https://${process.env.VERCEL_URL.trim()}`);
  }
  return configured;
}

function getRequestExpectedOrigins(req: Request): string[] {
  const origins = new Set<string>(getConfiguredBaseOrigins());
  const directHost = String(req.headers.host || '').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const candidateHosts = [directHost, forwardedHost].filter(h => isValidHostnameHeader(h));

  for (const resolvedHost of candidateHosts) {
    const hostnameOnly = resolvedHost.split(':')[0].toLowerCase();
    const isLocalHost = hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1';
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim().toLowerCase();
    const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';

    if (IS_PRODUCTION && !isLocalHost) {
      origins.add(`https://${resolvedHost}`);
    } else {
      origins.add(`${proto}://${resolvedHost}`);
      origins.add(`https://${resolvedHost}`);
      origins.add(`http://${resolvedHost}`);
    }
  }
  return Array.from(origins);
}

function parsePositiveIntId(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isSafeInteger(val) && val > 0 ? val : null;
  }
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return IS_PRODUCTION || req.secure || forwardedProto === 'https';
}

function getAuthCookieOptions(req: Request, includeMaxAge: boolean) {
  const secureCtx = isHttpsRequest(req);
  return {
    httpOnly: true,
    secure: secureCtx,
    sameSite: (secureCtx ? 'none' : 'lax') as 'none' | 'lax',
    ...(secureCtx ? { partitioned: true } : {}),
    path: '/',
    ...(includeMaxAge ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {})
  };
}

function setAuthCookie(req: Request, res: Response, token: string): void {
  res.cookie('token', token, getAuthCookieOptions(req, true));
}

function clearAuthCookie(req: Request, res: Response): void {
  const opts = getAuthCookieOptions(req, false);
  res.clearCookie('token', opts);
  res.clearCookie('s_kirana_token', opts);
  res.clearCookie('fmp_supermart_token', opts);
  res.clearCookie('fmp_token', opts);
}

function getClientIp(req: Request): string {
  return req.ip || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
}

function createRateLimiter(scope: string, maxRequests: number, windowMs: number, message: string) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${scope}:${getClientIp(req)}`;
    const recent = (hits.get(key) || []).filter(ts => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, list] of hits.entries()) {
        if (list.every(ts => now - ts >= windowMs)) hits.delete(k);
      }
    }
    next();
  };
}

const authLoginLimiter = createRateLimiter(
  'auth_login',
  35,
  15 * 60 * 1000,
  'Too many login attempts from this IP. Please wait 15 minutes and try again.'
);
const authRegisterLimiter = createRateLimiter(
  'auth_register',
  25,
  15 * 60 * 1000,
  'Too many registration requests from this IP. Please try again later.'
);
const forgotPasswordLimiter = createRateLimiter(
  'forgot_password',
  6,
  15 * 60 * 1000,
  'Too many password reset requests. Please wait before trying again.'
);
const orderCreateLimiter = createRateLimiter(
  'order_create',
  60,
  15 * 60 * 1000,
  'Too many order submissions in a short window. Please wait a moment.'
);
const locationLookupLimiter = createRateLimiter(
  'location_lookup',
  90,
  15 * 60 * 1000,
  'Too many location searches. Please wait a moment before searching again.'
);

function safeServerError(err: any, fallback = 'An unexpected server error occurred. Please try again.'): string {
  if (IS_PRODUCTION) return fallback;
  return err?.message || fallback;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) {
    return next();
  }
  const expectedOrigins = allowedOrigins.length > 0 ? allowedOrigins : getRequestExpectedOrigins(req);
  if (!expectedOrigins.includes(origin)) {
    if (IS_PRODUCTION) {
      return res.status(403).json({ error: 'Origin not allowed by CORS' });
    }
    return next();
  }
  return cors({
    origin: expectedOrigins,
    credentials: true
  })(req, res, next);
});

// Baseline security headers & CSRF origin check for cookie-authenticated mutating requests
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (IS_PRODUCTION && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasCookie = Boolean(req.headers.cookie);
    if (!hasBearer && hasCookie) {
      const originHeader = String(req.headers.origin || req.headers.referer || '').trim();
      const expectedOrigins = allowedOrigins.length > 0 ? allowedOrigins : getRequestExpectedOrigins(req);
      const originAllowed = expectedOrigins.some(o => originHeader === o || originHeader.startsWith(`${o}/`));
      if (!originAllowed) {
        return res.status(403).json({ error: 'Cross-origin state-changing request blocked.' });
      }
    }
  }
  next();
});

app.use(express.json({ limit: '2mb' }));

// Serve public directory for PWA assets, manifest, and icons (works in dev tsx and bundled dist/server.js)
const publicDirPath =
  [
    path.resolve(__dirname, 'public'),
    path.resolve(process.cwd(), 'public'),
    path.resolve(__dirname, '..', 'public')
  ].find(p => fs.existsSync(p)) || path.resolve(__dirname, 'public');
const distDirPath =
  [
    path.resolve(__dirname, 'dist'),
    path.resolve(process.cwd(), 'dist'),
    __dirname
  ].find(p => fs.existsSync(path.resolve(p, 'index.html'))) || path.resolve(process.cwd(), 'dist');

app.get(['/manifest.json', '/manifest.webmanifest'], (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  const distWebManifest = path.resolve(distDirPath, 'manifest.webmanifest');
  if (IS_PRODUCTION && req.path === '/manifest.webmanifest' && fs.existsSync(distWebManifest)) {
    return res.sendFile(distWebManifest);
  }
  res.sendFile(path.resolve(publicDirPath, 'manifest.json'));
});
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Service-Worker-Allowed', '/');
  const distSw = path.resolve(distDirPath, 'sw.js');
  if (IS_PRODUCTION && fs.existsSync(distSw)) {
    return res.sendFile(distSw);
  }
  res.sendFile(path.resolve(publicDirPath, 'sw.js'));
});

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getBaseSiteUrl(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (process.env.VERCEL_URL && isValidHostnameHeader(process.env.VERCEL_URL.trim())) {
    return `https://${process.env.VERCEL_URL.trim()}`;
  }
  const directHost = String(req.headers.host || '').split(',')[0].trim();
  const safeHost = isValidHostnameHeader(directHost) ? directHost : 'localhost:3000';
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'http' && !IS_PRODUCTION ? 'http' : 'https';
  return `${proto}://${safeHost}`.replace(/\/+$/, '');
}

app.get('/robots.txt', (req: Request, res: Response) => {
  const baseUrl = getBaseSiteUrl(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /admin',
      `Sitemap: ${baseUrl}/sitemap.xml`,
      ''
    ].join('\n')
  );
});

app.get('/sitemap.xml', async (req: Request, res: Response) => {
  try {
    const baseUrl = getBaseSiteUrl(req);
    const categories = await categoriesRepo.list().catch(() => []);
    const nowIso = new Date().toISOString();
    const urls: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
      { loc: `${baseUrl}/`, lastmod: nowIso, changefreq: 'daily', priority: '1.0' }
    ];
    for (const cat of categories) {
      if (cat.slug) {
        urls.push({
          loc: `${baseUrl}/?category=${encodeURIComponent(cat.slug)}`,
          lastmod: nowIso,
          changefreq: 'weekly',
          priority: '0.7'
        });
      }
    }
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls.map(
        u =>
          `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      ),
      '</urlset>'
    ].join('\n');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  } catch {
    res.status(500).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Unable to generate sitemap');
  }
});

app.use(express.static(publicDirPath));

// Initialize Firestore collections & default seeds (concurrency-safe on cold starts)
let dbInitialized = false;
let dbInitPromise: Promise<void> | null = null;
async function ensureDb() {
  if (dbInitialized) return;
  if (!dbInitPromise) {
    dbInitPromise = seedFirestoreIfEmpty()
      .then(() => {
        dbInitialized = true;
      })
      .catch(err => {
        dbInitPromise = null;
        throw err;
      });
  }
  await dbInitPromise;
}

// Ensure DB is ready on API and sitemap requests (avoids blocking static assets)
app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api/') && req.path !== '/sitemap.xml') {
    return next();
  }
  try {
    await ensureDb();
  } catch (err: any) {
    console.warn('[Firestore] Initialization notice:', err?.message || err);
  }
  next();
});

// ----------------------------------------------------
// Health Check Endpoint (Pure Firestore Single Source of Truth)
// ----------------------------------------------------
app.get('/api/health', async (req: Request, res: Response) => {
  try {
    const [userCount, deliverySettings] = await Promise.all([
      usersRepo.count(),
      settingsRepo.getDeliverySettings()
    ]);

    res.json({
      status: 'healthy',
      app: 'S Kirana',
      coverage: 'Local Grocery & Daily Essentials Delivery',
      timestamp: new Date().toISOString(),
      database: {
        healthy: true,
        type: 'Firebase Firestore (Single Source of Truth)',
        is_external: true,
        configured_source: 'firebase-applet-config.json',
        masked_host: 'firestore.googleapis.com',
        users_count: userCount,
        serverless_safe: true,
        warning: null
      },
      businessRules: {
        deliveryFeeModel: deliverySettings.delivery_pricing_mode === 'per_km' ? 'Per-KM Distance Pricing' : 'Distance Slabs Pricing',
        handlingCharge: deliverySettings.handling_fee,
        paymentMode: 'Cash on Delivery (COD)',
        marketplaceMode: 'Single Dark-Store Grocery Delivery (S Kirana)'
      }
    });
  } catch (err: any) {
    res.status(500).json({ status: 'unhealthy', error: safeServerError(err, 'Health check failed.') });
  }
});

// ----------------------------------------------------
// Authentication Helpers & Endpoints
// ----------------------------------------------------
function normalizePhone(rawPhone: any): string {
  if (!rawPhone) return '';
  let cleaned = String(rawPhone).trim().replace(/\D/g, '');
  if (cleaned.length === 12 && cleaned.startsWith('91')) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = cleaned.slice(1);
  }
  return cleaned;
}

function isDisallowedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (
    a === 127 ||
    a === 10 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  ) {
    return true;
  }
  return false;
}

function isDisallowedImageHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    return true;
  }
  // IPv6 unique local, link-local, multicast, or unspecified
  if (/^(fc[0-9a-f]{2}|fd[0-9a-f]{2}|fe[89ab][0-9a-f]|ff[0-9a-f]{2}|0{1,4}:0{1,4}:0{1,4}:0{1,4}:0{1,4}:0{1,4}):/i.test(host)) {
    return true;
  }
  // IPv4-mapped IPv6 (both ::ffff:127.0.0.1 and WHATWG-normalized ::ffff:7f00:1 forms)
  const v6MappedDotted = /^(?:::ffff:|(?:0{1,4}:){5}ffff:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(host);
  if (v6MappedDotted) {
    const [, a, b, c, d] = v6MappedDotted.map(Number);
    return isDisallowedIpv4Octets(a, b, c, d);
  }
  const v6MappedHex = /^(?:::ffff:|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (v6MappedHex) {
    const hi = parseInt(v6MappedHex[1], 16);
    const lo = parseInt(v6MappedHex[2], 16);
    return isDisallowedIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, a, b, c, d] = ipv4Match.map(Number);
    return isDisallowedIpv4Octets(a, b, c, d);
  }
  return false;
}

function sanitizeImageValue(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    if (trimmed.length > 350000) {
      throw new Error('Uploaded image is too large. Please choose a smaller image.');
    }
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('Invalid image URL format.');
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
      throw new Error('Image URL host or format is not allowed.');
    }
    if (isDisallowedImageHost(parsed.hostname)) {
      throw new Error('Image URL host is not allowed.');
    }
    return parsed.toString().slice(0, 1500);
  }
  throw new Error('Image must be a valid HTTPS/HTTP URL or PNG/JPG/WebP upload.');
}

function maskPhone(rawPhone?: string | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `${digits.slice(0, 2)}${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-2)}`;
}

function maskAddress(rawAddress?: string | null): string {
  const addr = String(rawAddress || '').trim();
  if (!addr) return '';
  if (addr.length <= 12) return `${addr.slice(0, 4)}****`;
  const parts = addr.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    return `***, ${parts.slice(-2).join(', ')}`;
  }
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

app.post('/api/auth/register', authRegisterLimiter, async (req: Request, res: Response) => {
  try {
    const { phone, name, email, password, address, landmark, city, pincode, role } = req.body;

    if (role !== undefined && ['admin', 'super_admin', 'superadmin', 'store_owner', 'staff'].includes(String(role).trim().toLowerCase())) {
      return res.status(403).json({
        error: 'Forbidden: Privileged or unsupported roles cannot be created through public registration.'
      });
    }

    const cleanPhone = normalizePhone(phone);
    const cleanPassword = typeof password === 'string' ? password.trim() : '';
    const cleanEmail = email ? String(email).trim() : '';
    const cleanPincode = pincode ? String(pincode).trim() : '';
    const cleanCity = city ? String(city).trim() : '';

    if (!cleanPhone || !name || !cleanPassword) {
      return res.status(400).json({ error: 'Phone number, name, and password are required.' });
    }

    if (cleanPhone.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
    }

    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (cleanPincode && !/^\d{6}$/.test(cleanPincode)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit Indian PIN code.' });
    }

    // Public registration is strictly for customers only
    const userRole = 'customer';
    const existing = await usersRepo.findByPhoneAndRole(cleanPhone, userRole);
    if (existing) {
      return res.status(400).json({ error: `An account with this phone number already exists as ${userRole}. Please login.` });
    }

    const passwordHash = await bcrypt.hash(cleanPassword, 10);

    const user = await usersRepo.create({
      phone: cleanPhone,
      name: name.trim(),
      email: cleanEmail || null,
      role: userRole,
      password_hash: passwordHash,
      address: address ? address.trim() : null,
      landmark: landmark ? landmark.trim() : null,
      city: cleanCity,
      pincode: cleanPincode,
      is_active: true,
      created_at: new Date().toISOString()
    });

    const userPayload = {
      id: user.id,
      phone: user.phone,
      name: user.name,
      email: user.email,
      role: user.role,
      status: 'active',
      is_active: true,
      address: user.address,
      landmark: user.landmark,
      city: user.city,
      pincode: user.pincode
    };

    const token = generateToken(userPayload as any);
    await logAudit(user.id, user.role, 'USER_REGISTERED', 'users', user.id, `User ${user.name} registered as ${user.role}`);

    setAuthCookie(req, res, token);

    res.status(201).json({
      message: 'Account created successfully',
      token,
      user: userPayload
    });
  } catch (err: any) {
    console.error('Registration error:', err);
    res.status(500).json({ error: safeServerError(err, 'Registration failed. Please try again.') });
  }
});

app.post('/api/auth/login', authLoginLimiter, async (req: Request, res: Response) => {
  try {
    const { phone, password } = req.body;
    const cleanPhone = normalizePhone(phone);
    const cleanPassword = typeof password === 'string' ? password.trim() : '';

    if (!cleanPhone || !cleanPassword) {
      return res.status(400).json({ error: 'Phone number and password are required.' });
    }

    const matchedUsers = await usersRepo.findByPhone(cleanPhone);

    if (matchedUsers.length === 0) {
      return res.status(401).json({ error: 'No account found with this mobile number.' });
    }

    const eligibleUsers = matchedUsers.filter(u => ['customer', 'admin', 'rider'].includes(u.role));
    if (eligibleUsers.length === 0) {
      return res.status(403).json({ error: 'Account role is not supported on S Kirana.' });
    }

    // Check password across eligible S Kirana roles (customer, rider, admin)
    let matchedUser: UserDoc | null = null;
    for (const u of eligibleUsers) {
      const isMatch = await bcrypt.compare(cleanPassword, u.password_hash);
      if (isMatch) {
        matchedUser = u;
        break;
      }
    }

    if (!matchedUser) {
      return res.status(401).json({ error: 'Incorrect password. Please try again.' });
    }

    if (matchedUser.is_active === false) {
      return res.status(403).json({ error: 'Your account is deactivated. Please contact S Kirana support (9699925206).' });
    }

    const userPayload = {
      id: matchedUser.id,
      phone: matchedUser.phone,
      name: matchedUser.name,
      email: matchedUser.email,
      role: matchedUser.role,
      status: 'active',
      is_active: true,
      address: matchedUser.address,
      landmark: matchedUser.landmark,
      city: matchedUser.city || '',
      pincode: matchedUser.pincode || '',
      address_details: matchedUser.address_details || null,
      lat: typeof matchedUser.lat === 'number' ? matchedUser.lat : null,
      lng: typeof matchedUser.lng === 'number' ? matchedUser.lng : null
    };

    const token = generateToken({ ...matchedUser, ...userPayload } as any);
    await logAudit(matchedUser.id, matchedUser.role, 'USER_LOGIN', 'users', matchedUser.id, `User ${matchedUser.name} logged in as ${matchedUser.role}`);

    setAuthCookie(req, res, token);

    res.json({
      token,
      user: userPayload
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: safeServerError(err, 'Login failed. Please try again.') });
  }
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  try {
    const token = extractAuthToken(req);
    if (token) {
      const userId = verifyTokenUserId(token);
      if (userId) {
        const user = await usersRepo.findById(userId);
        if (user) {
          const nextVersion = (typeof user.token_version === 'number' ? user.token_version : 0) + 1;
          await usersRepo.update(userId, { token_version: nextVersion });
        }
      }
    }
  } catch {
    // Always clear cookies cleanly even if user lookup fails
  }
  clearAuthCookie(req, res);
  res.json({ message: 'Logged out successfully.' });
});

// Secure Admin-Assisted Forgot Password Workflow
app.post('/api/auth/forgot-password-request', forgotPasswordLimiter, async (req: Request, res: Response) => {
  try {
    const { phone, notes } = req.body;
    if (!phone) {
      return res.status(400).json({ error: 'Registered mobile number is required.' });
    }

    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit registered mobile number.' });
    }

    const matchedUsers = await usersRepo.findByPhone(cleanPhone);
    const eligibleUsers = matchedUsers.filter(u => ['customer', 'admin', 'rider'].includes(u.role));
    if (eligibleUsers.length === 0) {
      return res.status(404).json({ error: 'No account found with this mobile number. Please check the number or register as a new customer.' });
    }

    const matched = eligibleUsers.find(u => u.is_active !== false) || eligibleUsers[0];
    await passwordResetsRepo.create(cleanPhone, matched.name, matched.role, notes);

    await logAudit(
      matched.id,
      matched.role,
      'PASSWORD_RESET_REQUESTED',
      'password_reset_requests',
      matched.id,
      `User ${matched.name} requested password reset assistance`
    );

    res.json({
      message: 'Password reset request registered successfully! S Kirana Support Desk has received your ticket.',
      support_phone: '9699925206',
      support_address: 'S Kirana Support Desk'
    });
  } catch (err: any) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: safeServerError(err, 'Failed to process password reset request.') });
  }
});

// Admin view pending password reset requests
app.get('/api/admin/password-reset-requests', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await passwordResetsRepo.listPending();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin reset password for a user (Customer or Delivery Boy)
app.post('/api/admin/reset-user-password', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { phone, new_password, request_id } = req.body;
    if (!phone || !new_password) {
      return res.status(400).json({ error: 'Phone number and new password are required.' });
    }
    const cleanNewPassword = typeof new_password === 'string' ? new_password.trim() : '';
    if (cleanNewPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 10) {
      return res.status(400).json({ error: 'Please provide a valid 10-digit mobile number.' });
    }
    const parsedReqId =
      request_id !== undefined && request_id !== null && request_id !== ''
        ? parsePositiveIntId(request_id)
        : undefined;
    if (request_id !== undefined && request_id !== null && request_id !== '' && !parsedReqId) {
      return res.status(400).json({ error: 'Invalid password reset request ID.' });
    }

    const newHash = await bcrypt.hash(cleanNewPassword, 10);

    const users = await usersRepo.findByPhone(cleanPhone);
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const targetUsers = users.filter(u => u.role !== 'admin');
    if (targetUsers.length === 0) {
      return res.status(403).json({
        error: 'Forbidden: Admin passwords cannot be reset through the support password-reset endpoint.'
      });
    }

    const nowIso = new Date().toISOString();
    for (const u of targetUsers) {
      const nextVersion = (typeof u.token_version === 'number' ? u.token_version : 0) + 1;
      await usersRepo.update(u.id, { password_hash: newHash, password_changed_at: nowIso, token_version: nextVersion });
    }

    await passwordResetsRepo.resolve(cleanPhone, parsedReqId ?? undefined);

    await logAudit(
      req.user!.id,
      'admin',
      'USER_PASSWORD_RESET',
      'users',
      targetUsers[0].id,
      `Admin reset password for user ${targetUsers[0].name} (${cleanPhone})`
    );

    res.json({ message: `Password reset successfully for ${targetUsers[0].name}.` });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

function sanitizeAddressDetails(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const pick = (key: string, maxLen = 120): string | undefined => {
    const val = typeof input[key] === 'string' ? input[key].trim().slice(0, maxLen) : '';
    return val || undefined;
  };
  const out: Record<string, string> = {};
  const house_number = pick('house_number', 60);
  const street = pick('street', 160);
  const locality = pick('locality', 120);
  const landmark = pick('landmark', 120);
  const village = pick('village', 100);
  const city = pick('city', 100);
  const district = pick('district', 100);
  const state = pick('state', 100);
  const country = pick('country', 80);
  const rawPin = typeof input.pincode === 'string' ? input.pincode.trim().replace(/\D/g, '').slice(0, 6) : '';

  if (house_number) out.house_number = house_number;
  if (street) out.street = street;
  if (locality) out.locality = locality;
  if (landmark) out.landmark = landmark;
  if (village) out.village = village;
  if (city) out.city = city;
  if (district) out.district = district;
  if (state) out.state = state;
  if (rawPin && /^\d{6}$/.test(rawPin)) out.pincode = rawPin;
  if (country) out.country = country;

  return Object.keys(out).length > 0 ? out : null;
}

app.put('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (
      req.body.role !== undefined ||
      req.body.is_active !== undefined
    ) {
      return res.status(403).json({
        error: 'Forbidden: Account role and active status cannot be modified via profile editing.'
      });
    }

    const { name, address, landmark, email, city, pincode, address_details, lat, lng } = req.body;
    const cleanName = name !== undefined ? String(name).trim() : undefined;
    const cleanAddress = address !== undefined ? String(address).trim() : undefined;
    const cleanEmail = email !== undefined ? String(email).trim() : undefined;
    const cleanPincode = pincode !== undefined ? String(pincode).trim() : undefined;
    const cleanAddressDetails = address_details !== undefined ? sanitizeAddressDetails(address_details) : undefined;
    const numLat = lat !== undefined && lat !== null && lat !== '' ? Number(lat) : undefined;
    const numLng = lng !== undefined && lng !== null && lng !== '' ? Number(lng) : undefined;
    const hasCoords = numLat !== undefined && numLng !== undefined && isValidCoordinate(numLat, numLng);

    if (cleanName !== undefined && cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters long.' });
    }
    if (cleanAddress !== undefined && cleanAddress.length > 0 && cleanAddress.length < 5) {
      return res.status(400).json({ error: 'Delivery address must be at least 5 characters long.' });
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (cleanPincode && !/^\d{6}$/.test(cleanPincode)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit Indian PIN code.' });
    }

    const updatedUser = await usersRepo.update(req.user!.id, {
      ...(cleanName !== undefined ? { name: cleanName } : {}),
      ...(cleanAddress !== undefined ? { address: cleanAddress || null } : {}),
      ...(landmark !== undefined ? { landmark: landmark ? String(landmark).trim() : null } : {}),
      ...(cleanEmail !== undefined ? { email: cleanEmail || null } : {}),
      ...(city !== undefined ? { city: String(city).trim() } : {}),
      ...(cleanPincode !== undefined ? { pincode: cleanPincode } : {}),
      ...(cleanAddressDetails !== undefined ? { address_details: cleanAddressDetails } : {}),
      ...(hasCoords ? { lat: numLat, lng: numLng } : {})
    });

    if (!updatedUser) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const { password_hash: _pw, ...safeUser } = updatedUser;
    await logAudit(req.user!.id, req.user!.role, 'PROFILE_UPDATED', 'users', req.user!.id, `User updated profile information`);
    res.json({ message: 'Profile updated successfully', user: safeUser });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Customer Saved Delivery Addresses
// ----------------------------------------------------
app.get('/api/addresses', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await addressesRepo.listByUser(req.user!.id);
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/addresses', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { label, recipient_name, phone, address, landmark, pincode, address_details, lat, lng, is_default } = req.body;
    const cleanAddress = String(address || '').trim();
    if (cleanAddress.length < 5) {
      return res.status(400).json({ error: 'Please enter a complete delivery address (at least 5 characters).' });
    }
    const cleanPhone = phone ? String(phone).trim().replace(/\D/g, '') : req.user!.phone;
    if (cleanPhone.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
    }
    const cleanPincode = pincode ? String(pincode).trim() : '';
    if (cleanPincode && !/^\d{6}$/.test(cleanPincode)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit Indian PIN code.' });
    }
    const numLat = lat !== undefined && lat !== null ? Number(lat) : null;
    const numLng = lng !== undefined && lng !== null ? Number(lng) : null;
    const hasCoords = numLat !== null && numLng !== null && isValidCoordinate(numLat, numLng);

    const saved = await addressesRepo.create(req.user!.id, {
      label: String(label || 'Home').trim().slice(0, 40) || 'Home',
      recipient_name: String(recipient_name || req.user!.name).trim(),
      phone: cleanPhone,
      address: cleanAddress,
      landmark: landmark ? String(landmark).trim() : '',
      pincode: cleanPincode,
      address_details: sanitizeAddressDetails(address_details),
      lat: hasCoords ? numLat : null,
      lng: hasCoords ? numLng : null,
      is_default: Boolean(is_default)
    });
    res.status(201).json(saved);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/addresses/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid address ID.' });
    }
    const result = await addressesRepo.remove(req.user!.id, id);
    if (result === 'not_found') return res.status(404).json({ error: 'Saved address not found.' });
    if (result === 'forbidden') return res.status(403).json({ error: 'Forbidden: You can only delete your own addresses.' });
    res.json({ message: 'Saved address deleted.' });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Categories & Products Routes
// ----------------------------------------------------
app.get('/api/categories', async (req: Request, res: Response) => {
  try {
    const list = await categoriesRepo.list();
    res.json(list);
  } catch (err: any) {
    console.error('[GET /api/categories] Failed:', err?.message || err);
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Delivery Settings & Delivery Slots Endpoints (S Kirana Dark-Store Admin Control)
// ----------------------------------------------------
app.get('/api/settings/delivery', async (_req: Request, res: Response) => {
  try {
    const settings = await settingsRepo.getDeliverySettings();
    res.json(settings);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/settings/delivery', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const settings = await settingsRepo.getDeliverySettings();
    res.json(settings);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/settings/delivery', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = req.body || {};
    const {
      default_delivery_fee,
      handling_fee,
      min_order_amount,
      max_delivery_distance_km,
      delivery_pricing_mode,
      per_km_rate,
      base_delivery_fee,
      delivery_slabs,
      delivery_areas,
      warehouse_lat,
      warehouse_lng,
      warehouse_address
    } = body;

    if (delivery_pricing_mode !== undefined && !['slabs', 'per_km'].includes(delivery_pricing_mode)) {
      return res.status(400).json({ error: 'delivery_pricing_mode must be "slabs" or "per_km".' });
    }

    let cleanedSlabs: DeliverySlab[] | undefined;
    if (delivery_slabs !== undefined) {
      if (!Array.isArray(delivery_slabs) || delivery_slabs.length === 0) {
        return res.status(400).json({ error: 'At least one delivery distance slab is required.' });
      }
      cleanedSlabs = delivery_slabs.map((s: any, idx: number) => {
        const minKm = Number(s?.min_km);
        const maxKm = Number(s?.max_km);
        const fee = Number(s?.fee);
        if (!Number.isFinite(minKm) || minKm < 0 || !Number.isFinite(maxKm) || maxKm <= minKm || !Number.isFinite(fee) || fee < 0) {
          throw new Error(`Invalid delivery slab #${idx + 1}: ensure min_km >= 0, max_km > min_km, and fee >= 0.`);
        }
        return {
          min_km: Math.round(minKm * 100) / 100,
          max_km: Math.round(maxKm * 100) / 100,
          fee: Math.round(fee * 100) / 100,
          label: s?.label ? String(s.label).trim().slice(0, 60) : `${minKm} - ${maxKm} km`
        };
      });
      cleanedSlabs.sort((a, b) => a.min_km - b.min_km);
    }

    if (warehouse_lat !== undefined || warehouse_lng !== undefined) {
      if (!isValidCoordinate(Number(warehouse_lat), Number(warehouse_lng))) {
        return res.status(400).json({ error: 'Invalid S Kirana store coordinates.' });
      }
    }

    const nonNeg = (v: unknown, label: string): number | undefined => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${label} cannot be negative.`);
      return Math.round(n * 100) / 100;
    };

    const nextDefaultFee = nonNeg(default_delivery_fee, 'Default delivery fee');
    const nextBaseFee = nonNeg(base_delivery_fee, 'Base delivery fee');
    const nextPerKmRate = nonNeg(per_km_rate, 'Per-km rate');
    const nextMaxDist = nonNeg(max_delivery_distance_km, 'Max delivery distance');
    const nextMinOrder = nonNeg(min_order_amount, 'Minimum order amount');
    const nextHandlingFee = nonNeg(handling_fee, 'Handling fee');

    if (nextMaxDist !== undefined && nextMaxDist <= 0) {
      return res.status(400).json({ error: 'Max delivery distance must be greater than 0 km.' });
    }

    let cleanedAreas: string[] | undefined;
    if (delivery_areas !== undefined) {
      if (Array.isArray(delivery_areas)) {
        cleanedAreas = delivery_areas.map((a: any) => String(a).trim()).filter(Boolean).slice(0, 30);
      } else {
        cleanedAreas = String(delivery_areas)
          .split(',')
          .map(a => a.trim())
          .filter(Boolean)
          .slice(0, 30);
      }
    }

    const updated = await settingsRepo.updateDeliverySettings({
      ...(nextDefaultFee !== undefined ? { default_delivery_fee: nextDefaultFee } : {}),
      ...(nextBaseFee !== undefined ? { base_delivery_fee: nextBaseFee } : {}),
      ...(nextPerKmRate !== undefined ? { per_km_rate: nextPerKmRate } : {}),
      ...(nextMaxDist !== undefined ? { max_delivery_distance_km: nextMaxDist } : {}),
      ...(nextMinOrder !== undefined ? { min_order_amount: nextMinOrder } : {}),
      ...(nextHandlingFee !== undefined ? { handling_fee: nextHandlingFee } : {}),
      ...(delivery_pricing_mode !== undefined ? { delivery_pricing_mode } : {}),
      ...(cleanedSlabs !== undefined ? { delivery_slabs: cleanedSlabs } : {}),
      ...(cleanedAreas !== undefined ? { delivery_areas: cleanedAreas } : {}),
      ...(warehouse_lat !== undefined ? { warehouse_lat: Number(warehouse_lat) } : {}),
      ...(warehouse_lng !== undefined ? { warehouse_lng: Number(warehouse_lng) } : {}),
      ...(warehouse_address !== undefined ? { warehouse_address: String(warehouse_address).trim().slice(0, 200) } : {})
    });

    await logAudit(
      req.user!.id,
      'admin',
      'DELIVERY_SETTINGS_UPDATED',
      'settings',
      'delivery_config',
      `Updated S Kirana delivery config (${updated.delivery_pricing_mode}, max ${updated.max_delivery_distance_km} km, handling ₹${updated.handling_fee})`
    );

    res.json({ message: 'Delivery settings updated successfully.', settings: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Public minimal platform status
app.get('/api/settings/platform', async (req: Request, res: Response) => {
  try {
    const settings = await settingsRepo.getPlatformSettings();
    res.json({
      platform_name: settings.platform_name,
      support_phone: settings.support_phone,
      support_email: settings.support_email,
      city: settings.city,
      service_available: settings.service_available,
      maintenance_message: settings.maintenance_message
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/settings/platform', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const settings = await settingsRepo.getPlatformSettings();
    res.json(settings);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/settings/platform', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      platform_name,
      support_phone,
      support_email,
      city,
      service_available,
      maintenance_message
    } = req.body;

    const updated = await settingsRepo.updatePlatformSettings({
      ...(platform_name !== undefined && String(platform_name).trim()
        ? { platform_name: String(platform_name).trim().slice(0, 80) }
        : {}),
      ...(support_phone !== undefined ? { support_phone: String(support_phone).trim().slice(0, 20) } : {}),
      ...(support_email !== undefined ? { support_email: String(support_email).trim().slice(0, 120) } : {}),
      ...(city !== undefined && String(city).trim() ? { city: String(city).trim().slice(0, 120) } : {}),
      ...(service_available !== undefined ? { service_available: Boolean(service_available) } : {}),
      ...(maintenance_message !== undefined
        ? { maintenance_message: String(maintenance_message).trim().slice(0, 300) }
        : {})
    });

    await logAudit(
      req.user!.id,
      'admin',
      'PLATFORM_SETTINGS_UPDATED',
      'settings',
      'platform_config',
      `Updated S Kirana platform settings: service_available=${updated.service_available}`
    );

    res.json({ message: 'Platform settings updated successfully.', settings: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Live Distance-Based Delivery Fee Quote from S Kirana Dark Store
app.post('/api/delivery/calculate-fee', async (req: Request, res: Response) => {
  try {
    const cLat = Number(req.body?.customer_lat);
    const cLng = Number(req.body?.customer_lng);
    if (!isValidCoordinate(cLat, cLng)) {
      return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
    }

    const settings = await settingsRepo.getDeliverySettings();
    const road = await calculateRoadDistanceKm(settings.warehouse_lat, settings.warehouse_lng, cLat, cLng);
    const deliverable =
      settings.max_delivery_distance_km <= 0 || road.distance_km <= settings.max_delivery_distance_km;
    const feeResult = calculateTieredDeliveryFee(road.distance_km, settings);

    res.json({
      deliverable,
      distance_km: road.distance_km,
      duration_mins: road.duration_mins,
      distance_source: road.source,
      delivery_fee: deliverable ? feeResult.delivery_fee : 0,
      handling_fee: Math.max(0, Number(settings.handling_fee || 0)),
      min_order_amount: Math.max(0, Number(settings.min_order_amount || 0)),
      max_delivery_distance_km: settings.max_delivery_distance_km,
      pricing_mode: settings.delivery_pricing_mode,
      matched_slab_label: feeResult.matched_slab_label,
      warehouse_lat: settings.warehouse_lat,
      warehouse_lng: settings.warehouse_lng,
      warehouse_address: settings.warehouse_address,
      reason: deliverable
        ? undefined
        : `Your selected location is ${road.distance_km.toFixed(2)} km away, which is beyond S Kirana's ${settings.max_delivery_distance_km} km delivery zone.`
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to compute delivery distance fee.' });
  }
});

// OpenStreetMap Nominatim + Photon location search
app.get('/api/locations/search', locationLookupLimiter, async (req: Request, res: Response) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return res.json({ query: q, results: [] });
    }

    const qLat = Number(req.query.lat);
    const qLng = Number(req.query.lng);
    const refLat = isValidCoordinate(qLat, qLng) ? qLat : undefined;
    const refLng = isValidCoordinate(qLat, qLng) ? qLng : undefined;

    const results = await searchOsmLocationsDetailed(q, refLat, refLng);
    res.json({ query: q, results });
  } catch (err: any) {
    const status = err instanceof LocationServiceUnavailableError ? 503 : 502;
    res.status(status).json({ error: err?.message || 'Unable to search OpenStreetMap areas right now.' });
  }
});

// OpenStreetMap reverse-geocoding endpoint for map pins, GPS, and selected search coordinates
app.get('/api/locations/reverse', locationLookupLimiter, async (req: Request, res: Response) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidCoordinate(lat, lng)) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required for reverse geocoding.' });
    }
    const result = await reverseGeocodeOsm(lat, lng);
    res.json(result);
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Unable to reverse-geocode location.' });
  }
});

// Delivery Slots (Public Active List + Admin CRUD)
app.get('/api/delivery-slots', async (_req: Request, res: Response) => {
  try {
    const slots = await deliverySlotsRepo.list();
    res.json(slots);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/delivery-slots', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const snap = await getDocs(collection(firestoreDb, 'delivery_slots'));
    const slots = snap.docs
      .map(d => d.data() as any)
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || a.id - b.id);
    res.json(slots);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/admin/delivery-slots', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, time_window, max_orders_per_slot, display_order } = req.body || {};
    if (!name?.trim() || !time_window?.trim()) {
      return res.status(400).json({ error: 'Slot name and time window are required.' });
    }
    const created = await deliverySlotsRepo.create({
      name: String(name).trim().slice(0, 80),
      time_window: String(time_window).trim().slice(0, 80),
      max_orders_per_slot: Math.max(1, Number(max_orders_per_slot) || 30),
      display_order: Number(display_order) || 10,
      is_active: true
    });
    await logAudit(req.user!.id, 'admin', 'DELIVERY_SLOT_CREATED', 'delivery_slots', created.id, `Created delivery slot "${created.name}"`);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/delivery-slots/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid delivery slot ID.' });
    const { name, time_window, max_orders_per_slot, display_order, is_active } = req.body || {};
    const updated = await deliverySlotsRepo.update(id, {
      ...(name !== undefined && String(name).trim() ? { name: String(name).trim().slice(0, 80) } : {}),
      ...(time_window !== undefined && String(time_window).trim() ? { time_window: String(time_window).trim().slice(0, 80) } : {}),
      ...(max_orders_per_slot !== undefined ? { max_orders_per_slot: Math.max(1, Number(max_orders_per_slot) || 30) } : {}),
      ...(display_order !== undefined ? { display_order: Number(display_order) } : {}),
      ...(is_active !== undefined ? { is_active: Boolean(is_active) } : {})
    });
    if (!updated) return res.status(404).json({ error: 'Delivery slot not found.' });
    await logAudit(req.user!.id, 'admin', 'DELIVERY_SLOT_UPDATED', 'delivery_slots', id, `Updated slot "${updated.name}"`);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/delivery-slots/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid delivery slot ID.' });
    const ok = await deliverySlotsRepo.deactivate(id);
    if (!ok) return res.status(404).json({ error: 'Delivery slot not found.' });
    await logAudit(req.user!.id, 'admin', 'DELIVERY_SLOT_DELETED', 'delivery_slots', id, `Deactivated delivery slot #${id}`);
    res.json({ message: 'Delivery slot deactivated.' });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Public S Kirana Catalog (ALWAYS strips wholesale purchase cost, margins, and supplier details)
app.get('/api/products', async (req: Request, res: Response) => {
  try {
    const { category, search, in_stock } = req.query;
    const products = await productsRepo.list({
      category: category as string,
      search: search as string,
      in_stock: in_stock === 'true',
      includeWholesale: false
    });
    res.json(products);
  } catch (err: any) {
    console.error('[GET /api/products] Failed:', err?.message || err);
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/products/:id', async (req: Request, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const product = await productsRepo.findById(id);
    if (!product || product.is_deleted || product.is_active === false) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    res.json(sanitizeProductForCustomer(product));
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin Full Product Catalog (Includes wholesale purchase cost, profit margins & supplier metadata)
app.get('/api/admin/products', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { category, search, in_stock } = req.query;
    const products = await productsRepo.list({
      category: category as string,
      search: search as string,
      in_stock: in_stock === 'true',
      includeInactive: true,
      includeWholesale: true
    });
    res.json(products);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/products', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      category_id,
      name,
      brand,
      unit,
      price,
      mrp,
      purchase_cost,
      stock,
      supplier_id,
      image_url,
      description,
      is_active,
      product_type,
      min_order_qty,
      max_order_qty,
      pricing_slabs
    } = req.body || {};

    if (!name?.trim() || !unit?.trim() || price === undefined || price === null || price === '') {
      return res.status(400).json({ error: 'Product name, unit, and selling price are required.' });
    }

    const catId = Number(category_id || 1);
    const categoryDoc = await categoriesRepo.findById(catId);
    if (!categoryDoc) {
      return res.status(400).json({ error: 'Selected category does not exist.' });
    }

    const numPrice = Number(price);
    const hasMrp = mrp !== undefined && mrp !== null && mrp !== '';
    const numMrp = hasMrp ? Number(mrp) : numPrice;
    const numPurchaseCost =
      purchase_cost !== undefined && purchase_cost !== null && purchase_cost !== ''
        ? Number(purchase_cost)
        : Math.round(numPrice * 0.82 * 100) / 100;
    const rawStock = stock !== undefined && stock !== null && stock !== '' ? Number(stock) : 0;

    if (!Number.isFinite(numPrice) || numPrice < 0) {
      return res.status(400).json({ error: 'Selling price must be 0 or greater.' });
    }
    if (!Number.isFinite(numMrp) || numMrp < numPrice) {
      return res.status(400).json({ error: 'MRP must be greater than or equal to selling price.' });
    }
    if (!Number.isFinite(numPurchaseCost) || numPurchaseCost < 0) {
      return res.status(400).json({ error: 'Purchase cost cannot be negative.' });
    }
    if (!Number.isFinite(rawStock) || rawStock < 0) {
      return res.status(400).json({ error: 'Stock quantity cannot be negative.' });
    }

    const numStock = Math.round(rawStock * 100) / 100;
    const discount = numMrp > numPrice && numMrp > 0 ? Math.round(((numMrp - numPrice) / numMrp) * 100) : 0;
    const resolvedType = normalizeProductType(product_type, String(unit).trim());

    const nextMinOrderQty =
      min_order_qty === undefined || min_order_qty === null || min_order_qty === ''
        ? 1
        : Number(min_order_qty);
    const nextMaxOrderQty =
      max_order_qty === undefined || max_order_qty === null || max_order_qty === ''
        ? null
        : Number(max_order_qty);

    if (!Number.isFinite(nextMinOrderQty) || nextMinOrderQty <= 0) {
      return res.status(400).json({ error: 'Minimum order quantity must be greater than 0.' });
    }
    if (resolvedType === 'packaged' && !Number.isInteger(nextMinOrderQty)) {
      return res.status(400).json({ error: 'Minimum order quantity must be a whole number for packaged items.' });
    }
    if (nextMaxOrderQty !== null) {
      if (!Number.isFinite(nextMaxOrderQty) || nextMaxOrderQty <= 0 || nextMaxOrderQty < nextMinOrderQty) {
        return res.status(400).json({ error: 'Maximum order quantity must be valid and >= minimum order quantity.' });
      }
    }

    let validSlabs: any[] = [];
    if (pricing_slabs !== undefined) {
      const slabCheck = validateAdminPriceSlabs(pricing_slabs, resolvedType);
      if (!slabCheck.valid) {
        return res.status(400).json({ error: slabCheck.error });
      }
      validSlabs = slabCheck.slabs;
    }

    const cleanImageUrl = image_url ? sanitizeImageValue(image_url) : null;
    if (cleanImageUrl) {
      await storeImagesRepo.findOrCreate(0, cleanImageUrl).catch(() => {});
    }

    const created = await productsRepo.create({
      category_id: catId,
      store_id: null,
      store_name: 'S Kirana',
      name: String(name).trim(),
      brand: brand ? String(brand).trim().slice(0, 80) : null,
      unit: String(unit).trim(),
      price: numPrice,
      mrp: numMrp,
      purchase_cost: numPurchaseCost,
      discount_percent: discount,
      stock: numStock,
      supplier_id: supplier_id ? Number(supplier_id) : null,
      image_url: cleanImageUrl,
      description: description ? String(description).trim() : null,
      product_type: resolvedType,
      min_order_qty: nextMinOrderQty,
      max_order_qty: nextMaxOrderQty,
      pricing_slabs: validSlabs,
      is_active: numStock <= 0 ? false : is_active !== undefined ? Boolean(is_active) : true,
      created_at: new Date().toISOString()
    });

    await logAudit(req.user!.id, 'admin', 'PRODUCT_CREATED', 'products', created.id, `Created product "${created.name}" (₹${created.price}, stock ${created.stock})`);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/products/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const existing = await productsRepo.findById(id);
    if (!existing || existing.is_deleted) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const {
      category_id,
      name,
      brand,
      unit,
      price,
      mrp,
      purchase_cost,
      stock,
      supplier_id,
      image_url,
      description,
      is_active,
      product_type,
      min_order_qty,
      max_order_qty,
      pricing_slabs
    } = req.body || {};

    let resolvedCategoryPatch: Record<string, any> = {};
    if (category_id !== undefined) {
      const nextCatId = parsePositiveIntId(category_id);
      if (!nextCatId) {
        return res.status(400).json({ error: 'Selected category does not exist.' });
      }
      const categoryDoc = await categoriesRepo.findById(nextCatId);
      if (!categoryDoc) {
        return res.status(400).json({ error: 'Selected category does not exist.' });
      }
      resolvedCategoryPatch = { category_id: nextCatId };
    }

    const numPrice = price !== undefined ? Number(price) : Number(existing.price);
    const hasExplicitMrp = mrp !== undefined && mrp !== null && mrp !== '';
    const numMrp = hasExplicitMrp ? Number(mrp) : Math.max(Number(existing.mrp ?? numPrice), numPrice);
    const numPurchaseCost =
      purchase_cost !== undefined && purchase_cost !== null && purchase_cost !== ''
        ? Number(purchase_cost)
        : Number(existing.purchase_cost || 0);
    const rawStock = stock !== undefined ? Number(stock) : Number(existing.stock);

    if (!Number.isFinite(numPrice) || numPrice < 0) return res.status(400).json({ error: 'Invalid selling price.' });
    if (!Number.isFinite(numMrp) || numMrp < numPrice) return res.status(400).json({ error: 'MRP cannot be less than selling price.' });
    if (!Number.isFinite(numPurchaseCost) || numPurchaseCost < 0) return res.status(400).json({ error: 'Purchase cost cannot be negative.' });
    if (!Number.isFinite(rawStock) || rawStock < 0) return res.status(400).json({ error: 'Stock cannot be negative.' });

    const numStock = Math.round(rawStock * 100) / 100;
    if (numStock <= 0 && is_active === true) {
      return res.status(400).json({ error: 'Cannot mark a product with 0 stock as active.' });
    }

    let resolvedIsActive: boolean;
    if (numStock <= 0) resolvedIsActive = false;
    else if (is_active !== undefined) resolvedIsActive = Boolean(is_active);
    else if (existing.stock <= 0 && numStock > 0) resolvedIsActive = true;
    else resolvedIsActive = existing.is_active !== false;

    const discount = numMrp > numPrice && numMrp > 0 ? Math.round(((numMrp - numPrice) / numMrp) * 100) : 0;
    const resolvedType = product_type !== undefined
      ? normalizeProductType(product_type, unit ? String(unit).trim() : existing.unit)
      : normalizeProductType(existing.product_type, existing.unit);

    const nextMinOrderQty =
      min_order_qty !== undefined
        ? (min_order_qty === null || min_order_qty === '' ? 1 : Number(min_order_qty))
        : Number(existing.min_order_qty || 1);
    const nextMaxOrderQty =
      max_order_qty !== undefined
        ? (max_order_qty === null || max_order_qty === '' ? null : Number(max_order_qty))
        : (existing.max_order_qty ?? null);

    if (!Number.isFinite(nextMinOrderQty) || nextMinOrderQty <= 0) {
      return res.status(400).json({ error: 'Minimum order quantity must be greater than 0.' });
    }
    if (resolvedType === 'packaged' && !Number.isInteger(nextMinOrderQty)) {
      return res.status(400).json({ error: 'Minimum order quantity must be a whole number for packaged items.' });
    }
    if (nextMaxOrderQty !== null) {
      if (!Number.isFinite(nextMaxOrderQty) || nextMaxOrderQty <= 0 || nextMaxOrderQty < nextMinOrderQty) {
        return res.status(400).json({ error: 'Maximum order quantity must be valid and >= minimum order quantity.' });
      }
    }

    let slabsPatch: Record<string, any> = {};
    if (pricing_slabs !== undefined) {
      const slabCheck = validateAdminPriceSlabs(pricing_slabs, resolvedType);
      if (!slabCheck.valid) return res.status(400).json({ error: slabCheck.error });
      slabsPatch = { pricing_slabs: slabCheck.slabs };
    }

    const cleanImageUrl = image_url !== undefined ? (image_url ? sanitizeImageValue(image_url) : null) : existing.image_url;
    if (cleanImageUrl && image_url !== undefined) {
      await storeImagesRepo.findOrCreate(0, cleanImageUrl).catch(() => {});
    }

    const updated = await productsRepo.update(id, {
      ...resolvedCategoryPatch,
      ...(name !== undefined && String(name).trim() ? { name: String(name).trim() } : {}),
      ...(brand !== undefined ? { brand: brand ? String(brand).trim().slice(0, 80) : null } : {}),
      ...(unit !== undefined && String(unit).trim() ? { unit: String(unit).trim() } : {}),
      ...(price !== undefined ? { price: numPrice } : {}),
      ...(mrp !== undefined || price !== undefined ? { mrp: numMrp } : {}),
      ...(purchase_cost !== undefined ? { purchase_cost: numPurchaseCost } : {}),
      ...(supplier_id !== undefined ? { supplier_id: supplier_id ? Number(supplier_id) : null } : {}),
      discount_percent: discount,
      ...(stock !== undefined ? { stock: numStock } : {}),
      image_url: cleanImageUrl,
      ...(description !== undefined ? { description: description ? String(description).trim() : null } : {}),
      is_active: resolvedIsActive,
      product_type: resolvedType,
      ...(min_order_qty !== undefined ? { min_order_qty: nextMinOrderQty } : {}),
      ...(max_order_qty !== undefined ? { max_order_qty: nextMaxOrderQty } : {}),
      ...slabsPatch
    });

    await logAudit(req.user!.id, 'admin', 'PRODUCT_UPDATED', 'products', id, `Updated product "${updated?.name || existing.name}" (#${id})`);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/products/:id/stock', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const rawStock = req.body?.stock;
    if (rawStock === undefined || rawStock === null || rawStock === '') {
      return res.status(400).json({ error: 'Stock quantity is required.' });
    }
    const parsedStock = Number(rawStock);
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      return res.status(400).json({ error: 'Stock quantity cannot be negative.' });
    }
    const newStock = Math.round(parsedStock * 100) / 100;
    const reason = req.body?.reason ? String(req.body.reason).trim() : 'Admin manual stock adjustment';
    const isActiveOverride =
      newStock <= 0
        ? false
        : typeof req.body?.is_active === 'boolean'
        ? req.body.is_active
        : true;
    const updated = await productsRepo.adjustStock(id, newStock, reason, req.user!.id, isActiveOverride);
    await logAudit(req.user!.id, 'admin', 'ADMIN_STOCK_UPDATED', 'products', id, `Adjusted stock for "${updated.name}" to ${newStock}`);
    res.json(updated);
  } catch (err: any) {
    const status = err?.message === 'Product not found.' ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});

app.delete('/api/products/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const existing = await productsRepo.findById(id);
    if (!existing || existing.is_deleted) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    const referencedInOrders = await productsRepo.isProductReferencedInOrders(id);
    await productsRepo.softDelete(id);
    await logAudit(req.user!.id, 'admin', 'PRODUCT_DELETED', 'products', id, `Removed product "${existing.name}" (#${id})`);
    res.json({
      message: referencedInOrders
        ? 'Product is linked to existing orders and has been safely deactivated while preserving order history.'
        : 'Product deleted successfully.',
      referenced_in_orders: referencedInOrders
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/inventory-logs', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const logs = await productsRepo.listInventoryLogs(60);
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/products/:id/status', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const { is_active, reason } = req.body || {};
    if (typeof is_active !== 'boolean') {
      return res.status(400).json({ error: 'is_active boolean is required.' });
    }

    const existing = await productsRepo.findById(id);
    if (!existing || existing.is_deleted) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    if (is_active === true && Number(existing.stock) <= 0) {
      return res.status(400).json({ error: 'Cannot enable a product with 0 stock. Increase stock first.' });
    }

    const updated = await productsRepo.update(id, { is_active });
    await logAudit(
      req.user!.id,
      'admin',
      'ADMIN_PRODUCT_STATUS_UPDATED',
      'products',
      id,
      `Admin set product "${existing.name}" (#${id}) is_active=${is_active}${reason ? ` (${String(reason).trim()})` : ''}`
    );

    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update product status.' });
  }
});

app.delete('/api/admin/products/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product ID.' });
    const existing = await productsRepo.findById(id);
    if (!existing || existing.is_deleted) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    const referencedInOrders = await productsRepo.isProductReferencedInOrders(id);
    await productsRepo.softDelete(id);
    await logAudit(req.user!.id, 'admin', 'ADMIN_PRODUCT_DELETED', 'products', id, `Admin removed product "${existing.name}" (#${id})`);
    res.json({
      message: referencedInOrders
        ? 'Product is linked to existing orders and has been safely deactivated while preserving order history.'
        : 'Product deleted successfully by Admin.',
      referenced_in_orders: referencedInOrders
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin Image Library
app.get('/api/admin/images', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const images = await storeImagesRepo.listByStore(0);
    res.json(images);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/admin/images', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { image_url } = req.body || {};
    const cleanUrl = sanitizeImageValue(image_url);
    if (!cleanUrl) {
      return res.status(400).json({ error: 'Valid image URL or upload is required.' });
    }
    const { asset, deduplicated } = await storeImagesRepo.findOrCreate(0, cleanUrl);
    res.status(deduplicated ? 200 : 201).json({ ...asset, deduplicated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/images/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!rawId || rawId.length > 128 || rawId.includes('/')) {
      return res.status(400).json({ error: 'Invalid image ID.' });
    }
    const ok = await storeImagesRepo.deleteForStore(0, rawId);
    if (!ok) return res.status(404).json({ error: 'Image not found.' });
    res.json({ message: 'Image removed from library.' });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Backend authoritative quantity-slab cart pricing & stock/quantity validation
app.post('/api/pricing/calculate-cart', async (req: Request, res: Response) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.json({
        all_valid: true,
        errors: [],
        items: [],
        subtotal: 0,
        regular_subtotal: 0,
        total_savings: 0
      });
    }

    const resolvedItems = [];
    const errors: string[] = [];
    let subtotal = 0;
    let regularSubtotal = 0;
    let totalSavings = 0;

    const aggregatedItems: Array<{ product_id: number; quantity: number }> = [];
    const aggMap = new Map<number, number>();
    for (const it of items) {
      const pid = Number(it?.product_id);
      const qty = Number(it?.quantity);
      if (!Number.isFinite(pid) || pid <= 0) {
        aggregatedItems.push({ product_id: pid || 0, quantity: Number.isFinite(qty) ? qty : 0 });
        continue;
      }
      const cleanQty = Number.isFinite(qty) ? Math.round(qty * 100) / 100 : 0;
      aggMap.set(pid, Math.round(((aggMap.get(pid) || 0) + cleanQty) * 100) / 100);
    }
    for (const [product_id, quantity] of aggMap.entries()) {
      aggregatedItems.push({ product_id, quantity });
    }

    const validProductIds = Array.from(
      new Set(
        aggregatedItems
          .map(it => parsePositiveIntId(it.product_id))
          .filter((pid): pid is number => pid !== null)
      )
    );
    const fetchedProducts = await Promise.all(validProductIds.map(pid => productsRepo.findById(pid)));
    const prefetchedProductMap = new Map<number, ProductDoc | null>();
    validProductIds.forEach((pid, idx) => prefetchedProductMap.set(pid, fetchedProducts[idx]));

    for (const it of aggregatedItems) {
      const productId = parsePositiveIntId(it?.product_id) ?? 0;
      const quantity = Number(it?.quantity);
      const product = productId > 0 ? prefetchedProductMap.get(productId) || null : null;

      if (!product || product.is_deleted || product.is_active === false) {
        const msg = product
          ? `"${product.name}" is currently unavailable.`
          : `Product #${it?.product_id} is no longer available.`;
        errors.push(msg);
        resolvedItems.push({
          valid: false,
          error: msg,
          product_id: productId || 0,
          product_name: product?.name || 'Unavailable item',
          product_type: 'packaged',
          unit: product?.unit || '1 unit',
          quantity: Number.isFinite(quantity) ? quantity : 0,
          stock: 0,
          regular_unit_price: 0,
          applied_unit_price: 0,
          regular_total: 0,
          line_total: 0,
          savings: 0,
          savings_percent: 0,
          applied_slab: null,
          applied_slab_label: null,
          next_slab_hint: null
        });
        continue;
      }

      const resolved = resolveProductQuantityPricing(product, quantity);
      if (!resolved.valid && resolved.error) {
        errors.push(resolved.error);
      }
      subtotal = Math.round((subtotal + resolved.line_total) * 100) / 100;
      regularSubtotal = Math.round((regularSubtotal + resolved.regular_total) * 100) / 100;
      totalSavings = Math.round((totalSavings + resolved.savings) * 100) / 100;
      resolvedItems.push(resolved);
    }

    res.json({
      all_valid: errors.length === 0,
      errors,
      items: resolvedItems,
      subtotal,
      regular_subtotal: regularSubtotal,
      total_savings: totalSavings
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// S Kirana Order Management (COD Home Delivery + Dark-Store Workflow)
// ----------------------------------------------------
app.post('/api/orders', orderCreateLimiter, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      items,
      payment_mode,
      idempotency_key,
      customer_name,
      customer_phone,
      delivery_address,
      landmark,
      pincode,
      address_details,
      tip_amount,
      delivery_type,
      scheduled_date,
      time_slot,
      delivery_slot_id,
      customer_lat,
      customer_lng
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Your cart is empty. Please add items to checkout.' });
    }

    const platformSettings = await settingsRepo.getPlatformSettings();
    if (platformSettings.service_available === false) {
      return res.status(503).json({
        error:
          platformSettings.maintenance_message ||
          'S Kirana ordering is temporarily paused by administrator. Please try again shortly.'
      });
    }

    if (payment_mode !== undefined && payment_mode !== 'COD') {
      return res.status(400).json({ error: 'Only Cash on Delivery (COD) is supported.' });
    }

    const cleanPhone = normalizePhone(customer_phone || req.user!.phone);
    const recipientName = String(customer_name || req.user!.name || '').trim();
    const address = String(delivery_address || req.user!.address || '').trim();
    const cleanPincode = pincode !== undefined && pincode !== null ? String(pincode).trim() : '';

    if (!recipientName || cleanPhone.length < 10 || !address || address.length < 5) {
      return res.status(400).json({ error: 'Recipient name, valid 10-digit mobile number, and complete delivery address are mandatory.' });
    }
    if (cleanPincode && !/^\d{6}$/.test(cleanPincode)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit Indian PIN code.' });
    }

    const resolvedDeliveryType = delivery_type === 'scheduled' ? 'scheduled' : 'immediate';
    let cleanScheduledDate = resolvedDeliveryType === 'scheduled' ? String(scheduled_date || '').trim() : 'Immediate Express';
    let cleanTimeSlot = resolvedDeliveryType === 'scheduled' ? String(time_slot || '').trim() : 'Within 45-60 mins';
    let resolvedSlotMeta: {
      id: number;
      name: string;
      time_window: string;
      max_orders_per_slot: number;
      activeOrderCountBeforeTx?: number;
    } | null = null;

    const customerRecentOrders = await ordersRepo.list({ customer_id: req.user!.id });

    if (resolvedDeliveryType === 'scheduled') {
      if (!cleanScheduledDate) {
        return res.status(400).json({ error: 'Scheduled delivery date is required.' });
      }
      const allSlots = await deliverySlotsRepo.list(true);
      const activeSlots = allSlots.filter(s => s.is_active !== false);

      let matchedSlot: DeliverySlotDoc | undefined;
      if (delivery_slot_id !== undefined && delivery_slot_id !== null && delivery_slot_id !== '') {
        const slotIdNum = parsePositiveIntId(delivery_slot_id);
        if (!slotIdNum) {
          return res.status(400).json({ error: 'Invalid delivery slot ID.' });
        }
        matchedSlot = activeSlots.find(s => s.id === slotIdNum);
        if (!matchedSlot) {
          return res.status(400).json({ error: 'Selected delivery slot is unavailable or inactive.' });
        }
        if (!cleanTimeSlot) {
          cleanTimeSlot = matchedSlot.time_window;
        }
      } else {
        if (!cleanTimeSlot) {
          return res.status(400).json({ error: 'Please select a scheduled delivery time slot.' });
        }
        const normalizedRequested = cleanTimeSlot.toLowerCase();
        const findSlotMatch = (list: DeliverySlotDoc[]) =>
          list.find(
            s =>
              s.time_window.trim().toLowerCase() === normalizedRequested ||
              `${s.time_window} (${s.name})`.trim().toLowerCase() === normalizedRequested ||
              s.name.trim().toLowerCase() === normalizedRequested
          );
        matchedSlot = findSlotMatch(activeSlots);
        if (!matchedSlot) {
          const inactiveMatch = findSlotMatch(allSlots);
          if (inactiveMatch) {
            return res.status(400).json({ error: `Delivery slot "${inactiveMatch.time_window}" is currently inactive.` });
          }
          if (activeSlots.length > 0) {
            return res.status(400).json({ error: 'Selected delivery time slot is invalid or unavailable.' });
          }
        }
      }

      if (matchedSlot) {
        const allStoreOrders = await ordersRepo.list();
        const slotWindowLower = matchedSlot.time_window.trim().toLowerCase();
        const slotCombinedLower = `${matchedSlot.time_window} (${matchedSlot.name})`.trim().toLowerCase();
        const activeOrderCountBeforeTx = allStoreOrders.filter(
          o =>
            o.delivery_type === 'scheduled' &&
            o.status !== 'cancelled' &&
            String(o.scheduled_date || '').trim() === cleanScheduledDate &&
            (o.delivery_slot_id === matchedSlot!.id ||
              String(o.time_slot || '').trim().toLowerCase() === slotWindowLower ||
              String(o.time_slot || '').trim().toLowerCase() === slotCombinedLower)
        ).length;

        resolvedSlotMeta = {
          id: matchedSlot.id,
          name: matchedSlot.name,
          time_window: matchedSlot.time_window,
          max_orders_per_slot: Math.max(1, Number(matchedSlot.max_orders_per_slot || 30)),
          activeOrderCountBeforeTx
        };
      }
    }

    const deliverySettings = await settingsRepo.getDeliverySettings();
    let cLat = Number(customer_lat);
    let cLng = Number(customer_lng);
    if (!isValidCoordinate(cLat, cLng)) {
      return res.status(400).json({ error: 'Please pin your delivery location on the map to calculate delivery distance and charges.' });
    }

    const road = await calculateRoadDistanceKm(deliverySettings.warehouse_lat, deliverySettings.warehouse_lng, cLat, cLng);
    if (deliverySettings.max_delivery_distance_km > 0 && road.distance_km > deliverySettings.max_delivery_distance_km) {
      return res.status(400).json({
        error: `Delivery unavailable beyond ${deliverySettings.max_delivery_distance_km} km from S Kirana store. Your location is ${road.distance_km} km away.`
      });
    }

    // Short-window identical fingerprint duplicate guard
    const requestSig = items
      .map((i: any) => `${Number(i.product_id)}:${Number(i.quantity)}`)
      .sort()
      .join('|');
    const now = Date.now();
    const candidateOrders = customerRecentOrders.filter(o => {
      const orderAgeMs = now - new Date(o.created_at).getTime();
      return (
        orderAgeMs >= 0 &&
        orderAgeMs < 5000 &&
        o.delivery_address === address
      );
    });
    const itemsMapForDup =
      candidateOrders.length > 0 ? await ordersRepo.listItemsForOrders(candidateOrders.map(o => o.id)) : new Map();
    const isDuplicate = candidateOrders.some(o => {
      const existingSig = (itemsMapForDup.get(o.id) || [])
        .map((it: any) => `${Number(it.product_id)}:${Number(it.quantity)}`)
        .sort()
        .join('|');
      return existingSig === requestSig;
    });
    if (isDuplicate) {
      return res.status(409).json({ error: 'Duplicate order detected. You have already placed this order a moment ago.', duplicate: true });
    }

    const adminUsers = await usersRepo.listAdmins();

    const created = await ordersRepo.createTransactional(
      {
        customerId: req.user!.id,
        customerName: recipientName,
        customerPhone: cleanPhone,
        paymentMode: 'COD',
        idempotencyKey: idempotency_key ? String(idempotency_key) : null,
        address,
        landmark: landmark || '',
        pincode: cleanPincode,
        addressDetails: sanitizeAddressDetails(address_details),
        deliveryType: resolvedDeliveryType,
        scheduledDate: cleanScheduledDate,
        timeSlot: cleanTimeSlot,
        slotMeta: resolvedSlotMeta,
        tipAmount: Number(tip_amount) || 0,
        customerLat: cLat,
        customerLng: cLng,
        distanceKm: road.distance_km,
        durationMins: road.duration_mins,
        distanceSource: road.source
      },
      items,
      adminUsers
    );

    await logAudit(
      req.user!.id,
      req.user!.role,
      'ORDER_PLACED',
      'orders',
      created.order.id,
      `Order ${created.order.order_number} placed for ₹${created.order.total_amount} (${created.order.distance_km} km, delivery ₹${created.order.delivery_fee})`
    );

    res.status(201).json({
      message: 'Order placed successfully!',
      order: {
        ...created.order,
        items: created.items
      }
    });
  } catch (err: any) {
    const msg = String(err?.message || 'Failed to place order.');
    if (msg.startsWith('DUPLICATE_ORDER:')) {
      const parts = msg.split(':');
      return res.status(409).json({
        error: parts.slice(2).join(':') || 'Duplicate order prevented. This order has already been submitted.',
        duplicate: true,
        existing_order_id: parts[1] ? Number(parts[1]) : undefined
      });
    }
    console.error('Order placement error:', err);
    res.status(400).json({ error: msg });
  }
});

// Get orders list (Customer sees own orders + delivery_otp; Admin sees all orders with delivery_otp hidden; Rider sees assigned)
app.get('/api/orders', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    let orders: OrderDoc[] = [];
    if (req.user!.role === 'customer') {
      orders = await ordersRepo.list({ customer_id: req.user!.id });
    } else if (req.user!.role === 'rider') {
      orders = await ordersRepo.list({ rider_id: req.user!.id });
    } else if (req.user!.role === 'admin') {
      orders = await ordersRepo.list();
    } else {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const itemsMap =
      orders.length > 0 ? await ordersRepo.listItemsForOrders(orders.map(o => o.id)) : new Map();

    const sanitized = orders.map(o => {
      const isCustomerOwner = req.user!.role === 'customer' && o.customer_id === req.user!.id;
      return {
        ...o,
        delivery_otp: isCustomerOwner ? o.delivery_otp : undefined,
        items: itemsMap.get(o.id) || []
      };
    });

    res.json(sanitized);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Single order details with items
app.get('/api/orders/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const { order, items } = await ordersRepo.findById(id);

    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (req.user!.role === 'rider' && order.rider_id !== req.user!.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (!['customer', 'rider', 'admin'].includes(req.user!.role)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const isCustomerOwner = req.user!.role === 'customer' && order.customer_id === req.user!.id;

    res.json({
      ...order,
      delivery_otp: isCustomerOwner ? order.delivery_otp : undefined,
      items
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Cancel Order & Restore Stock
app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const { reason } = req.body;

    if (req.user!.role === 'rider') {
      return res.status(403).json({ error: 'Delivery partners cannot cancel customer orders.' });
    }

    const { order } = await ordersRepo.findById(id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) {
      return res.status(403).json({ error: 'You cannot cancel another customer’s order.' });
    }
    if (req.user!.role !== 'customer' && req.user!.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const adminUsers = await usersRepo.listAdmins();
    const cancelledOrder = await ordersRepo.cancelOrderTransactional(
      id,
      reason,
      { id: req.user!.id, name: req.user!.name, role: req.user!.role },
      adminUsers
    );

    await logAudit(req.user!.id, req.user!.role, 'ORDER_CANCELLED', 'orders', id, `Cancelled order #${cancelledOrder.order_number}`);
    res.json({ message: 'Order cancelled and stock restored successfully.', order: { ...cancelledOrder, delivery_otp: undefined } });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const ALLOWED_ADMIN_ORDER_TRANSITIONS: Record<string, string[]> = {
  placed: ['confirmed', 'packed', 'dispatched', 'cancelled'],
  confirmed: ['packed', 'dispatched', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  dispatched: ['cancelled'],
  delivered: [],
  cancelled: []
};

app.put('/api/orders/:id/status', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const { status, rejection_reason } = req.body || {};
    if (status === 'delivered') {
      return res.status(400).json({
        error: 'Orders can only be marked delivered after Delivery Boy 4-digit OTP verification.'
      });
    }
    if (!['confirmed', 'packed', 'dispatched', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Invalid order status.' });
    }

    const { order } = await ordersRepo.findById(id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    const allowedNext = ALLOWED_ADMIN_ORDER_TRANSITIONS[order.status] || [];
    if (!allowedNext.includes(status)) {
      return res.status(400).json({
        error: `Invalid order status transition from "${order.status}" to "${status}".`
      });
    }

    if (status === 'cancelled') {
      const adminUsers = await usersRepo.listAdmins();
      const cancelled = await ordersRepo.cancelOrderTransactional(
        id,
        rejection_reason?.trim() || 'Cancelled by S Kirana Admin',
        { id: req.user!.id, name: req.user!.name, role: 'admin' },
        adminUsers
      );
      await logAudit(req.user!.id, 'admin', 'ORDER_CANCELLED', 'orders', id, `Admin cancelled order #${order.order_number}`);
      return res.json({ ...cancelled, delivery_otp: undefined });
    }

    if (status === 'dispatched') {
      if (!order.rider_id) {
        return res.status(400).json({ error: 'Please assign a delivery boy before dispatching this order.' });
      }
      const otp = order.delivery_otp || generateDeliveryOTP();
      const updated = await ordersRepo.dispatchWithOtp(id, otp);
      await logAudit(req.user!.id, 'admin', 'ORDER_DISPATCHED', 'orders', id, `Dispatched order #${order.order_number}`);
      return res.json({ ...updated, delivery_otp: undefined });
    }

    const updated = await ordersRepo.updateStatus(id, status);
    if (updated) {
      await logAudit(req.user!.id, 'admin', 'ORDER_STATUS_UPDATED', 'orders', id, `Updated order #${order.order_number} to ${status}`);
    }
    res.json(updated ? { ...updated, delivery_otp: undefined } : updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/orders/:id/assign-rider', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const riderId = parsePositiveIntId(req.body?.rider_id);
    if (!riderId) {
      return res.status(400).json({ error: 'Valid delivery partner ID is required.' });
    }
    const rider = await usersRepo.findById(riderId);
    if (!rider || rider.role !== 'rider' || rider.is_active === false) {
      return res.status(404).json({ error: 'Active delivery partner not found.' });
    }
    const updated = await ordersRepo.assignRider(id, { id: rider.id, name: rider.name, phone: rider.phone });
    if (!updated) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    await logAudit(req.user!.id, 'admin', 'ORDER_RIDER_ASSIGNED', 'orders', id, `Assigned delivery boy ${rider.name} to order #${updated.order_number}`);
    res.json({ ...updated, delivery_otp: undefined });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/orders/:id/delivery-fee', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const fee = Number(req.body?.delivery_fee);
    if (!Number.isFinite(fee) || fee < 0) {
      return res.status(400).json({ error: 'Delivery fee must be a valid non-negative number.' });
    }
    const updated = await ordersRepo.updateDeliveryFee(id, Math.round(fee * 100) / 100);
    if (!updated) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    await logAudit(req.user!.id, 'admin', 'ORDER_DELIVERY_FEE_UPDATED', 'orders', id, `Overrode delivery fee on order #${updated.order_number} to ₹${updated.delivery_fee}`);
    res.json({ ...updated, delivery_otp: undefined });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/orders/:id/dispatch', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const riderIdRaw = req.body?.rider_id;
    const { order } = await ordersRepo.findById(id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.status === 'delivered' || order.status === 'cancelled') {
      return res.status(400).json({ error: `Cannot dispatch an order that is already ${order.status}.` });
    }

    if (riderIdRaw !== undefined && riderIdRaw !== null && riderIdRaw !== '') {
      const parsed = parsePositiveIntId(riderIdRaw);
      if (!parsed) {
        return res.status(400).json({ error: 'Valid delivery partner ID is required.' });
      }
      const rider = await usersRepo.findById(parsed);
      if (!rider || rider.role !== 'rider' || rider.is_active === false) {
        return res.status(404).json({ error: 'Selected active delivery partner not found.' });
      }
      await ordersRepo.assignRider(id, { id: rider.id, name: rider.name, phone: rider.phone });
    }

    const otp = generateDeliveryOTP();
    const updated = await ordersRepo.dispatchWithOtp(id, otp);
    await logAudit(req.user!.id, 'admin', 'ORDER_DISPATCHED_OTP', 'orders', id, `Dispatched order #${updated.order_number} with 4-digit customer OTP`);
    res.json({
      message: 'Order dispatched! 4-digit delivery OTP has been sent to the customer.',
      order: { ...updated, delivery_otp: undefined }
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Admin Delivery Partner (Rider) Management
app.get('/api/admin/riders', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [riders, orders] = await Promise.all([usersRepo.listRiders(), ordersRepo.list()]);
    const list = riders.map(({ password_hash: _pw, ...rider }) => {
      const assigned = orders.filter(o => o.rider_id === rider.id);
      const activeCount = assigned.filter(o => ['confirmed', 'packed', 'dispatched'].includes(o.status)).length;
      const deliveredCount = assigned.filter(o => o.status === 'delivered').length;
      const cashInHand = assigned
        .filter(o => o.status === 'delivered' && o.cod_collected && !o.cod_reconciled)
        .reduce((s, o) => s + Number(o.total_amount || 0), 0);
      return {
        ...rider,
        active_deliveries: activeCount,
        delivered_count: deliveredCount,
        cash_in_hand: Math.round(cashInHand * 100) / 100
      };
    });
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/admin/riders', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, phone, password, address } = req.body || {};
    const cleanPhone = normalizePhone(phone);
    const cleanPassword = typeof password === 'string' ? password.trim() : '';
    if (!name?.trim() || cleanPhone.length < 10 || cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Name, valid 10-digit mobile number, and password (min 6 chars) are required.' });
    }
    const existing = await usersRepo.findByPhoneAndRole(cleanPhone, 'rider');
    if (existing) {
      return res.status(400).json({ error: 'A delivery partner with this mobile number already exists.' });
    }
    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    const rider = await usersRepo.create({
      phone: cleanPhone,
      name: String(name).trim(),
      email: null,
      role: 'rider',
      password_hash: passwordHash,
      address: address ? String(address).trim() : null,
      landmark: null,
      city: '',
      pincode: '',
      is_active: true,
      created_at: new Date().toISOString()
    });
    const { password_hash: _pw, ...safeRider } = rider;
    await logAudit(req.user!.id, 'admin', 'RIDER_CREATED', 'users', rider.id, `Added delivery partner ${rider.name} (${cleanPhone})`);
    res.status(201).json(safeRider);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/riders/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid delivery partner ID.' });
    const existing = await usersRepo.findById(id);
    if (!existing || existing.role !== 'rider') {
      return res.status(404).json({ error: 'Delivery partner not found.' });
    }
    const { name, phone, is_active, address } = req.body || {};
    const patch: Partial<UserDoc> = {};
    if (name !== undefined && String(name).trim()) patch.name = String(name).trim();
    if (phone !== undefined) {
      const cleanPhone = normalizePhone(phone);
      if (cleanPhone.length < 10) return res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      patch.phone = cleanPhone;
    }
    if (is_active !== undefined) patch.is_active = Boolean(is_active);
    if (address !== undefined) patch.address = address ? String(address).trim() : null;

    const updated = await usersRepo.update(id, patch);
    if (!updated) return res.status(404).json({ error: 'Delivery partner not found.' });
    const { password_hash: _pw, ...safeRider } = updated;
    await logAudit(req.user!.id, 'admin', 'RIDER_UPDATED', 'users', id, `Updated delivery partner ${updated.name}`);
    res.json(safeRider);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/admin/riders/:id/reset-password', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid delivery partner ID.' });
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password.trim() : '';
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const existing = await usersRepo.findById(id);
    if (!existing || existing.role !== 'rider') {
      return res.status(404).json({ error: 'Delivery partner not found.' });
    }
    const newHash = await bcrypt.hash(newPassword, 10);
    const nextVersion = (typeof existing.token_version === 'number' ? existing.token_version : 0) + 1;
    await usersRepo.update(id, {
      password_hash: newHash,
      password_changed_at: new Date().toISOString(),
      token_version: nextVersion
    });
    await logAudit(req.user!.id, 'admin', 'RIDER_PASSWORD_RESET', 'users', id, `Reset password for delivery partner ${existing.name}`);
    res.json({ message: `Password reset successfully for ${existing.name}.` });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin Dashboard Analytics & Statistics
app.get('/api/admin/stats', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [orders, allProducts, riders, customers, complaints, suppliers] = await Promise.all([
      ordersRepo.list(),
      productsRepo.list({ includeInactive: true, includeWholesale: true }),
      usersRepo.listRiders(),
      usersRepo.listCustomers(),
      complaintsRepo.listAll(),
      suppliersRepo.list()
    ]);

    const placedCount = orders.filter(o => o.status === 'placed').length;
    const confirmedCount = orders.filter(o => o.status === 'confirmed').length;
    const packedCount = orders.filter(o => o.status === 'packed').length;
    const dispatchedCount = orders.filter(o => o.status === 'dispatched').length;
    const deliveredCount = orders.filter(o => o.status === 'delivered').length;
    const cancelledCount = orders.filter(o => o.status === 'cancelled').length;

    const deliveredOrders = orders.filter(o => o.status === 'delivered');
    const totalRevenue = Math.round(deliveredOrders.reduce((sum, o) => sum + Number(o.total_amount), 0) * 100) / 100;
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayRevenue = Math.round(
      deliveredOrders
        .filter(o => (o.cod_collected_at || o.updated_at || o.created_at || '').startsWith(todayStr))
        .reduce((sum, o) => sum + Number(o.total_amount), 0) * 100
    ) / 100;
    const unreconciledCash = Math.round(
      deliveredOrders
        .filter(o => o.cod_collected && !o.cod_reconciled)
        .reduce((sum, o) => sum + Number(o.total_amount), 0) * 100
    ) / 100;

    const activeProducts = allProducts.filter(p => p.is_active !== false && !p.is_deleted);
    const outOfStock = activeProducts.filter(p => p.stock === 0).length;
    const lowStock = activeProducts.filter(p => p.stock > 0 && p.stock <= 10).length;
    const totalUnits = activeProducts.reduce((sum, p) => sum + Number(p.stock), 0);

    const lowStockItems = activeProducts
      .filter(p => p.stock <= 10)
      .sort((a, b) => a.stock - b.stock)
      .slice(0, 10);

    const recentOrders = orders.slice(0, 8).map(o => ({
      ...o,
      delivery_otp: undefined
    }));

    const pendingOrdersCount = placedCount + confirmedCount + packedCount;
    const openComplaintsCount = complaints.filter(c => c.status === 'open' || c.status === 'in_review').length;
    const activeRidersCount = riders.filter(r => r.is_active !== false).length;

    res.json({
      orders: {
        total_orders: orders.length,
        placed_count: placedCount,
        confirmed_count: confirmedCount,
        packed_count: packedCount,
        dispatched_count: dispatchedCount,
        delivered_count: deliveredCount,
        cancelled_count: cancelledCount,
        total_revenue: totalRevenue,
        today_revenue: todayRevenue,
        unreconciled_cash: unreconciledCash
      },
      inventory: {
        total_products: activeProducts.length,
        out_of_stock: outOfStock,
        low_stock: lowStock,
        total_units_in_stock: totalUnits
      },
      platform: {
        total_customers: customers.length,
        total_riders: riders.length,
        active_riders: activeRidersCount,
        total_suppliers: suppliers.length,
        total_products: allProducts.length,
        active_products: activeProducts.length,
        total_orders: orders.length,
        pending_orders: pendingOrdersCount,
        dispatched_orders: dispatchedCount,
        completed_orders: deliveredCount,
        cancelled_orders: cancelledCount,
        total_complaints: complaints.length,
        open_complaints: openComplaintsCount
      },
      lowStockItems,
      recentOrders
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin Reports (Sales, Category Volume, Daily Trend)
app.get('/api/admin/reports', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orders = await ordersRepo.list();
    const deliveredOrders = orders.filter(o => o.status === 'delivered');

    const itemsMap = deliveredOrders.length > 0
      ? await ordersRepo.listItemsForOrders(deliveredOrders.map(o => o.id))
      : new Map();
    const deliveredItems = Array.from(itemsMap.values()).flat();

    const products = await productsRepo.list({ includeInactive: true, includeWholesale: true });
    const prodMap = new Map(products.map(p => [p.id, p]));

    const catSalesMap: Record<string, { units: number; revenue: number }> = {};
    for (const it of deliveredItems) {
      const prod = prodMap.get(it.product_id);
      const catName = prod?.category_name || 'Grocery';
      if (!catSalesMap[catName]) catSalesMap[catName] = { units: 0, revenue: 0 };
      catSalesMap[catName].units += Number(it.quantity) || 1;
      catSalesMap[catName].revenue += Number(it.total) || 0;
    }

    const categorySales = Object.entries(catSalesMap)
      .map(([category, d]) => ({ category, units_sold: d.units, revenue: d.revenue }))
      .sort((a, b) => b.revenue - a.revenue);

    const inventoryLogs = await productsRepo.listInventoryLogs(25);

    res.json({
      categorySales,
      inventoryLogs
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Audit Logs
app.get('/api/admin/audit-logs', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const requestedLimit = Number(req.query.limit) || 100;
    const safeLimit = Math.min(200, Math.max(10, requestedLimit));
    const logs = await auditLogsRepo.list(safeLimit);
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Suppliers & Purchase Orders (Wholesale Stock Receiving)
app.get('/api/suppliers', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await suppliersRepo.list();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/suppliers', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, phone, contact_person, email, address, city, gst_number } = req.body || {};
    if (!name?.trim() || !phone?.trim()) {
      return res.status(400).json({ error: 'Supplier name and phone number are required.' });
    }
    const created = await suppliersRepo.create({
      name: String(name).trim(),
      phone: normalizePhone(phone) || String(phone).trim(),
      contact_person: contact_person ? String(contact_person).trim() : '',
      email: email ? String(email).trim() : null,
      address: address ? String(address).trim() : '',
      city: city ? String(city).trim() : '',
      gst_number: gst_number ? String(gst_number).trim() : ''
    });
    await logAudit(req.user!.id, 'admin', 'SUPPLIER_CREATED', 'suppliers', created.id, `Added supplier "${created.name}"`);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/purchase-orders', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await purchaseOrdersRepo.list();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/purchase-orders', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { supplier_id, items, notes } = req.body || {};
    const supId = parsePositiveIntId(supplier_id);
    if (!supId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Valid supplier and at least one line item are required.' });
    }
    const parsedEntries: Array<{ pid: number; qty: number; rawCost: unknown }> = [];
    for (const rawItem of items) {
      const pid = parsePositiveIntId(rawItem?.product_id);
      const qty = Number(rawItem?.quantity);
      const rawCost = rawItem?.cost_price ?? rawItem?.unit_cost;
      if (!pid || !Number.isFinite(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Each purchase order item needs a valid product and positive quantity.' });
      }
      parsedEntries.push({ pid, qty, rawCost });
    }
    const uniquePoProdIds = Array.from(new Set(parsedEntries.map(e => e.pid)));
    const fetchedPoProds = await Promise.all(uniquePoProdIds.map(pid => productsRepo.findById(pid)));
    const poProdMap = new Map<number, ProductDoc | null>();
    uniquePoProdIds.forEach((pid, idx) => poProdMap.set(pid, fetchedPoProds[idx]));

    const normalizedItems: { product_id: number; product_name: string; quantity: number; cost_price: number }[] = [];
    for (const entry of parsedEntries) {
      const prod = poProdMap.get(entry.pid);
      if (!prod || prod.is_deleted) {
        return res.status(404).json({ error: `Product #${entry.pid} not found.` });
      }
      const costPrice = entry.rawCost !== undefined && entry.rawCost !== null && entry.rawCost !== ''
        ? Number(entry.rawCost)
        : Number(prod.purchase_cost || prod.price || 0);
      if (!Number.isFinite(costPrice) || costPrice < 0) {
        return res.status(400).json({ error: `Invalid purchase cost for "${prod.name}".` });
      }
      normalizedItems.push({
        product_id: entry.pid,
        product_name: prod.name,
        quantity: Math.round(entry.qty * 100) / 100,
        cost_price: Math.round(costPrice * 100) / 100
      });
    }
    const po = await purchaseOrdersRepo.create(supId, normalizedItems, notes);
    await logAudit(req.user!.id, 'admin', 'PURCHASE_ORDER_CREATED', 'purchase_orders', po.id, `Created PO #${po.po_number} for ₹${po.total_amount}`);
    res.status(201).json(po);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/purchase-orders/:id/receive', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid purchase order ID.' });
    const updated = await purchaseOrdersRepo.receive(id);
    await logAudit(req.user!.id, 'admin', 'PURCHASE_ORDER_RECEIVED', 'purchase_orders', id, `Received stock for PO #${updated.po_number}`);
    res.json({ message: 'Purchase order received and product inventory updated!', purchase_order: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Rider Portal (Assigned Deliveries, 4-digit OTP Verification, Failure Reporting & COD Summary)
app.get('/api/rider/assigned-orders', requireAuth, requireRole(['rider']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orders = await ordersRepo.list({ rider_id: req.user!.id });
    const itemsMap = orders.length > 0 ? await ordersRepo.listItemsForOrders(orders.map(o => o.id)) : new Map();
    res.json(
      orders.map(o => ({
        ...o,
        delivery_otp: undefined,
        items: itemsMap.get(o.id) || []
      }))
    );
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/rider/orders/:id/verify-otp-deliver', requireAuth, requireRole(['rider']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const otp = String(req.body?.otp || '').trim();
    if (!/^\d{4}$/.test(otp)) {
      return res.status(400).json({ error: 'Please enter the 4-digit customer Delivery OTP.' });
    }
    const result = await ordersRepo.verifyOtpAndDeliverTransactional(id, req.user!.id, otp);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    await logAudit(req.user!.id, 'rider', 'ORDER_DELIVERED_OTP', 'orders', id, `Rider ${req.user!.name} verified OTP and delivered order #${result.order.order_number}`);
    res.json({
      message: 'Delivery verified and marked as completed! COD cash recorded.',
      order: { ...result.order, delivery_otp: undefined }
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/rider/orders/:id/report-failed', requireAuth, requireRole(['rider']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order ID.' });
    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      return res.status(400).json({ error: 'Please provide a failure reason.' });
    }
    const updated = await ordersRepo.reportDeliveryFailure(id, req.user!.id, reason);
    await logAudit(req.user!.id, 'rider', 'ORDER_DELIVERY_FAILED', 'orders', id, `Rider reported delivery issue on #${updated.order_number}: ${reason}`);
    res.json({ message: 'Delivery issue reported to Admin.', order: { ...updated, delivery_otp: undefined } });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/rider/cod-summary', requireAuth, requireRole(['rider']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [orders, recSnap] = await Promise.all([
      ordersRepo.list({ rider_id: req.user!.id }),
      getDocs(query(collection(firestoreDb, 'cod_reconciliations'), where('rider_id', '==', req.user!.id)))
    ]);
    const reconciliations = recSnap.docs
      .map(d => d.data() as any)
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

    const collectedOrders = orders.filter(o => o.status === 'delivered' && o.cod_collected);
    const unreconciledOrders = collectedOrders.filter(o => !o.cod_reconciled);
    const cashInHand = Math.round(unreconciledOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0) * 100) / 100;
    const totalCollected = Math.round(collectedOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0) * 100) / 100;
    const totalTips = Math.round(collectedOrders.reduce((s, o) => s + Number(o.tip_amount || 0), 0) * 100) / 100;
    const totalReconciled = Math.round(reconciliations.reduce((s, r) => s + Number(r.total_amount || 0), 0) * 100) / 100;
    res.json({
      summary: {
        total_collected_orders: collectedOrders.length,
        total_cash_collected: totalCollected,
        total_tips_collected: totalTips,
        pending_reconcile_orders: unreconciledOrders.length,
        cash_in_hand: cashInHand,
        reconciled_orders: collectedOrders.length - unreconciledOrders.length,
        reconciled_amount: totalReconciled
      },
      pendingOrders: unreconciledOrders.map(o => ({ ...o, delivery_otp: undefined })),
      reconciliations
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// Admin COD Reconciliation Routes
app.get('/api/admin/cod-pending', requireAuth, requireRole(['admin']), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await codReconciliationsRepo.getPendingPerRider();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/admin/cod-reconcile', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const riderId = parsePositiveIntId(req.body?.rider_id);
    const notes = req.body?.notes ? String(req.body.notes).trim() : undefined;
    if (!riderId) {
      return res.status(400).json({ error: 'Valid delivery partner ID is required.' });
    }
    const rec = await codReconciliationsRepo.reconcileRider(riderId, req.user!.id, notes);
    await logAudit(req.user!.id, 'admin', 'COD_RECONCILED', 'cod_reconciliations', rec.id, `Reconciled ₹${rec.total_amount} COD cash from rider ${rec.rider_name}`);
    res.json({ message: `Reconciled ₹${rec.total_amount} from ${rec.rider_name}.`, reconciliation: rec });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Notifications
app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await notificationsRepo.listForUser(req.user!.id);
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid notification ID.' });
    const ok = await notificationsRepo.markRead(id, req.user!.id);
    res.json({ success: ok });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/notifications/mark-all-read', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await notificationsRepo.markAllRead(req.user!.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Favorites (Wishlist & Quick-Add)
// ----------------------------------------------------
app.get('/api/favorites', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const favs = await favoritesRepo.listForCustomer(req.user!.id);
    res.json(favs);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/favorites/:productId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const productId = parsePositiveIntId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Invalid product ID.' });
    const isAdded = await favoritesRepo.toggle(req.user!.id, productId);
    res.json({
      is_favorite: isAdded,
      message: isAdded ? 'Added to favorites' : 'Removed from favorites'
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Product Reviews & Ratings (1-5 Stars + Verified Purchase Check)
// ----------------------------------------------------
app.get('/api/products/:productId/reviews', async (req: Request, res: Response) => {
  try {
    const productId = parsePositiveIntId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Invalid product ID.' });
    const result = await reviewsRepo.listForProduct(productId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/products/:productId/reviews', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const productId = parsePositiveIntId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Invalid product ID.' });
    const { rating, review_text } = req.body;

    const numRating = parseInt(rating, 10);
    if (isNaN(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ error: 'Please give a star rating between 1 and 5.' });
    }

    if (!review_text || !review_text.trim()) {
      return res.status(400).json({ error: 'Please write a brief review of the product.' });
    }

    // Verified purchase check
    const customerOrders = await ordersRepo.list({ customer_id: req.user!.id });
    const deliveredOrders = customerOrders.filter(o => o.status === 'delivered');

    let isVerifiedPurchase = false;
    let verifiedOrderId: number | null = null;

    if (deliveredOrders.length > 0) {
      const itemsSnap = await getDocs(query(collection(firestoreDb, 'order_items'), where('product_id', '==', productId)));
      const productItems = itemsSnap.docs.map(d => d.data());
      const deliveredIds = new Set(deliveredOrders.map(o => o.id));
      const match = productItems.find(i => deliveredIds.has(i.order_id));
      if (match) {
        isVerifiedPurchase = true;
        verifiedOrderId = match.order_id;
      }
    }

    const review = await reviewsRepo.create({
      product_id: productId,
      customer_id: req.user!.id,
      customer_name: req.user!.name,
      order_id: verifiedOrderId,
      rating: numRating,
      review_text: review_text.trim(),
      status: 'approved'
    });

    await logAudit(
      req.user!.id,
      req.user!.role,
      'PRODUCT_REVIEW_ADDED',
      'reviews',
      review.id,
      `User ${req.user!.name} rated product ${productId} ${numRating} stars`
    );

    res.status(201).json({
      message: 'Thank you for your rating & review!',
      review
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/reviews', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await reviewsRepo.listAll();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/reviews/:id/status', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid review ID.' });
    const { status } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Status must be approved or rejected.' });
    }

    const updated = await reviewsRepo.updateStatus(id, status);
    if (!updated) return res.status(404).json({ error: 'Review not found.' });

    await logAudit(req.user!.id, 'admin', 'REVIEW_MODERATED', 'reviews', id, `Review status changed to ${status}`);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.delete('/api/admin/reviews/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid review ID.' });
    await reviewsRepo.deleteReview(id);
    await logAudit(req.user!.id, 'admin', 'REVIEW_DELETED', 'reviews', id, 'Deleted review');
    res.json({ success: true, message: 'Review deleted successfully.' });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

// ----------------------------------------------------
// Complaints / Reported Problems (Customers & Delivery Boys -> Admin)
// ----------------------------------------------------
app.post('/api/complaints', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { subject, description, order_id, product_id } = req.body;
    if (!subject?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Subject and problem description are required.' });
    }

    let parsedOrderId: number | null = null;
    let orderNumber: string | null = null;
    if (order_id !== undefined && order_id !== null && order_id !== '') {
      parsedOrderId = parsePositiveIntId(order_id);
      if (!parsedOrderId) {
        return res.status(400).json({ error: 'Invalid referenced order ID.' });
      }
      const { order } = await ordersRepo.findById(parsedOrderId);
      if (!order) {
        return res.status(404).json({ error: 'Referenced order not found.' });
      }
      if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) {
        return res.status(403).json({ error: 'Forbidden: You can only report issues on your own orders.' });
      }
      if (req.user!.role === 'rider' && order.rider_id !== req.user!.id) {
        return res.status(403).json({ error: 'Forbidden: You can only report issues on orders assigned to you.' });
      }
      orderNumber = order.order_number;
    }

    let parsedProductId: number | null = null;
    let productName: string | null = null;
    if (product_id !== undefined && product_id !== null && product_id !== '') {
      parsedProductId = parsePositiveIntId(product_id);
      if (!parsedProductId) {
        return res.status(400).json({ error: 'Invalid referenced product ID.' });
      }
      const prod = await productsRepo.findById(parsedProductId);
      if (!prod) {
        return res.status(404).json({ error: 'Referenced product not found.' });
      }
      productName = prod.name;
    }

    const complaint = await complaintsRepo.create({
      reporter_id: req.user!.id,
      reporter_name: req.user!.name,
      reporter_phone: req.user!.phone,
      reporter_role: req.user!.role,
      store_id: null,
      store_name: 'S Kirana',
      order_id: parsedOrderId,
      order_number: orderNumber,
      product_id: parsedProductId,
      product_name: productName,
      subject: String(subject).trim(),
      description: String(description).trim(),
      status: 'open',
      admin_notes: null,
      resolved_at: null
    });

    const admins = await usersRepo.listAdmins();
    for (const adm of admins) {
      await notificationsRepo.create({
        user_id: adm.id,
        title: 'New Issue Reported 📋',
        message: `${req.user!.name} (${req.user!.role}) reported: ${complaint.subject}`,
        type: 'complaint'
      });
    }

    await logAudit(req.user!.id, req.user!.role, 'COMPLAINT_SUBMITTED', 'complaints', complaint.id, complaint.subject);
    res.status(201).json(complaint);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/complaints/my', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await complaintsRepo.listByReporter(req.user!.id);
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/customers', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const customers = await usersRepo.listCustomers();
    const orders = await ordersRepo.list();
    const statsByCustomer: Record<number, { orders: number; total_spent: number }> = {};
    for (const o of orders) {
      if (!statsByCustomer[o.customer_id]) {
        statsByCustomer[o.customer_id] = { orders: 0, total_spent: 0 };
      }
      statsByCustomer[o.customer_id].orders++;
      if (o.status !== 'cancelled') {
        statsByCustomer[o.customer_id].total_spent += Number(o.total_amount || 0);
      }
    }

    res.json(
      customers.map(({ password_hash: _pw, ...safeUser }) => ({
        id: safeUser.id,
        name: safeUser.name,
        role: safeUser.role,
        phone: maskPhone(safeUser.phone),
        masked_phone: maskPhone(safeUser.phone),
        address: maskAddress(safeUser.address),
        masked_address: maskAddress(safeUser.address),
        city: safeUser.city,
        pincode: safeUser.pincode,
        is_active: safeUser.is_active,
        created_at: safeUser.created_at,
        order_count: statsByCustomer[safeUser.id]?.orders || 0,
        total_spent: Math.round((statsByCustomer[safeUser.id]?.total_spent || 0) * 100) / 100
      }))
    );
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/customers/:id/orders', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid customer ID.' });
    const customer = await usersRepo.findById(id);
    if (!customer || customer.role !== 'customer') {
      return res.status(404).json({ error: 'Customer not found.' });
    }

    const [orders, allComplaints] = await Promise.all([
      ordersRepo.list({ customer_id: id }),
      complaintsRepo.listByReporter(id)
    ]);
    const itemsMap = await ordersRepo.listItemsForOrders(orders.map(o => o.id));

    const totalSpent = orders
      .filter(o => o.status !== 'cancelled')
      .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

    res.json({
      customer: {
        id: customer.id,
        name: customer.name,
        role: customer.role,
        phone: maskPhone(customer.phone),
        masked_phone: maskPhone(customer.phone),
        address: maskAddress(customer.address),
        masked_address: maskAddress(customer.address),
        city: customer.city,
        pincode: customer.pincode,
        is_active: customer.is_active,
        created_at: customer.created_at,
        order_count: orders.length,
        total_spent: Math.round(totalSpent * 100) / 100
      },
      orders: orders.map(o => ({
        ...o,
        customer_phone: maskPhone(o.customer_phone),
        delivery_address: maskAddress(o.delivery_address),
        delivery_otp: undefined,
        items: itemsMap.get(o.id) || []
      })),
      complaints: allComplaints
    });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/customers/:id/status', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid customer ID.' });
    const { is_active } = req.body;
    const customer = await usersRepo.findById(id);
    if (!customer || customer.role !== 'customer') {
      return res.status(404).json({ error: 'Customer not found.' });
    }
    const updated = await usersRepo.update(id, { is_active: Boolean(is_active) });
    if (!updated) return res.status(404).json({ error: 'Customer not found.' });
    await logAudit(req.user!.id, 'admin', 'CUSTOMER_STATUS_UPDATED', 'users', id, `Customer ${customer.name} is_active=${Boolean(is_active)}`);
    res.json({
      id: updated.id,
      name: updated.name,
      role: updated.role,
      phone: maskPhone(updated.phone),
      masked_phone: maskPhone(updated.phone),
      address: maskAddress(updated.address),
      city: updated.city,
      pincode: updated.pincode,
      is_active: updated.is_active,
      created_at: updated.created_at
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/admin/categories', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await categoriesRepo.list(true);
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.post('/api/admin/categories', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, description, image_url, display_order } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Category name is required.' });
    }
    const cleanName = String(name).trim();
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `cat-${Date.now()}`;
    const cleanImg = image_url ? sanitizeImageValue(image_url) : '';
    const created = await categoriesRepo.create({
      name: cleanName,
      slug,
      description: description?.trim() || '',
      image_url: cleanImg || '',
      display_order: Number(display_order) || 10,
      is_active: true
    });
    await logAudit(req.user!.id, 'admin', 'CATEGORY_CREATED', 'categories', created.id, `Created category ${cleanName}`);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/categories/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid category ID.' });
    const existing = await categoriesRepo.findById(id);
    if (!existing) return res.status(404).json({ error: 'Category not found.' });

    const { name, description, image_url, display_order, is_active } = req.body;
    const cleanImg = image_url !== undefined ? (image_url ? sanitizeImageValue(image_url) : '') : undefined;
    const updated = await categoriesRepo.update(id, {
      ...(name ? { name: String(name).trim(), slug: String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') } : {}),
      ...(description !== undefined ? { description: String(description).trim() } : {}),
      ...(cleanImg !== undefined ? { image_url: cleanImg || '' } : {}),
      ...(display_order !== undefined ? { display_order: Number(display_order) } : {}),
      ...(is_active !== undefined ? { is_active: Boolean(is_active) } : {})
    });
    if (!updated) return res.status(404).json({ error: 'Category not found.' });
    const actionName =
      is_active !== undefined && Boolean(is_active) !== (existing.is_active !== false)
        ? Boolean(is_active)
          ? 'CATEGORY_ACTIVATED'
          : 'CATEGORY_DEACTIVATED'
        : 'CATEGORY_UPDATED';
    await logAudit(req.user!.id, 'admin', actionName, 'categories', id, `Updated category ${updated.name} (active=${updated.is_active !== false})`);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/categories/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid category ID.' });
    const allProducts = await productsRepo.list({ includeInactive: true, includeWholesale: true });
    if (allProducts.some(p => Number(p.category_id) === id)) {
      return res.status(400).json({
        error: 'Cannot delete a category linked to existing products. Deactivate it instead so existing products remain intact.'
      });
    }
    const ok = await categoriesRepo.remove(id);
    if (!ok) return res.status(404).json({ error: 'Category not found.' });
    await logAudit(req.user!.id, 'admin', 'CATEGORY_DELETED', 'categories', id, `Deleted category #${id}`);
    res.json({ message: 'Category deleted.' });
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.get('/api/admin/complaints', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = await complaintsRepo.listAll();
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: safeServerError(err) });
  }
});

app.put('/api/admin/complaints/:id', requireAuth, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid complaint ID.' });
    const { status, admin_notes } = req.body;
    if (!['open', 'in_review', 'resolved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid complaint status.' });
    }
    const updated = await complaintsRepo.update(id, {
      status,
      ...(admin_notes !== undefined ? { admin_notes: String(admin_notes).trim() } : {}),
      resolved_at: status === 'resolved' || status === 'rejected' ? new Date().toISOString() : null
    });
    if (!updated) return res.status(404).json({ error: 'Complaint not found.' });

    await notificationsRepo.create({
      user_id: updated.reporter_id,
      title: `Support Ticket ${status.replace('_', ' ').toUpperCase()}`,
      message: `Your issue "${updated.subject}" was updated by Admin.${updated.admin_notes ? ` Note: ${updated.admin_notes}` : ''}`,
      type: 'complaint'
    });

    await logAudit(req.user!.id, 'admin', 'COMPLAINT_UPDATED', 'complaints', id, `Complaint #${id} set to ${status}`);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// 404 handler for unmatched API routes
app.all('/api/*', (req: Request, res: Response) => {
  res.status(404).json({ error: `API route ${req.method} ${req.path} not found.` });
});

// ----------------------------------------------------
// Frontend Serving Setup (Dev via Vite middlewares, Prod via Express static)
// ----------------------------------------------------
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      if (url.startsWith('/api')) {
        return next();
      }
      try {
        const indexHtmlPath = path.resolve(__dirname, 'index.html');
        if (fs.existsSync(indexHtmlPath)) {
          let template = fs.readFileSync(indexHtmlPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
        } else {
          next();
        }
      } catch (e: any) {
        if (vite.ssrFixStacktrace) {
          vite.ssrFixStacktrace(e);
        }
        next(e);
      }
    });
  } else {
    const distPath =
      [
        path.resolve(__dirname, 'dist'),
        path.resolve(process.cwd(), 'dist'),
        __dirname
      ].find(p => fs.existsSync(path.resolve(p, 'index.html'))) || path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  // Global Express JSON error handler for malformed payloads or unexpected middleware errors
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const message = status >= 500 ? safeServerError(err) : (err?.message || 'Bad request');
    res.status(status).json({ error: message });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 S Kirana server running on port ${PORT} (${isProduction ? 'Production' : 'Development'})`);
    console.log(`📍 Serving S Kirana Grocery Delivery with Cloud Firestore`);
  });
}

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const isDirectRun = !isServerless && process.env.IS_TEST_SUITE !== 'true' && process.env.NODE_ENV !== 'test';
if (isDirectRun) {
  startServer().catch(err => {
    console.error('Failed to start server:', err);
  });
}

export default app;

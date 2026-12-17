import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { usersRepo, auditLogsRepo, StructuredAddressDoc } from './firestoreDb.ts';

let jwtSecretConfiguredFromEnv = false;

function resolveJwtSecret(): string {
  const configured = (process.env.JWT_SECRET || '').trim();
  const isProduction = process.env.NODE_ENV === 'production';
  const insecureDefaults = new Set([
    'fmp_karanja_lad_supermart_jwt_secure_secret_2026_xyz',
    'secret',
    'changeme',
    'jwt_secret',
    'your_jwt_secret',
    'replace_with_32_char_secret',
    'default_secret'
  ]);

  const minLength = isProduction ? 32 : 16;
  if (configured && configured.length >= minLength && !insecureDefaults.has(configured)) {
    jwtSecretConfiguredFromEnv = true;
    return configured;
  }

  if (isProduction && process.env.IS_TEST_SUITE !== 'true') {
    console.warn(
      '⚠️ SECURITY WARNING: JWT_SECRET is missing or weak (<32 chars) in production. Using an ephemeral runtime CSPRNG secret; set JWT_SECRET in production environment variables for persistent sessions across restarts/instances.'
    );
  }

  // Ephemeral per-process CSPRNG secret (never hardcoded; keeps public catalog endpoints available)
  return crypto.randomBytes(32).toString('hex');
}

export function isJwtSecretConfigured(): boolean {
  return jwtSecretConfiguredFromEnv;
}

const JWT_SECRET = resolveJwtSecret();

export interface AuthUser {
  id: number;
  phone: string;
  name: string;
  role: 'customer' | 'admin' | 'rider';
  address?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
  address_details?: StructuredAddressDoc | null;
  lat?: number | null;
  lng?: number | null;
  is_active?: boolean;
  token_version?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function extractAuthToken(req: Request): string | undefined {
  let token: string | undefined;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  }

  // Also support HttpOnly session cookie if Authorization header is not provided
  if (!token && req.headers.cookie) {
    const cookies = req.headers.cookie.split(';').reduce((acc: Record<string, string>, item) => {
      const parts = item.trim().split('=');
      const key = parts[0]?.trim();
      const val = parts.slice(1).join('=').trim();
      if (key && val) acc[key] = decodeURIComponent(val);
      return acc;
    }, {});
    token = cookies['token'] || cookies['s_kirana_token'] || cookies['fmp_supermart_token'] || cookies['fmp_token'];
  }

  return token;
}

export function verifyTokenUserId(token: string): number | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as any;
    const userId = Number(decoded?.id);
    return Number.isInteger(userId) && userId > 0 ? userId : null;
  } catch {
    return null;
  }
}

export function generateToken(user: AuthUser): string {
  return jwt.sign(
    {
      id: user.id,
      phone: user.phone,
      name: user.name,
      role: user.role,
      tv: typeof user.token_version === 'number' ? user.token_version : 0
    },
    JWT_SECRET,
    { expiresIn: '30d', algorithm: 'HS256' }
  );
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractAuthToken(req);

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please login.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as any;
    const userId = Number(decoded?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ error: 'Invalid authentication token.' });
    }

    // Strictly look up authenticated user by verified ID (never fall back to mutable phone/role)
    const user = await usersRepo.findById(userId);

    if (!user || user.is_active === false) {
      return res.status(401).json({ error: 'User account not found or deactivated.' });
    }

    if (!['customer', 'admin', 'rider'].includes(user.role)) {
      return res.status(403).json({ error: 'Account role is not supported on S Kirana.' });
    }

    // Invalidate JWTs revoked via explicit logout or password reset
    const currentVersion = typeof user.token_version === 'number' ? user.token_version : 0;
    if (
      (typeof decoded.tv === 'number' && decoded.tv !== currentVersion) ||
      (decoded.tv === undefined && currentVersion > 0)
    ) {
      return res.status(401).json({ error: 'Session invalidated. Please login again.' });
    }

    // Invalidate JWTs issued before an administrative password reset
    if (user.password_changed_at && typeof decoded.iat === 'number') {
      const changedAtMs = new Date(user.password_changed_at).getTime();
      if (Number.isFinite(changedAtMs) && decoded.iat * 1000 < changedAtMs - 1000) {
        return res.status(401).json({ error: 'Session invalidated after password reset. Please login again.' });
      }
    }

    req.user = {
      id: user.id,
      phone: user.phone,
      name: user.name,
      role: user.role as AuthUser['role'],
      address: user.address || undefined,
      landmark: user.landmark || undefined,
      city: user.city || undefined,
      pincode: user.pincode,
      address_details: user.address_details || null,
      lat: typeof user.lat === 'number' ? user.lat : null,
      lng: typeof user.lng === 'number' ? user.lng : null,
      is_active: user.is_active
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }
}

export function requireRole(allowedRoles: ('customer' | 'admin' | 'rider')[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: `Forbidden: Access restricted to ${allowedRoles.join(', ')} only.` });
    }
    next();
  };
}

export async function logAudit(
  userId: number | null,
  userRole: string | null,
  action: string,
  entity: string,
  entityId: string | number | null,
  details: string,
  ipAddress?: string
) {
  try {
    await auditLogsRepo.create({
      user_id: userId,
      user_role: userRole,
      action,
      entity,
      entity_id: entityId,
      details,
      ip_address: ipAddress || 'internal'
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

// Cryptographically random 4-digit delivery verification OTP
export function generateDeliveryOTP(): string {
  return crypto.randomInt(1000, 10000).toString();
}

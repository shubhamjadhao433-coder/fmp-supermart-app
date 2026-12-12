import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  runTransaction,
  Firestore,
  DocumentData,
  QueryConstraint
} from 'firebase/firestore';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  QuantityPriceSlab,
  ProductPackagingType,
  normalizeProductType,
  normalizeProductPriceSlabs,
  resolveProductQuantityPricing
} from '../shared/quantityPricing.ts';
import { matchesProductSearch } from '../shared/productSearch.ts';

// Load config safely
let firebaseConfig: any = null;
try {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }
} catch (e) {
  console.warn('[Firestore] Failed to read firebase-applet-config.json:', e);
}

if (!firebaseConfig) {
  throw new Error('firebase-applet-config.json is required for Firestore initialization');
}

const firebaseApp = !getApps().length ? initializeApp(firebaseConfig) : getApp();
export const firestoreDb: Firestore = getFirestore(
  firebaseApp,
  firebaseConfig.firestoreDatabaseId || '(default)'
);

// Helper for atomic sequence IDs per collection (e.g. counters/users -> nextId)
async function getNextId(sequenceName: string): Promise<number> {
  const counterRef = doc(firestoreDb, '_counters', sequenceName);
  return await runTransaction(firestoreDb, async (tx) => {
    const snap = await tx.get(counterRef);
    let current = 0;
    if (snap.exists()) {
      current = snap.data().current || 0;
    }
    const next = current + 1;
    tx.set(counterRef, { current: next, updated_at: new Date().toISOString() });
    return next;
  });
}

// Ensure counter has at least minimum value
async function ensureCounterMin(sequenceName: string, minVal: number): Promise<void> {
  const counterRef = doc(firestoreDb, '_counters', sequenceName);
  try {
    await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(counterRef);
      const current = snap.exists() ? (snap.data().current || 0) : 0;
      if (current < minVal) {
        tx.set(counterRef, { current: minVal, updated_at: new Date().toISOString() });
      }
    });
  } catch {}
}

let _lastMonotonicNumericId = 0;
function nextUniqueNumericId(): number {
  const candidate = Date.now() * 1000 + crypto.randomInt(0, 1000);
  _lastMonotonicNumericId = candidate > _lastMonotonicNumericId ? candidate : _lastMonotonicNumericId + 1;
  return _lastMonotonicNumericId;
}

function makeSlotBookingKey(scheduledDate: string, slotId: number): string {
  const cleanDate =
    String(scheduledDate || 'Today')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .slice(0, 64) || 'today';
  return `${cleanDate}__slot_${slotId}`;
}

// Normalize document id so legacy docs missing an inline `id` field still get a stable, unique id
function withDocId<T extends Record<string, any>>(d: { id: string; data: () => any }): T {
  const data = d.data() || {};
  if (data.id !== undefined && data.id !== null && data.id !== '' && !Number.isNaN(data.id)) {
    return data as T;
  }
  const numId = Number(d.id);
  return {
    ...data,
    id: d.id.trim() !== '' && Number.isFinite(numId) ? numId : d.id
  } as T;
}

// ----------------------------------------------------
// USERS REPOSITORY
// ----------------------------------------------------
export interface UserDoc {
  id: number;
  phone: string;
  name: string;
  email: string | null;
  role: 'customer' | 'admin' | 'rider' | 'store_owner';
  store_id?: number | null;
  password_hash: string;
  address: string | null;
  landmark: string | null;
  city: string;
  pincode: string;
  is_active: boolean;
  password_changed_at?: string | null;
  token_version?: number;
  created_at: string;
}

export const usersRepo = {
  async findByPhone(phone: string): Promise<UserDoc[]> {
    const q = query(collection(firestoreDb, 'users'), where('phone', '==', phone));
    const snap = await getDocs(q);
    return snap.docs.map(d => withDocId<UserDoc>(d));
  },

  async findByPhoneAndRole(phone: string, role: string): Promise<UserDoc | null> {
    const q = query(
      collection(firestoreDb, 'users'),
      where('phone', '==', phone),
      where('role', '==', role)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return withDocId<UserDoc>(snap.docs[0]);
  },

  async findById(id: number): Promise<UserDoc | null> {
    const ref = doc(firestoreDb, 'users', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return withDocId<UserDoc>(snap);
  },

  async create(data: Omit<UserDoc, 'id'>): Promise<UserDoc> {
    const id = await getNextId('users');
    const userDoc: UserDoc = {
      ...data,
      id
    };
    await setDoc(doc(firestoreDb, 'users', String(id)), userDoc);
    return userDoc;
  },

  async update(id: number, data: Partial<UserDoc>): Promise<UserDoc | null> {
    const ref = doc(firestoreDb, 'users', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data, id };
    await setDoc(ref, updated, { merge: true });
    return updated as UserDoc;
  },

  async count(): Promise<number> {
    const snap = await getDocs(collection(firestoreDb, 'users'));
    return snap.size;
  },

  async listRiders(): Promise<UserDoc[]> {
    const q = query(collection(firestoreDb, 'users'), where('role', '==', 'rider'));
    const snap = await getDocs(q);
    return snap.docs.map(d => withDocId<UserDoc>(d));
  },

  async listAdmins(): Promise<UserDoc[]> {
    const q = query(collection(firestoreDb, 'users'), where('role', '==', 'admin'));
    const snap = await getDocs(q);
    return snap.docs.map(d => withDocId<UserDoc>(d));
  },

  async listCustomers(): Promise<UserDoc[]> {
    const q = query(collection(firestoreDb, 'users'), where('role', '==', 'customer'));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => withDocId<UserDoc>(d))
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  }
};

// ----------------------------------------------------
// CATEGORIES REPOSITORY
// ----------------------------------------------------
export interface CategoryDoc {
  id: number;
  name: string;
  slug: string;
  description: string;
  image_url: string;
  display_order: number;
  is_active: boolean;
}

export const categoriesRepo = {
  async list(includeInactive: boolean = false): Promise<CategoryDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'categories'));
    const list = snap.docs
      .map(d => {
        const data = d.data() as CategoryDoc;
        const id = data.id !== undefined && data.id !== null ? Number(data.id) : (isNaN(Number(d.id)) ? d.id : Number(d.id));
        return { ...data, id } as CategoryDoc;
      })
      .filter(c => c.name && (includeInactive || c.is_active !== false));
    return list.sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || (Number(a.id) || 0) - (Number(b.id) || 0));
  },

  async findById(id: number): Promise<CategoryDoc | null> {
    const ref = doc(firestoreDb, 'categories', String(id));
    const snap = await getDoc(ref);
    return snap.exists() ? (snap.data() as CategoryDoc) : null;
  },

  async findBySlug(slug: string): Promise<CategoryDoc | null> {
    const q = query(collection(firestoreDb, 'categories'), where('slug', '==', slug));
    const snap = await getDocs(q);
    return snap.empty ? null : (snap.docs[0].data() as CategoryDoc);
  },

  async create(data: Omit<CategoryDoc, 'id'>, customId?: number): Promise<CategoryDoc> {
    const id = customId || (await getNextId('categories'));
    const cat: CategoryDoc = { ...data, id };
    await setDoc(doc(firestoreDb, 'categories', String(id)), cat);
    return cat;
  },

  async update(id: number, data: Partial<CategoryDoc>): Promise<CategoryDoc | null> {
    const ref = doc(firestoreDb, 'categories', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data, id };
    await setDoc(ref, updated, { merge: true });
    return updated as CategoryDoc;
  },

  async remove(id: number): Promise<boolean> {
    const ref = doc(firestoreDb, 'categories', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    await deleteDoc(ref);
    return true;
  }
};

// ----------------------------------------------------
// STORES REPOSITORY (HYPERLOCAL KIRANA MARKETPLACE)
// ----------------------------------------------------
export interface StoreDoc {
  id: number;
  owner_id: number;
  owner_name: string;
  owner_phone: string;
  email?: string | null;
  name: string;
  description?: string | null;
  address: string;
  landmark?: string | null;
  locality?: string | null;
  village?: string | null;
  city: string;
  district?: string | null;
  state?: string | null;
  pincode: string;
  lat: number;
  lng: number;
  logo_url?: string | null;
  banner_url?: string | null;
  photos: string[];
  opening_hours: string;
  opening_time?: string | null;
  closing_time?: string | null;
  weekly_closed_days?: string[];
  service_type: 'delivery' | 'pickup' | 'both';
  delivery_radius_km: number;
  delivery_fee: number;
  min_order_amount: number;
  delivery_info?: string | null;
  approval_status: 'pending' | 'approved' | 'rejected';
  rejection_reason?: string | null;
  is_active: boolean;
  is_open: boolean;
  // Future monetization flags (always disabled until Admin activates in future phase)
  featured?: boolean;
  subscription_tier?: 'free';
  created_at: string;
  updated_at: string;
}

export const storesRepo = {
  async listAll(): Promise<StoreDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'stores'));
    return snap.docs
      .map(d => d.data() as StoreDoc)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async listApprovedActive(): Promise<StoreDoc[]> {
    const q = query(collection(firestoreDb, 'stores'), where('approval_status', '==', 'approved'));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => d.data() as StoreDoc)
      .filter(s => s.is_active !== false);
  },

  async findById(id: number): Promise<StoreDoc | null> {
    const ref = doc(firestoreDb, 'stores', String(id));
    const snap = await getDoc(ref);
    return snap.exists() ? (snap.data() as StoreDoc) : null;
  },

  async findByOwnerId(ownerId: number): Promise<StoreDoc | null> {
    const q = query(collection(firestoreDb, 'stores'), where('owner_id', '==', ownerId));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as StoreDoc;
  },

  async create(data: Omit<StoreDoc, 'id'>): Promise<StoreDoc> {
    const id = await getNextId('stores');
    const storeDoc: StoreDoc = { ...data, id };
    await setDoc(doc(firestoreDb, 'stores', String(id)), storeDoc);
    return storeDoc;
  },

  async update(id: number, data: Partial<StoreDoc>): Promise<StoreDoc | null> {
    const ref = doc(firestoreDb, 'stores', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data, id, updated_at: new Date().toISOString() };
    await setDoc(ref, updated, { merge: true });
    return updated as StoreDoc;
  }
};

// ----------------------------------------------------
// COMPLAINTS / REPORTED PROBLEMS REPOSITORY
// ----------------------------------------------------
export interface ComplaintDoc {
  id: number;
  reporter_id: number;
  reporter_name: string;
  reporter_phone: string;
  reporter_role: string;
  store_id?: number | null;
  store_name?: string | null;
  order_id?: number | null;
  order_number?: string | null;
  product_id?: number | null;
  product_name?: string | null;
  subject: string;
  description: string;
  status: 'open' | 'in_review' | 'resolved' | 'rejected';
  admin_notes?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

export const complaintsRepo = {
  async listAll(): Promise<ComplaintDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'complaints'));
    return snap.docs
      .map(d => withDocId<ComplaintDoc>(d))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async listByReporter(reporterId: number): Promise<ComplaintDoc[]> {
    const q = query(collection(firestoreDb, 'complaints'), where('reporter_id', '==', reporterId));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => withDocId<ComplaintDoc>(d))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async create(data: Omit<ComplaintDoc, 'id' | 'created_at'>): Promise<ComplaintDoc> {
    const id = await getNextId('complaints');
    const docData: ComplaintDoc = {
      ...data,
      id,
      created_at: new Date().toISOString()
    };
    await setDoc(doc(firestoreDb, 'complaints', String(id)), docData);
    return docData;
  },

  async update(id: number, data: Partial<ComplaintDoc>): Promise<ComplaintDoc | null> {
    const ref = doc(firestoreDb, 'complaints', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data, id };
    await setDoc(ref, updated, { merge: true });
    return updated as ComplaintDoc;
  }
};

// ----------------------------------------------------
// STORE IMAGE ASSETS REPOSITORY (DEDUPLICATED STORAGE)
// ----------------------------------------------------
export interface StoreImageAssetDoc {
  id: string;
  store_id: number;
  hash: string;
  image_url: string;
  byte_length: number;
  created_at: string;
}

export const storeImagesRepo = {
  computeHash(imageUrl: string): string {
    return crypto.createHash('sha256').update(imageUrl).digest('hex');
  },

  async findOrCreate(storeId: number, cleanImageUrl: string): Promise<{ asset: StoreImageAssetDoc; deduplicated: boolean }> {
    const hash = this.computeHash(cleanImageUrl);
    const assetId = `${storeId}_${hash.slice(0, 24)}`;
    const ref = doc(firestoreDb, 'store_image_assets', assetId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return { asset: existing.data() as StoreImageAssetDoc, deduplicated: true };
    }
    const asset: StoreImageAssetDoc = {
      id: assetId,
      store_id: storeId,
      hash,
      image_url: cleanImageUrl,
      byte_length: cleanImageUrl.length,
      created_at: new Date().toISOString()
    };
    await setDoc(ref, asset);
    return { asset, deduplicated: false };
  },

  async listByStore(storeId: number): Promise<StoreImageAssetDoc[]> {
    const q = query(collection(firestoreDb, 'store_image_assets'), where('store_id', '==', storeId));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => d.data() as StoreImageAssetDoc)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async deleteForStore(storeId: number, assetId: string): Promise<boolean> {
    const cleanId = String(assetId || '').trim();
    if (!cleanId) return false;
    const ref = doc(firestoreDb, 'store_image_assets', cleanId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    const data = snap.data() as StoreImageAssetDoc;
    if (Number(data.store_id) !== Number(storeId)) {
      throw new Error('Forbidden: You can only delete images belonging to your own store.');
    }
    await deleteDoc(ref);
    return true;
  }
};

// ----------------------------------------------------
// PRODUCTS REPOSITORY
// ----------------------------------------------------
export interface ProductDoc {
  id: number;
  category_id: number;
  store_id?: number | null;
  store_name?: string | null;
  name: string;
  brand?: string | null;
  unit: string;
  price: number;
  mrp: number;
  discount_percent: number;
  stock: number;
  image_url: string | null;
  description: string | null;
  is_active: boolean;
  is_deleted?: boolean;
  product_type?: ProductPackagingType;
  min_order_qty?: number;
  max_order_qty?: number | null;
  pricing_slabs?: QuantityPriceSlab[];
  // Admin-only wholesale pricing & supplier details (NEVER returned to customers)
  purchase_cost?: number | null;
  gross_margin?: number | null;
  margin_percent?: number | null;
  supplier_id?: number | null;
  supplier_name?: string | null;
  supplier_phone?: string | null;
  supplier_address?: string | null;
  created_at: string;
  updated_at?: string;
}

export function computeWholesaleMetrics(price: number, purchaseCost?: number | null): {
  purchase_cost: number | null;
  gross_margin: number | null;
  margin_percent: number | null;
} {
  if (purchaseCost === undefined || purchaseCost === null || purchaseCost === ('' as any)) {
    return { purchase_cost: null, gross_margin: null, margin_percent: null };
  }
  const cost = Number(purchaseCost);
  if (!Number.isFinite(cost) || cost < 0) {
    return { purchase_cost: null, gross_margin: null, margin_percent: null };
  }
  const sellPrice = Number(price) || 0;
  const gross_margin = Number((sellPrice - cost).toFixed(2));
  const margin_percent = sellPrice > 0 ? Number((((sellPrice - cost) / sellPrice) * 100).toFixed(1)) : 0;
  return { purchase_cost: cost, gross_margin, margin_percent };
}

export function sanitizeProductForCustomer<T extends Record<string, any>>(product: T): Omit<
  T,
  | 'purchase_cost'
  | 'gross_margin'
  | 'margin_percent'
  | 'supplier_id'
  | 'supplier_name'
  | 'supplier_phone'
  | 'supplier_address'
> {
  if (!product) return product;
  const {
    purchase_cost: _pc,
    gross_margin: _gm,
    margin_percent: _mp,
    supplier_id: _sid,
    supplier_name: _sn,
    supplier_phone: _sp,
    supplier_address: _sa,
    ...publicFields
  } = product;
  return publicFields;
}

export const productsRepo = {
  async list(filters?: {
    category?: string;
    search?: string;
    in_stock?: boolean;
    includeWholesale?: boolean;
    includeCentral?: boolean;
    store_id?: number | null;
    includeInactive?: boolean;
    includeZeroStockUnavailable?: boolean;
  }): Promise<any[]> {
    const snap = await getDocs(collection(firestoreDb, 'products'));
    let products = snap.docs
      .map(d => {
        const data = d.data() as ProductDoc;
        const id = data.id !== undefined && data.id !== null ? Number(data.id) : (isNaN(Number(d.id)) ? d.id : Number(d.id));
        return { ...data, id } as ProductDoc;
      })
      .filter(
        p =>
          !p.is_deleted &&
          p.name &&
          p.price !== undefined &&
          (filters?.includeInactive ||
            p.is_active !== false ||
            (filters?.includeZeroStockUnavailable && Number(p.stock) <= 0))
      );

    if (filters?.store_id !== undefined) {
      if (filters.store_id === null) {
        products = products.filter(p => !p.store_id);
      } else {
        products = products.filter(p => p.store_id === filters.store_id);
      }
    }

    const categories = await categoriesRepo.list(true);
    const catMap = new Map(categories.map(c => [c.id, c]));

    // Reviews summary map (query only approved reviews instead of scanning all reviews)
    const reviewsSnap = await getDocs(query(collection(firestoreDb, 'reviews'), where('status', '==', 'approved')));
    const approvedReviews = reviewsSnap.docs.map(d => d.data());

    const ratingMap: Record<number, { count: number; sum: number }> = {};
    for (const r of approvedReviews) {
      if (!ratingMap[r.product_id]) ratingMap[r.product_id] = { count: 0, sum: 0 };
      ratingMap[r.product_id].count++;
      ratingMap[r.product_id].sum += Number(r.rating) || 5;
    }

    if (filters?.category && filters.category !== 'all') {
      const targetCat = String(filters.category).trim().toLowerCase();
      const matchCat = categories.find(
        c =>
          c.slug.toLowerCase() === targetCat ||
          c.name.toLowerCase() === targetCat ||
          String(c.id) === targetCat
      );
      if (matchCat) {
        products = products.filter(p => Number(p.category_id) === Number(matchCat.id));
      } else {
        products = [];
      }
    }

    if (filters?.search && filters.search.trim()) {
      const searchStr = filters.search;
      products = products.filter(p => {
        const cat = catMap.get(p.category_id);
        return matchesProductSearch(
          {
            id: p.id,
            name: p.name,
            brand: p.brand,
            description: p.description,
            category_name: cat?.name || 'Grocery',
            unit: p.unit,
            store_name: p.store_name || 'S Kirana'
          },
          searchStr,
          {
            includeStoreName: filters.store_id === undefined,
            includeId: Boolean(filters.includeInactive)
          }
        );
      });
    }

    if (filters?.in_stock) {
      products = products.filter(p => p.stock > 0);
    }

    const includeWholesale = Boolean(filters?.includeWholesale);

    return products.map(p => {
      const cat = catMap.get(p.category_id);
      const r = ratingMap[p.id];
      const count = r ? r.count : 0;
      const avg = count > 0 ? Number((r.sum / count).toFixed(1)) : 0;
      const metrics = computeWholesaleMetrics(Number(p.price), p.purchase_cost);
      const productType = normalizeProductType(p.product_type, p.unit);
      const pricingSlabs = normalizeProductPriceSlabs(p.pricing_slabs, productType === 'loose' ? 'kg' : '');
      const enriched = {
        ...p,
        store_name: p.store_name || 'S Kirana',
        product_type: productType,
        min_order_qty: p.min_order_qty && Number(p.min_order_qty) > 0 ? Number(p.min_order_qty) : 1,
        max_order_qty: p.max_order_qty && Number(p.max_order_qty) > 0 ? Number(p.max_order_qty) : null,
        pricing_slabs: pricingSlabs,
        ...(includeWholesale
          ? {
              purchase_cost: metrics.purchase_cost,
              gross_margin: metrics.gross_margin,
              margin_percent: metrics.margin_percent
            }
          : {}),
        category_name: cat?.name || 'Grocery',
        category_slug: cat?.slug || 'grocery',
        review_count: count,
        average_rating: avg
      };
      return includeWholesale ? enriched : sanitizeProductForCustomer(enriched);
    });
  },

  async findById(id: number): Promise<ProductDoc | null> {
    const ref = doc(firestoreDb, 'products', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const p = snap.data() as ProductDoc;
    const productType = normalizeProductType(p.product_type, p.unit);
    return {
      ...p,
      product_type: productType,
      min_order_qty: p.min_order_qty && Number(p.min_order_qty) > 0 ? Number(p.min_order_qty) : 1,
      max_order_qty: p.max_order_qty && Number(p.max_order_qty) > 0 ? Number(p.max_order_qty) : null,
      pricing_slabs: normalizeProductPriceSlabs(p.pricing_slabs, productType === 'loose' ? 'kg' : '')
    };
  },

  async create(data: Omit<ProductDoc, 'id'>, customId?: number): Promise<ProductDoc> {
    const id = customId || (await getNextId('products'));
    const prod: ProductDoc = { ...data, id };
    await setDoc(doc(firestoreDb, 'products', String(id)), prod);
    return prod;
  },

  async update(id: number, data: Partial<ProductDoc>): Promise<ProductDoc | null> {
    const ref = doc(firestoreDb, 'products', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data, updated_at: new Date().toISOString() };
    await setDoc(ref, updated, { merge: true });
    return updated as ProductDoc;
  },

  async isProductReferencedInOrders(id: number): Promise<boolean> {
    const q = query(collection(firestoreDb, 'order_items'), where('product_id', '==', id), limit(1));
    const snap = await getDocs(q);
    return !snap.empty;
  },

  async softDelete(id: number): Promise<boolean> {
    const ref = doc(firestoreDb, 'products', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    await updateDoc(ref, { is_active: false, is_deleted: true, updated_at: new Date().toISOString() });
    return true;
  },

  async adjustStock(
    id: number,
    newStock: number,
    reason: string,
    adminId: number,
    isActiveOverride?: boolean
  ): Promise<ProductDoc> {
    if (!Number.isFinite(newStock) || newStock < 0) {
      throw new Error('Stock quantity cannot be negative.');
    }
    const cleanStock = Math.round(newStock * 100) / 100;
    const prodRef = doc(firestoreDb, 'products', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(prodRef);
      if (!snap.exists()) throw new Error('Product not found.');
      const prod = snap.data() as ProductDoc;
      if (prod.is_deleted) throw new Error('Product not found.');
      if (isActiveOverride === true && cleanStock <= 0) {
        throw new Error('Cannot enable a product with 0 stock. Increase stock first.');
      }
      const prevStock = Number(prod.stock || 0);
      const diff = Math.round((cleanStock - prevStock) * 100) / 100;
      const nextIsActive =
        cleanStock <= 0
          ? false
          : typeof isActiveOverride === 'boolean'
          ? isActiveOverride
          : prod.is_active !== false;

      const updated: ProductDoc = {
        ...prod,
        stock: cleanStock,
        is_active: nextIsActive,
        updated_at: new Date().toISOString()
      };
      tx.set(prodRef, updated, { merge: true });

      const logId = nextUniqueNumericId();
      const logRef = doc(firestoreDb, 'inventory', String(logId));
      tx.set(logRef, {
        id: logId,
        product_id: id,
        change_type: 'manual_adjust',
        quantity_change: diff,
        stock_after: cleanStock,
        reference_id: `ADMIN-${adminId}`,
        notes: reason || 'Admin manual stock adjustment',
        created_at: new Date().toISOString()
      });

      return updated;
    });
  },

  async storeAdjustStock(
    id: number,
    newStock: number,
    storeId: number,
    isActiveOverride?: boolean
  ): Promise<ProductDoc> {
    if (!Number.isFinite(newStock) || newStock < 0) {
      throw new Error('Stock quantity cannot be negative.');
    }
    const cleanStock = Math.round(newStock * 100) / 100;
    const logId = await getNextId('inventory');
    const prodRef = doc(firestoreDb, 'products', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(prodRef);
      if (!snap.exists()) throw new Error('Product not found.');
      const prod = snap.data() as ProductDoc;
      if (prod.is_deleted) throw new Error('Product not found.');
      if (prod.store_id !== storeId) {
        throw new Error('Forbidden: You can only adjust inventory for your own store products.');
      }

      const diff = Math.round((cleanStock - prod.stock) * 100) / 100;
      let nextActive: boolean;
      if (cleanStock <= 0) {
        nextActive = false;
      } else if (typeof isActiveOverride === 'boolean') {
        nextActive = isActiveOverride;
      } else if (prod.stock <= 0) {
        nextActive = true;
      } else {
        nextActive = prod.is_active !== false;
      }

      const updated: ProductDoc = {
        ...prod,
        stock: cleanStock,
        is_active: nextActive,
        updated_at: new Date().toISOString()
      };
      tx.set(prodRef, updated, { merge: true });

      const logRef = doc(firestoreDb, 'inventory', String(logId));
      tx.set(logRef, {
        id: logId,
        product_id: id,
        change_type: 'store_stock_adjust',
        quantity_change: diff,
        stock_after: cleanStock,
        reference_id: `STORE-${storeId}`,
        notes: cleanStock <= 0 ? 'Stock reached 0; product automatically marked unavailable' : 'Store owner stock update',
        created_at: new Date().toISOString()
      });

      return updated;
    });
  },

  async listInventoryLogsForStore(storeId: number, limitCount: number = 60): Promise<any[]> {
    const storeProducts = await this.list({ store_id: storeId, includeInactive: true, includeWholesale: false });
    const prodMap = new Map<number, any>(storeProducts.map(p => [Number(p.id), p]));
    if (prodMap.size === 0) return [];

    const prodIds = Array.from(prodMap.keys());
    const logs: any[] = [];
    for (let i = 0; i < prodIds.length; i += 30) {
      const chunk = prodIds.slice(i, i + 30);
      const q = query(collection(firestoreDb, 'inventory'), where('product_id', 'in', chunk));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        logs.push(d.data());
      }
    }

    return logs
      .map((log: any, idx: number) => ({
        ...log,
        id: log.id ?? `inv-${log.product_id}-${idx}`,
        product_name: prodMap.get(Number(log.product_id))?.name || `Product #${log.product_id}`,
        unit: prodMap.get(Number(log.product_id))?.unit || ''
      }))
      .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
      .slice(0, limitCount);
  },

  async listInventoryLogs(limitCount: number = 60): Promise<any[]> {
    const allProducts = await this.list({ includeInactive: true, includeWholesale: true });
    const prodMap = new Map<number, any>(allProducts.map(p => [Number(p.id), p]));
    const snap = await getDocs(collection(firestoreDb, 'inventory'));
    return snap.docs
      .map(d => {
        const log = withDocId<any>(d);
        return {
          ...log,
          product_name: prodMap.get(Number(log.product_id))?.name || `Product #${log.product_id}`,
          unit: prodMap.get(Number(log.product_id))?.unit || ''
        };
      })
      .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
      .slice(0, limitCount);
  }
};

// ----------------------------------------------------
// ORDERS & ORDER_ITEMS REPOSITORY
// ----------------------------------------------------
export interface OrderDoc {
  id: number;
  order_number: string;
  customer_id: number;
  customer_name: string;
  customer_phone: string;
  store_id?: number | null;
  store_name?: string | null;
  fulfillment_type?: 'delivery' | 'pickup';
  delivery_address: string;
  landmark: string;
  pincode: string;
  subtotal: number;
  regular_subtotal?: number;
  total_savings?: number;
  delivery_fee: number;
  handling_fee: number;
  tip_amount: number;
  total_amount: number;
  distance_km?: number | null;
  distance_source?: string | null;
  customer_lat?: number | null;
  customer_lng?: number | null;
  store_lat?: number | null;
  store_lng?: number | null;
  warehouse_lat?: number | null;
  warehouse_lng?: number | null;
  delivery_fee_rule?: string | null;
  payment_mode: 'COD' | 'Pay at Store' | string;
  payment_method?: string;
  payment_status?: 'pending' | 'paid' | 'cancelled';
  status: 'placed' | 'confirmed' | 'packed' | 'dispatched' | 'delivered' | 'cancelled';
  delivery_type: string;
  scheduled_date: string;
  time_slot: string;
  delivery_slot_id?: number | null;
  rider_id?: number | null;
  rider_name?: string | null;
  rider_phone?: string | null;
  delivery_otp?: string | null;
  pickup_code?: string | null;
  pickup_attempts?: number;
  otp_expires_at?: string | null;
  otp_attempts?: number;
  status_history?: Array<{ status: string; at: string; actor_role?: string; note?: string }>;
  failure_reason?: string | null;
  rejection_reason?: string | null;
  cancelled_by_role?: 'customer' | 'store_owner' | 'admin' | string | null;
  cancelled_at?: string | null;
  idempotency_key?: string | null;
  cod_collected: boolean;
  cod_collected_at?: string | null;
  cod_reconciled: boolean;
  cod_reconciled_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItemDoc {
  id: number;
  order_id: number;
  product_id: number;
  product_name: string;
  unit: string;
  product_type?: ProductPackagingType;
  price: number;
  regular_unit_price?: number;
  quantity: number;
  total: number;
  savings?: number;
  applied_slab_label?: string | null;
  image_url: string | null;
}

export const ordersRepo = {
  async createTransactional(
    orderPayload: {
      customerId: number;
      customerName: string;
      customerPhone: string;
      storeId?: number | null;
      fulfillmentType?: 'delivery' | 'pickup';
      paymentMode?: 'COD' | 'Pay at Store';
      idempotencyKey?: string | null;
      pickupCode?: string | null;
      address: string;
      landmark: string;
      pincode: string;
      deliveryType: string;
      scheduledDate: string;
      timeSlot: string;
      slotMeta?: {
        id: number;
        name: string;
        time_window: string;
        max_orders_per_slot: number;
        activeOrderCountBeforeTx?: number;
      } | null;
      tipAmount: number;
      customerLat: number;
      customerLng: number;
      distanceKm: number;
      durationMins: number | null;
      distanceSource: 'osrm' | 'haversine_fallback';
    },
    items: { product_id: number; quantity: number }[],
    adminUsers: UserDoc[]
  ): Promise<{ order: OrderDoc; items: OrderItemDoc[] }> {
    const orderNumber = `SK-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 1000)}`;
    const cleanIdemKey = orderPayload.idempotencyKey
      ? String(orderPayload.idempotencyKey).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
      : '';

    return await runTransaction(firestoreDb, async (tx) => {
      const idemRef = cleanIdemKey
        ? doc(firestoreDb, 'order_idempotency', `${orderPayload.customerId}_${cleanIdemKey}`)
        : null;

      // -1. Atomic idempotency check (must execute before any writes)
      if (idemRef) {
        const idemSnap = await tx.get(idemRef);
        if (idemSnap.exists()) {
          const existingIdem = idemSnap.data();
          throw new Error(`DUPLICATE_ORDER:${existingIdem.order_id || ''}:Duplicate order prevented. This order has already been submitted.`);
        }
      }

      // 0. Read central dark-store delivery settings & scheduled slot capacity atomically before writes
      const delConfigSnap = await tx.get(doc(firestoreDb, 'settings', 'delivery_config'));
      const deliverySettings = settingsRepo.normalizeDeliverySettings(
        delConfigSnap.exists() ? (delConfigSnap.data() as Partial<DeliverySettingsDoc>) : undefined
      );

      let slotBookingRef: ReturnType<typeof doc> | null = null;
      let currentSlotCount = 0;
      if (orderPayload.deliveryType === 'scheduled' && orderPayload.slotMeta) {
        slotBookingRef = doc(
          firestoreDb,
          'slot_bookings',
          makeSlotBookingKey(orderPayload.scheduledDate, orderPayload.slotMeta.id)
        );
        const slotSnap = await tx.get(slotBookingRef);
        currentSlotCount = slotSnap.exists()
          ? Math.max(0, Number(slotSnap.data()?.count || 0))
          : Math.max(0, Number(orderPayload.slotMeta.activeOrderCountBeforeTx || 0));
      }

      // 1. Aggregate & fetch all product docs BEFORE any writes
      const aggregatedMap = new Map<number, number>();
      for (const it of items) {
        const pid = Number(it?.product_id);
        const qty = Number(it?.quantity);
        if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isFinite(qty) || qty <= 0) {
          throw new Error('Each order item must specify a valid product ID and positive quantity.');
        }
        aggregatedMap.set(pid, Math.round(((aggregatedMap.get(pid) || 0) + qty) * 100) / 100);
      }

      const prodEntries = await Promise.all(
        Array.from(aggregatedMap.entries()).map(async ([pid, totalQty]) => {
          const prodRef = doc(firestoreDb, 'products', String(pid));
          const prodSnap = await tx.get(prodRef);
          return { pid, totalQty, prodSnap };
        })
      );

      if (
        orderPayload.deliveryType === 'scheduled' &&
        orderPayload.slotMeta &&
        orderPayload.slotMeta.max_orders_per_slot > 0 &&
        currentSlotCount >= orderPayload.slotMeta.max_orders_per_slot
      ) {
        throw new Error(
          `Delivery slot "${orderPayload.slotMeta.time_window}" is full for ${orderPayload.scheduledDate}. Please select another time slot.`
        );
      }

      let subtotal = 0;
      let regularSubtotal = 0;
      let totalSavings = 0;
      const validatedItems: {
        product: ProductDoc;
        requestedQty: number;
        appliedUnitPrice: number;
        regularUnitPrice: number;
        itemTotal: number;
        savings: number;
        appliedSlabLabel: string | null;
        productType: ProductPackagingType;
      }[] = [];

      for (const { pid, totalQty, prodSnap } of prodEntries) {
        if (!prodSnap.exists()) {
          throw new Error(`Product #${pid} is no longer available.`);
        }
        const product = prodSnap.data() as ProductDoc;
        if (product.is_deleted || product.is_active === false) {
          throw new Error(`"${product.name}" is currently unavailable.`);
        }

        const resolved = resolveProductQuantityPricing(product, totalQty);
        if (!resolved.valid) {
          throw new Error(resolved.error || `Invalid order quantity for "${product.name}".`);
        }

        subtotal = Math.round((subtotal + resolved.line_total) * 100) / 100;
        regularSubtotal = Math.round((regularSubtotal + resolved.regular_total) * 100) / 100;
        totalSavings = Math.round((totalSavings + resolved.savings) * 100) / 100;

        validatedItems.push({
          product,
          requestedQty: resolved.quantity,
          appliedUnitPrice: resolved.applied_unit_price,
          regularUnitPrice: resolved.regular_unit_price,
          itemTotal: resolved.line_total,
          savings: resolved.savings,
          appliedSlabLabel: resolved.applied_slab_label,
          productType: resolved.product_type
        });
      }

      // 2. Enforce min order, max distance, and compute authoritative S Kirana delivery + handling fees
      if (deliverySettings.min_order_amount > 0 && subtotal < deliverySettings.min_order_amount) {
        throw new Error(`Minimum order amount is ₹${deliverySettings.min_order_amount}.`);
      }

      const distanceKm = Math.max(0, Number(orderPayload.distanceKm || 0));
      if (
        deliverySettings.max_delivery_distance_km > 0 &&
        distanceKm > deliverySettings.max_delivery_distance_km
      ) {
        throw new Error(
          `Delivery is currently unavailable beyond ${deliverySettings.max_delivery_distance_km} km from our S Kirana store. Your location is ${distanceKm.toFixed(2)} km away.`
        );
      }

      const feeCalc = calculateTieredDeliveryFee(distanceKm, deliverySettings, subtotal);
      const deliveryFee = feeCalc.delivery_fee;
      const handlingFee = Math.max(0, Number(deliverySettings.handling_fee || 0));
      const tipAmount = Math.max(0, Math.min(500, Math.round(Number(orderPayload.tipAmount || 0))));
      const totalAmount = Math.round((subtotal + deliveryFee + handlingFee + tipAmount) * 100) / 100;

      // 3. Atomically reserve scheduled slot capacity & deduct stock + write inventory logs
      const nowIso = new Date().toISOString();

      if (slotBookingRef && orderPayload.slotMeta) {
        tx.set(slotBookingRef, {
          slot_id: orderPayload.slotMeta.id,
          slot_name: orderPayload.slotMeta.name,
          time_window: orderPayload.slotMeta.time_window,
          scheduled_date: orderPayload.scheduledDate,
          count: currentSlotCount + 1,
          updated_at: nowIso
        });
      }

      for (let vIdx = 0; vIdx < validatedItems.length; vIdx++) {
        const vi = validatedItems[vIdx];
        const newStock = Math.round((Number(vi.product.stock) - vi.requestedQty) * 100) / 100;
        if (newStock < 0) {
          throw new Error(
            `Only ${vi.product.stock} ${vi.productType === 'loose' ? 'kg/units' : 'units'} available in stock for "${vi.product.name}".`
          );
        }
        const prodRef = doc(firestoreDb, 'products', String(vi.product.id));
        tx.update(prodRef, {
          stock: newStock,
          updated_at: nowIso
        });

        const logId = nextUniqueNumericId();
        const logRef = doc(firestoreDb, 'inventory', String(logId));
        tx.set(logRef, {
          id: logId,
          product_id: vi.product.id,
          change_type: 'order_reserve',
          quantity_change: -vi.requestedQty,
          stock_after: newStock,
          reference_id: orderNumber,
          notes: `Reserved for order ${orderNumber}`,
          created_at: nowIso
        });
      }

      // 4. Create Order Doc (immutable distance, coordinates, slab pricing savings, and fee snapshot)
      const orderId = nextUniqueNumericId();

      const newOrder: OrderDoc = {
        id: orderId,
        order_number: orderNumber,
        customer_id: orderPayload.customerId,
        customer_name: orderPayload.customerName,
        customer_phone: orderPayload.customerPhone,
        store_id: null,
        store_name: 'S Kirana',
        fulfillment_type: 'delivery',
        delivery_address: orderPayload.address,
        landmark: orderPayload.landmark,
        pincode: orderPayload.pincode,
        subtotal,
        regular_subtotal: regularSubtotal,
        total_savings: totalSavings,
        delivery_fee: deliveryFee,
        handling_fee: handlingFee,
        tip_amount: tipAmount,
        total_amount: totalAmount,
        distance_km: distanceKm,
        distance_source: orderPayload.distanceSource,
        customer_lat: orderPayload.customerLat,
        customer_lng: orderPayload.customerLng,
        store_lat: deliverySettings.warehouse_lat,
        store_lng: deliverySettings.warehouse_lng,
        warehouse_lat: deliverySettings.warehouse_lat,
        warehouse_lng: deliverySettings.warehouse_lng,
        delivery_fee_rule: feeCalc.matched_slab_label,
        payment_mode: 'COD',
        payment_method: 'Cash on Delivery',
        payment_status: 'pending',
        status: 'placed',
        delivery_type: orderPayload.deliveryType,
        scheduled_date: orderPayload.scheduledDate,
        time_slot: orderPayload.timeSlot,
        delivery_slot_id: orderPayload.slotMeta?.id ?? null,
        delivery_otp: null,
        otp_expires_at: null,
        otp_attempts: 0,
        status_history: [
          {
            status: 'placed',
            at: nowIso,
            actor_role: 'customer',
            note: 'Order placed via Cash on Delivery'
          }
        ],
        idempotency_key: cleanIdemKey || null,
        cod_collected: false,
        cod_reconciled: false,
        created_at: nowIso,
        updated_at: nowIso
      };

      const orderRef = doc(firestoreDb, 'orders', String(orderId));
      tx.set(orderRef, newOrder);

      // Record initial payment_history event atomically
      const payId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'payment_history', String(payId)), {
        id: payId,
        order_id: orderId,
        order_number: orderNumber,
        store_id: null,
        customer_id: orderPayload.customerId,
        amount: totalAmount,
        payment_mode: 'COD',
        payment_status: 'pending',
        event: 'order_placed',
        created_at: nowIso
      });

      if (idemRef) {
        tx.set(idemRef, {
          order_id: orderId,
          order_number: orderNumber,
          customer_id: orderPayload.customerId,
          created_at: nowIso
        });
      }

      // 5. Create Order Items
      const createdItems: OrderItemDoc[] = [];
      for (const vi of validatedItems) {
        const itemId = nextUniqueNumericId();
        const itemDoc: OrderItemDoc = {
          id: itemId,
          order_id: orderId,
          product_id: vi.product.id,
          product_name: vi.product.name,
          unit: vi.product.unit,
          product_type: vi.productType,
          price: vi.appliedUnitPrice,
          regular_unit_price: vi.regularUnitPrice,
          quantity: vi.requestedQty,
          total: vi.itemTotal,
          savings: vi.savings,
          applied_slab_label: vi.appliedSlabLabel,
          image_url: vi.product.image_url
        };
        const itemRef = doc(firestoreDb, 'order_items', String(itemId));
        tx.set(itemRef, itemDoc);
        createdItems.push(itemDoc);
      }

      // 6. Notifications (Customer + Admins)
      const custNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(custNotifId)), {
        id: custNotifId,
        user_id: orderPayload.customerId,
        title: 'Order Placed Successfully! 🎉',
        message: `Your S Kirana order #${orderNumber} for ₹${totalAmount} has been placed. Payment via Cash on Delivery.`,
        type: 'order',
        is_read: false,
        order_id: orderId,
        created_at: nowIso
      });

      for (const adm of adminUsers) {
        const admNotifId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'notifications', String(admNotifId)), {
          id: admNotifId,
          user_id: adm.id,
          title: 'New S Kirana Order! 🛒',
          message: `Order #${orderNumber} for ₹${totalAmount} placed by ${orderPayload.customerName} (${orderPayload.customerPhone}).`,
          type: 'order',
          is_read: false,
          order_id: orderId,
          created_at: nowIso
        });
      }

      return { order: newOrder, items: createdItems };
    });
  },

  async list(filters?: { customer_id?: number; rider_id?: number; store_id?: number }): Promise<OrderDoc[]> {
    let snap;
    if (filters?.customer_id) {
      snap = await getDocs(query(collection(firestoreDb, 'orders'), where('customer_id', '==', filters.customer_id)));
    } else if (filters?.store_id) {
      snap = await getDocs(query(collection(firestoreDb, 'orders'), where('store_id', '==', filters.store_id)));
    } else if (filters?.rider_id) {
      snap = await getDocs(query(collection(firestoreDb, 'orders'), where('rider_id', '==', filters.rider_id)));
    } else {
      snap = await getDocs(collection(firestoreDb, 'orders'));
    }

    let orders = snap.docs.map(d => withDocId<OrderDoc>(d));
    if (filters?.customer_id) {
      orders = orders.filter(o => o.customer_id === filters.customer_id);
    }
    if (filters?.rider_id) {
      orders = orders.filter(o => o.rider_id === filters.rider_id);
    }
    if (filters?.store_id) {
      orders = orders.filter(o => o.store_id === filters.store_id);
    }
    return orders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async listItemsForOrders(orderIds: number[]): Promise<Map<number, OrderItemDoc[]>> {
    const map = new Map<number, OrderItemDoc[]>();
    const uniqueIds = Array.from(new Set(orderIds.filter(id => Number.isFinite(id) && id > 0)));
    if (uniqueIds.length === 0) return map;

    for (let i = 0; i < uniqueIds.length; i += 30) {
      const chunk = uniqueIds.slice(i, i + 30);
      const q = query(collection(firestoreDb, 'order_items'), where('order_id', 'in', chunk));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const it = withDocId<OrderItemDoc>(d);
        if (!map.has(it.order_id)) map.set(it.order_id, []);
        map.get(it.order_id)!.push(it);
      }
    }
    return map;
  },

  async listItemsMap(): Promise<Map<number, OrderItemDoc[]>> {
    const itemsSnap = await getDocs(collection(firestoreDb, 'order_items'));
    const map = new Map<number, OrderItemDoc[]>();
    for (const d of itemsSnap.docs) {
      const it = withDocId<OrderItemDoc>(d);
      if (!map.has(it.order_id)) map.set(it.order_id, []);
      map.get(it.order_id)!.push(it);
    }
    return map;
  },

  async findById(id: number): Promise<{ order: OrderDoc | null; items: OrderItemDoc[] }> {
    const orderRef = doc(firestoreDb, 'orders', String(id));
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) return { order: null, items: [] };

    const itemsQuery = query(collection(firestoreDb, 'order_items'), where('order_id', '==', id));
    const itemsSnap = await getDocs(itemsQuery);
    const items = itemsSnap.docs.map(d => withDocId<OrderItemDoc>(d));

    return { order: withDocId<OrderDoc>(orderSnap), items };
  },

  async cancelOrderTransactional(
    orderId: number,
    reason: string,
    cancelledBy: { id: number; name: string; role: string },
    adminUsers: UserDoc[]
  ): Promise<OrderDoc> {
    const orderRef = doc(firestoreDb, 'orders', String(orderId));
    const itemsSnapPre = await getDocs(query(collection(firestoreDb, 'order_items'), where('order_id', '==', orderId)));
    const items = itemsSnapPre.docs.map(d => d.data() as OrderItemDoc);

    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) throw new Error('Order not found.');
      const order = snap.data() as OrderDoc;

      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Order cannot be cancelled because it is already ${order.status}.`);
      }
      if (order.status === 'dispatched' && cancelledBy.role === 'customer') {
        throw new Error('Order is already out for delivery. Please contact S Kirana support to cancel.');
      }

      // Read scheduled slot booking doc & all product docs BEFORE any writes
      const slotBookingRef =
        order.delivery_type === 'scheduled' && order.delivery_slot_id
          ? doc(firestoreDb, 'slot_bookings', makeSlotBookingKey(order.scheduled_date, order.delivery_slot_id))
          : null;

      const [slotSnap, prodSnapshots] = await Promise.all([
        slotBookingRef ? tx.get(slotBookingRef) : Promise.resolve(null),
        Promise.all(
          items.map(async (item) => {
            const prodRef = doc(firestoreDb, 'products', String(item.product_id));
            const prodSnap = await tx.get(prodRef);
            return { item, prodRef, prodSnap };
          })
        )
      ]);

      const nowIso = new Date().toISOString();

      if (slotBookingRef && slotSnap && slotSnap.exists()) {
        const currentCount = Number(slotSnap.data()?.count || 0);
        tx.update(slotBookingRef, {
          count: Math.max(0, currentCount - 1),
          updated_at: nowIso
        });
      }

      for (const { item, prodRef, prodSnap } of prodSnapshots) {
        if (prodSnap.exists()) {
          const prod = prodSnap.data() as ProductDoc;
          const restoredStock = Math.round((prod.stock + item.quantity) * 100) / 100;
          tx.update(prodRef, {
            stock: restoredStock,
            updated_at: nowIso
          });

          const logId = nextUniqueNumericId();
          tx.set(doc(firestoreDb, 'inventory', String(logId)), {
            id: logId,
            product_id: item.product_id,
            change_type: 'order_cancel_restore',
            quantity_change: item.quantity,
            stock_after: restoredStock,
            reference_id: order.order_number,
            notes: `Restored from cancelled order ${order.order_number}`,
            created_at: nowIso
          });
        }
      }

      const isAdminReject = cancelledBy.role === 'admin';
      const cleanReason = reason?.trim() || (isAdminReject ? `Cancelled by ${cancelledBy.name}` : 'Cancelled by customer');

      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];
      const updatedOrder: OrderDoc = {
        ...order,
        status: 'cancelled',
        payment_status: 'cancelled',
        failure_reason: cleanReason,
        rejection_reason: isAdminReject ? cleanReason : (order.rejection_reason ?? null),
        cancelled_by_role: cancelledBy.role,
        cancelled_at: nowIso,
        status_history: [
          ...existingHistory,
          { status: 'cancelled', at: nowIso, actor_role: cancelledBy.role, note: cleanReason }
        ],
        updated_at: nowIso
      };
      tx.set(orderRef, updatedOrder);

      const payId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'payment_history', String(payId)), {
        id: payId,
        order_id: orderId,
        order_number: order.order_number,
        store_id: null,
        customer_id: order.customer_id,
        amount: order.total_amount,
        payment_mode: order.payment_mode || 'COD',
        payment_status: 'cancelled',
        event: isAdminReject ? 'order_rejected' : 'order_cancelled',
        created_at: nowIso
      });

      const cNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(cNotifId)), {
        id: cNotifId,
        user_id: order.customer_id,
        title: isAdminReject ? 'Order Cancelled by S Kirana' : 'Order Cancelled',
        message: isAdminReject
          ? `Order #${order.order_number} was cancelled (${cleanReason}).`
          : `Order #${order.order_number} has been cancelled. Reserved items have been released.`,
        type: 'order',
        is_read: false,
        order_id: orderId,
        created_at: nowIso
      });

      for (const adm of adminUsers) {
        const aNotifId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'notifications', String(aNotifId)), {
          id: aNotifId,
          user_id: adm.id,
          title: 'Order Cancelled ⚠️',
          message: `Order #${order.order_number} was cancelled by ${cancelledBy.name} (${cancelledBy.role}). Stock was restored.`,
          type: 'order',
          is_read: false,
          order_id: orderId,
          created_at: nowIso
        });
      }

      return updatedOrder;
    });
  },

  async updateStatus(
    id: number,
    status: OrderDoc['status'],
    extra?: {
      cod_collected?: boolean;
      cod_collected_at?: string;
      payment_status?: 'pending' | 'paid' | 'cancelled';
      rejection_reason?: string;
      actor_role?: string;
      note?: string;
    }
  ): Promise<OrderDoc | null> {
    if (status === 'delivered') {
      throw new Error('Orders can only be marked delivered via Delivery Boy 4-digit OTP verification.');
    }
    const ref = doc(firestoreDb, 'orders', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const order = snap.data() as OrderDoc;
      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Order is already ${order.status} and cannot transition to "${status}".`);
      }

      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];
      const { actor_role, note, ...fieldExtras } = extra || {};
      const updated: OrderDoc = {
        ...order,
        status,
        ...fieldExtras,
        status_history: [
          ...existingHistory,
          { status, at: nowIso, actor_role: actor_role || 'admin', note: note || `Order marked ${status}` }
        ],
        updated_at: nowIso
      };
      tx.set(ref, updated, { merge: true });

      const labelMap: Record<string, string> = {
        confirmed: 'accepted & confirmed',
        packed: 'packed & ready for dispatch',
        dispatched: 'out for delivery',
        delivered: 'delivered',
        cancelled: 'cancelled'
      };

      const notifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(notifId)), {
        id: notifId,
        user_id: updated.customer_id,
        title: `Order Update: ${(labelMap[status] || status).toUpperCase()}`,
        message: `Your S Kirana order #${updated.order_number} is now ${labelMap[status] || status}.`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      return updated;
    });
  },

  async assignRider(id: number, rider: { id: number; name: string; phone: string }): Promise<OrderDoc | null> {
    const ref = doc(firestoreDb, 'orders', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const order = snap.data() as OrderDoc;
      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Cannot assign a delivery boy to a ${order.status} order.`);
      }
      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];
      const updated: OrderDoc = {
        ...order,
        rider_id: rider.id,
        rider_name: rider.name,
        rider_phone: rider.phone,
        status_history: [
          ...existingHistory,
          { status: order.status, at: nowIso, actor_role: 'admin', note: `Assigned to delivery boy ${rider.name}` }
        ],
        updated_at: nowIso
      };
      tx.set(ref, updated, { merge: true });

      const riderNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(riderNotifId)), {
        id: riderNotifId,
        user_id: rider.id,
        title: 'New Delivery Assigned! 🛵',
        message: `Order #${updated.order_number} (₹${updated.total_amount} COD) for ${updated.customer_name} has been assigned to you.`,
        type: 'delivery',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      const custNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(custNotifId)), {
        id: custNotifId,
        user_id: updated.customer_id,
        title: 'Delivery Partner Assigned 🛵',
        message: `${rider.name} (${rider.phone}) will deliver your S Kirana order #${updated.order_number}.`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      return updated;
    });
  },

  async updateDeliveryFee(id: number, newFee: number): Promise<OrderDoc | null> {
    const ref = doc(firestoreDb, 'orders', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const order = snap.data() as OrderDoc;
      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Cannot adjust delivery fee for a ${order.status} order.`);
      }
      const cleanFee = Math.max(0, Math.round(Number(newFee) * 100) / 100);
      const totalAmount = Math.round(
        (Number(order.subtotal || 0) + cleanFee + Number(order.handling_fee || 0) + Number(order.tip_amount || 0)) * 100
      ) / 100;
      const nowIso = new Date().toISOString();
      const updated: OrderDoc = {
        ...order,
        delivery_fee: cleanFee,
        delivery_fee_rule: 'Admin Custom Override',
        total_amount: totalAmount,
        updated_at: nowIso
      };
      tx.set(ref, updated, { merge: true });

      const notifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(notifId)), {
        id: notifId,
        user_id: updated.customer_id,
        title: 'Order Delivery Fee Updated',
        message: `Delivery fee for order #${updated.order_number} was updated to ₹${cleanFee}. New payable total: ₹${totalAmount}.`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      return updated;
    });
  },

  async dispatchWithOtp(id: number, otp: string): Promise<OrderDoc> {
    const ref = doc(firestoreDb, 'orders', String(id));
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Order not found.');
      const order = snap.data() as OrderDoc;
      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Order is already ${order.status}.`);
      }
      if (!order.rider_id) {
        throw new Error('Please assign a delivery boy before dispatching this order.');
      }

      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];

      const updated: OrderDoc = {
        ...order,
        status: 'dispatched',
        delivery_otp: otp,
        otp_expires_at: expiresAt,
        otp_attempts: 0,
        status_history: [
          ...existingHistory,
          { status: 'dispatched', at: nowIso, actor_role: 'admin', note: `Dispatched with delivery boy ${order.rider_name || ''}` }
        ],
        updated_at: nowIso
      };
      tx.set(ref, updated, { merge: true });

      const custNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(custNotifId)), {
        id: custNotifId,
        user_id: updated.customer_id,
        title: 'Order Out for Delivery! 🛵',
        message: `Order #${updated.order_number} is out for delivery with ${updated.rider_name || 'our delivery partner'}. Share Delivery OTP ${otp} upon receiving your groceries & paying ₹${updated.total_amount} COD.`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      if (updated.rider_id) {
        const riderNotifId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'notifications', String(riderNotifId)), {
          id: riderNotifId,
          user_id: updated.rider_id,
          title: 'Order Dispatched — Ready for Drop-off',
          message: `Order #${updated.order_number} is dispatched. Collect ₹${updated.total_amount} COD and verify customer's 4-digit OTP.`,
          type: 'delivery',
          is_read: false,
          order_id: id,
          created_at: nowIso
        });
      }

      return updated;
    });
  },

  async verifyOtpAndDeliverTransactional(
    id: number,
    riderId: number,
    inputOtp: string
  ): Promise<{ ok: true; order: OrderDoc } | { ok: false; error: string; statusCode?: number }> {
    const orderRef = doc(firestoreDb, 'orders', String(id));
    const adminUsers = await usersRepo.listAdmins();

    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        return { ok: false as const, error: 'Order not found.', statusCode: 404 };
      }
      const order = snap.data() as OrderDoc;

      if (order.rider_id !== riderId) {
        return { ok: false as const, error: 'Forbidden: This order is not assigned to you.', statusCode: 403 };
      }
      if (order.status !== 'dispatched') {
        return {
          ok: false as const,
          error: `Order must be dispatched before OTP verification. Current status: ${order.status}`,
          statusCode: 400
        };
      }
      const attempts = Number(order.otp_attempts || 0);
      if (attempts >= 5) {
        return {
          ok: false as const,
          error: 'Maximum OTP verification attempts exceeded. Please contact Admin to re-dispatch.',
          statusCode: 400
        };
      }
      if (order.otp_expires_at && new Date(order.otp_expires_at).getTime() < Date.now()) {
        return {
          ok: false as const,
          error: 'Delivery OTP has expired. Please ask Admin to dispatch a fresh OTP.',
          statusCode: 400
        };
      }

      const cleanOtp = String(inputOtp || '').trim();
      if (!cleanOtp || String(order.delivery_otp || '') !== cleanOtp) {
        tx.update(orderRef, {
          otp_attempts: attempts + 1,
          updated_at: new Date().toISOString()
        });
        const remaining = Math.max(0, 4 - attempts);
        return {
          ok: false as const,
          error:
            remaining > 0
              ? `Incorrect 4-digit Delivery OTP. ${remaining} attempt(s) remaining.`
              : 'Incorrect 4-digit Delivery OTP. Maximum attempts reached; contact Admin.',
          statusCode: 400
        };
      }

      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];
      const deliveredOrder: OrderDoc = {
        ...order,
        status: 'delivered',
        payment_status: 'paid',
        cod_collected: true,
        cod_collected_at: nowIso,
        failure_reason: null,
        status_history: [
          ...existingHistory,
          { status: 'delivered', at: nowIso, actor_role: 'rider', note: 'Delivered & COD collected with 4-digit OTP verification' }
        ],
        updated_at: nowIso
      };
      tx.set(orderRef, deliveredOrder, { merge: true });

      const payId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'payment_history', String(payId)), {
        id: payId,
        order_id: id,
        order_number: deliveredOrder.order_number,
        store_id: null,
        customer_id: deliveredOrder.customer_id,
        amount: deliveredOrder.total_amount,
        payment_mode: deliveredOrder.payment_mode || 'COD',
        payment_status: 'paid',
        event: 'cod_otp_delivered',
        created_at: nowIso
      });

      const custNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(custNotifId)), {
        id: custNotifId,
        user_id: deliveredOrder.customer_id,
        title: 'Order Delivered! ✅',
        message: `Your S Kirana order #${deliveredOrder.order_number} has been delivered and ₹${deliveredOrder.total_amount} COD settled. Thank you for shopping!`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      for (const adm of adminUsers) {
        const aNotifId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'notifications', String(aNotifId)), {
          id: aNotifId,
          user_id: adm.id,
          title: 'Order Delivered & COD Collected ✅',
          message: `${deliveredOrder.rider_name || 'Delivery Boy'} delivered #${deliveredOrder.order_number} and collected ₹${deliveredOrder.total_amount} COD.`,
          type: 'order',
          is_read: false,
          order_id: id,
          created_at: nowIso
        });
      }

      return { ok: true as const, order: deliveredOrder };
    });
  },

  async reportDeliveryFailure(id: number, riderId: number, reason: string): Promise<OrderDoc> {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw new Error('Please specify a failure reason.');
    }
    const orderRef = doc(firestoreDb, 'orders', String(id));
    const admins = await usersRepo.listAdmins();

    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) throw new Error('Order not found.');
      const order = snap.data() as OrderDoc;
      if (order.rider_id !== riderId) {
        throw new Error('Forbidden: This order is not assigned to you.');
      }
      if (['delivered', 'cancelled'].includes(order.status)) {
        throw new Error(`Cannot report delivery failure for a ${order.status} order.`);
      }

      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(order.status_history) ? order.status_history : [];
      const updated: OrderDoc = {
        ...order,
        failure_reason: cleanReason,
        status_history: [
          ...existingHistory,
          { status: order.status, at: nowIso, actor_role: 'rider', note: `Delivery attempt failed: ${cleanReason}` }
        ],
        updated_at: nowIso
      };
      tx.set(orderRef, updated, { merge: true });

      for (const adm of admins) {
        const admNotifId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'notifications', String(admNotifId)), {
          id: admNotifId,
          user_id: adm.id,
          title: 'Delivery Attempt Failed ⚠️',
          message: `${order.rider_name || 'Delivery Boy'} reported failed attempt for #${order.order_number}: ${cleanReason}`,
          type: 'delivery',
          is_read: false,
          order_id: id,
          created_at: nowIso
        });
      }

      const custNotifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(custNotifId)), {
        id: custNotifId,
        user_id: order.customer_id,
        title: 'Delivery Attempt Notice ⚠️',
        message: `We could not deliver your S Kirana order #${order.order_number} (${cleanReason}). Our team will reach out shortly.`,
        type: 'order',
        is_read: false,
        order_id: id,
        created_at: nowIso
      });

      return updated;
    });
  }
};

// ----------------------------------------------------
// SETTINGS REPOSITORY
// ----------------------------------------------------
export interface DeliverySlab {
  min_km: number;
  max_km: number;
  fee: number;
  label: string;
}

export interface DeliverySettingsDoc {
  default_delivery_fee: number;
  handling_fee: number;
  min_order_amount: number;
  free_delivery_threshold: number;
  max_delivery_distance_km: number;
  delivery_pricing_mode: 'slabs' | 'per_km';
  per_km_rate: number;
  base_delivery_fee: number;
  warehouse_lat: number;
  warehouse_lng: number;
  warehouse_address: string;
  delivery_slabs: DeliverySlab[];
  delivery_areas: string[];
  updated_at: string;
}

export const DEFAULT_DELIVERY_SLABS: DeliverySlab[] = [
  { min_km: 0, max_km: 2, fee: 15, label: '0 - 2 km' },
  { min_km: 2, max_km: 5, fee: 25, label: '2 - 5 km' },
  { min_km: 5, max_km: 10, fee: 40, label: '5 - 10 km' }
];

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettingsDoc = {
  default_delivery_fee: 25,
  handling_fee: 5,
  min_order_amount: 0,
  free_delivery_threshold: 499,
  max_delivery_distance_km: 15,
  delivery_pricing_mode: 'slabs',
  per_km_rate: 8,
  base_delivery_fee: 10,
  warehouse_lat: 20.4832,
  warehouse_lng: 77.4864,
  warehouse_address: 'S Kirana Main Dark Store',
  delivery_slabs: DEFAULT_DELIVERY_SLABS,
  delivery_areas: ['Local City Center', 'Station Road', 'Main Market', 'Civil Lines'],
  updated_at: new Date().toISOString()
};

export function calculateTieredDeliveryFee(
  distanceKm: number,
  settings: DeliverySettingsDoc,
  subtotal?: number
): { delivery_fee: number; matched_slab_label: string } {
  const cleanDist = Math.max(0, Number(distanceKm) || 0);
  if (
    typeof subtotal === 'number' &&
    settings.free_delivery_threshold > 0 &&
    subtotal >= settings.free_delivery_threshold
  ) {
    return {
      delivery_fee: 0,
      matched_slab_label: `Free Delivery (Orders ₹${settings.free_delivery_threshold}+)`
    };
  }

  if (settings.delivery_pricing_mode === 'per_km') {
    const base = Math.max(0, Number(settings.base_delivery_fee || 0));
    const rate = Math.max(0, Number(settings.per_km_rate || 0));
    const fee = Math.round(base + cleanDist * rate);
    return {
      delivery_fee: fee,
      matched_slab_label: `₹${base} base + ₹${rate}/km (${cleanDist.toFixed(1)} km)`
    };
  }

  const slabs = Array.isArray(settings.delivery_slabs) && settings.delivery_slabs.length > 0
    ? [...settings.delivery_slabs].sort((a, b) => a.min_km - b.min_km)
    : DEFAULT_DELIVERY_SLABS;

  const matched =
    slabs.find(s => cleanDist >= s.min_km && cleanDist <= s.max_km) ||
    slabs[slabs.length - 1];

  if (matched) {
    return {
      delivery_fee: Math.max(0, Number(matched.fee) || 0),
      matched_slab_label: matched.label || `${matched.min_km}-${matched.max_km} km`
    };
  }

  return {
    delivery_fee: Math.max(0, Number(settings.default_delivery_fee) || 25),
    matched_slab_label: 'Standard Delivery'
  };
}

export const settingsRepo = {
  normalizeDeliverySettings(raw?: Partial<DeliverySettingsDoc>): DeliverySettingsDoc {
    const merged = { ...DEFAULT_DELIVERY_SETTINGS, ...(raw || {}) };
    const cleanSlabs = Array.isArray(merged.delivery_slabs) && merged.delivery_slabs.length > 0
      ? merged.delivery_slabs.map(s => ({
          min_km: Math.max(0, Number(s.min_km) || 0),
          max_km: Math.max(0.1, Number(s.max_km) || 5),
          fee: Math.max(0, Number(s.fee) || 0),
          label: String(s.label || `${Number(s.min_km) || 0} - ${Number(s.max_km) || 5} km`).trim()
        }))
      : DEFAULT_DELIVERY_SLABS;
    return {
      default_delivery_fee: Math.max(0, Number(merged.default_delivery_fee) || 0),
      handling_fee: Math.max(0, Number(merged.handling_fee) || 0),
      min_order_amount: Math.max(0, Number(merged.min_order_amount) || 0),
      free_delivery_threshold: Math.max(0, Number(merged.free_delivery_threshold) || 0),
      max_delivery_distance_km: Math.max(1, Number(merged.max_delivery_distance_km) || 15),
      delivery_pricing_mode: merged.delivery_pricing_mode === 'per_km' ? 'per_km' : 'slabs',
      per_km_rate: Math.max(0, Number(merged.per_km_rate) || 0),
      base_delivery_fee: Math.max(0, Number(merged.base_delivery_fee) || 0),
      warehouse_lat: Number.isFinite(Number(merged.warehouse_lat)) ? Number(merged.warehouse_lat) : DEFAULT_DELIVERY_SETTINGS.warehouse_lat,
      warehouse_lng: Number.isFinite(Number(merged.warehouse_lng)) ? Number(merged.warehouse_lng) : DEFAULT_DELIVERY_SETTINGS.warehouse_lng,
      warehouse_address: String(merged.warehouse_address || DEFAULT_DELIVERY_SETTINGS.warehouse_address).trim(),
      delivery_slabs: cleanSlabs,
      delivery_areas: Array.isArray(merged.delivery_areas)
        ? merged.delivery_areas.map(a => String(a).trim()).filter(Boolean)
        : DEFAULT_DELIVERY_SETTINGS.delivery_areas,
      updated_at: merged.updated_at || new Date().toISOString()
    };
  },

  async getDeliverySettings(): Promise<DeliverySettingsDoc> {
    const ref = doc(firestoreDb, 'settings', 'delivery_config');
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const defaults = this.normalizeDeliverySettings();
      await setDoc(ref, defaults);
      return defaults;
    }
    return this.normalizeDeliverySettings(snap.data() as Partial<DeliverySettingsDoc>);
  },

  async updateDeliverySettings(data: Partial<DeliverySettingsDoc>): Promise<DeliverySettingsDoc> {
    const ref = doc(firestoreDb, 'settings', 'delivery_config');
    const current = await this.getDeliverySettings();
    const updated = this.normalizeDeliverySettings({
      ...current,
      ...data,
      updated_at: new Date().toISOString()
    });
    await setDoc(ref, updated, { merge: true });
    return updated;
  },

  async getPlatformSettings(): Promise<PlatformSettingsDoc> {
    const ref = doc(firestoreDb, 'settings', 'platform_config');
    const snap = await getDoc(ref);
    const defaults: PlatformSettingsDoc = {
      platform_name: 'S Kirana',
      support_phone: '9699925206',
      support_email: 'contactfindmyproduct@gmail.com',
      city: 'Local Delivery Zone',
      require_store_approval: false,
      store_visibility_rule: 'approved_active_valid_location',
      service_available: true,
      maintenance_message: '',
      monetization_enabled: false,
      subscriptions_enabled: false,
      featured_stores_enabled: false,
      store_ads_enabled: false,
      admob_enabled: false,
      adsense_enabled: false,
      updated_at: new Date().toISOString()
    };

    if (!snap.exists()) {
      await setDoc(ref, defaults);
      return defaults;
    }

    const existing = snap.data() as Partial<PlatformSettingsDoc>;
    const existingEmail = String(existing.support_email || '').trim();
    const isOutdatedEmail =
      !existingEmail ||
      /fmpsupermart/i.test(existingEmail) ||
      existingEmail.toLowerCase() === 'support@skirana.in';
    const existingName = String(existing.platform_name || '').trim();
    const isOutdatedName = !existingName || /fmp|supermart/i.test(existingName);
    return {
      ...defaults,
      ...existing,
      platform_name: isOutdatedName ? 'S Kirana' : existingName,
      support_email: isOutdatedEmail ? 'contactfindmyproduct@gmail.com' : existingEmail,
      require_store_approval: false,
      store_visibility_rule:
        existing.store_visibility_rule === 'approved_active_open_only'
          ? 'approved_active_open_only'
          : 'approved_active_valid_location',
      service_available: existing.service_available !== false,
      monetization_enabled: false,
      subscriptions_enabled: false,
      featured_stores_enabled: false,
      store_ads_enabled: false,
      admob_enabled: false,
      adsense_enabled: false
    };
  },

  async updatePlatformSettings(data: Partial<PlatformSettingsDoc>): Promise<PlatformSettingsDoc> {
    const ref = doc(firestoreDb, 'settings', 'platform_config');
    const current = await this.getPlatformSettings();
    const updated: PlatformSettingsDoc = {
      ...current,
      ...data,
      monetization_enabled: false,
      subscriptions_enabled: false,
      featured_stores_enabled: false,
      store_ads_enabled: false,
      admob_enabled: false,
      adsense_enabled: false,
      updated_at: new Date().toISOString()
    };
    await setDoc(ref, updated, { merge: true });
    return updated;
  }
};

export interface PlatformSettingsDoc {
  platform_name: string;
  support_phone: string;
  support_email: string;
  city: string;
  require_store_approval: boolean;
  store_visibility_rule: 'approved_active_valid_location' | 'approved_active_open_only';
  service_available: boolean;
  maintenance_message: string;
  monetization_enabled: boolean;
  subscriptions_enabled: boolean;
  featured_stores_enabled: boolean;
  store_ads_enabled: boolean;
  admob_enabled: boolean;
  adsense_enabled: boolean;
  updated_at: string;
}

// ----------------------------------------------------
// DELIVERY SLOTS REPOSITORY
// ----------------------------------------------------
export interface DeliverySlotDoc {
  id: number;
  name: string;
  time_window: string;
  max_orders_per_slot: number;
  is_active: boolean;
  display_order: number;
}

export const deliverySlotsRepo = {
  async list(includeInactive = false): Promise<DeliverySlotDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'delivery_slots'));
    const all = snap.docs.map(d => withDocId<DeliverySlotDoc>(d));
    const list = includeInactive ? all : all.filter(s => s.is_active !== false);
    return list.sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || a.id - b.id);
  },

  async create(data: Omit<DeliverySlotDoc, 'id'>, customId?: number): Promise<DeliverySlotDoc> {
    const id = customId || (await getNextId('delivery_slots'));
    const slot: DeliverySlotDoc = { ...data, id };
    await setDoc(doc(firestoreDb, 'delivery_slots', String(id)), slot);
    return slot;
  },

  async update(id: number, data: Partial<DeliverySlotDoc>): Promise<DeliverySlotDoc | null> {
    const ref = doc(firestoreDb, 'delivery_slots', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), ...data };
    await setDoc(ref, updated, { merge: true });
    return updated as DeliverySlotDoc;
  },

  async deactivate(id: number): Promise<boolean> {
    const ref = doc(firestoreDb, 'delivery_slots', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    await updateDoc(ref, { is_active: false });
    return true;
  }
};

// ----------------------------------------------------
// NOTIFICATIONS REPOSITORY
// ----------------------------------------------------
export interface NotificationDoc {
  id: number;
  user_id: number;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
  order_id?: number | null;
  created_at: string;
}

export const notificationsRepo = {
  async listForUser(userId: number): Promise<NotificationDoc[]> {
    const q = query(collection(firestoreDb, 'notifications'), where('user_id', '==', userId));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => withDocId<NotificationDoc>(d))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 25);
  },

  async create(data: Omit<NotificationDoc, 'id' | 'is_read' | 'created_at'>): Promise<NotificationDoc> {
    const id = nextUniqueNumericId();
    const notif: NotificationDoc = {
      ...data,
      id,
      is_read: false,
      created_at: new Date().toISOString()
    };
    await setDoc(doc(firestoreDb, 'notifications', String(id)), notif);
    return notif;
  },

  async markRead(id: number, userId: number): Promise<boolean> {
    const ref = doc(firestoreDb, 'notifications', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists() || snap.data()?.user_id !== userId) return false;
    await updateDoc(ref, { is_read: true });
    return true;
  },

  async markAllRead(userId: number): Promise<boolean> {
    const q = query(collection(firestoreDb, 'notifications'), where('user_id', '==', userId));
    const snap = await getDocs(q);
    const userNotifs = snap.docs.filter(d => !d.data()?.is_read);
    for (const d of userNotifs) {
      await updateDoc(d.ref, { is_read: true });
    }
    return true;
  }
};

// ----------------------------------------------------
// FAVORITES REPOSITORY
// ----------------------------------------------------
export interface FavoriteDoc {
  id: number;
  customer_id: number;
  product_id: number;
  created_at: string;
}

export const favoritesRepo = {
  async listForCustomer(customerId: number): Promise<any[]> {
    const q = query(collection(firestoreDb, 'favorites'), where('customer_id', '==', customerId));
    const snap = await getDocs(q);
    const favs = snap.docs.map(d => d.data() as FavoriteDoc);
    if (favs.length === 0) return [];

    const products = await productsRepo.list();
    const prodMap = new Map(products.map(p => [p.id, p]));

    return favs
      .map(f => {
        const prod = prodMap.get(f.product_id);
        if (!prod) return null;
        return {
          ...prod,
          favorited_at: f.created_at
        };
      })
      .filter(Boolean);
  },

  async toggle(customerId: number, productId: number): Promise<boolean> {
    const q = query(
      collection(firestoreDb, 'favorites'),
      where('customer_id', '==', customerId),
      where('product_id', '==', productId)
    );
    const snap = await getDocs(q);
    const existing = snap.docs[0];

    if (existing) {
      await deleteDoc(existing.ref);
      return false; // Removed
    } else {
      const id = nextUniqueNumericId();
      await setDoc(doc(firestoreDb, 'favorites', String(id)), {
        id,
        customer_id: customerId,
        product_id: productId,
        created_at: new Date().toISOString()
      });
      return true; // Added
    }
  }
};

// ----------------------------------------------------
// REVIEWS REPOSITORY
// ----------------------------------------------------
export interface ReviewDoc {
  id: number;
  product_id: number;
  customer_id: number;
  customer_name: string;
  order_id?: number | null;
  rating: number;
  review_text: string;
  status: 'approved' | 'rejected';
  created_at: string;
}

export const reviewsRepo = {
  async listForProduct(productId: number): Promise<{ reviews: ReviewDoc[]; stats: { review_count: number; average_rating: number } }> {
    const q = query(collection(firestoreDb, 'reviews'), where('product_id', '==', productId));
    const snap = await getDocs(q);
    const reviews = snap.docs
      .map(d => d.data() as ReviewDoc)
      .filter(r => r.status === 'approved')
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const count = reviews.length;
    const avg = count > 0 ? Number((reviews.reduce((s, r) => s + r.rating, 0) / count).toFixed(1)) : 0;
    return { reviews, stats: { review_count: count, average_rating: avg } };
  },

  async create(data: Omit<ReviewDoc, 'id' | 'created_at'>): Promise<ReviewDoc> {
    const id = nextUniqueNumericId();
    const review: ReviewDoc = {
      ...data,
      id,
      created_at: new Date().toISOString()
    };
    await setDoc(doc(firestoreDb, 'reviews', String(id)), review);
    return review;
  },

  async listAll(): Promise<any[]> {
    const snap = await getDocs(collection(firestoreDb, 'reviews'));
    const reviews = snap.docs
      .map(d => withDocId<ReviewDoc>(d))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const products = await productsRepo.list();
    const prodMap = new Map(products.map(p => [p.id, p]));

    return reviews.map(r => ({
      ...r,
      product_name: prodMap.get(r.product_id)?.name || `Product #${r.product_id}`,
      product_image: prodMap.get(r.product_id)?.image_url || null
    }));
  },

  async updateStatus(id: number, status: 'approved' | 'rejected'): Promise<ReviewDoc | null> {
    const ref = doc(firestoreDb, 'reviews', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const updated = { ...snap.data(), status };
    await setDoc(ref, updated, { merge: true });
    return updated as ReviewDoc;
  },

  async deleteReview(id: number): Promise<boolean> {
    const ref = doc(firestoreDb, 'reviews', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    await deleteDoc(ref);
    return true;
  }
};

// ----------------------------------------------------
// SUPPLIERS & PURCHASE ORDERS REPOSITORY
// ----------------------------------------------------
export interface SupplierDoc {
  id: number;
  name: string;
  contact_person: string;
  phone: string;
  email: string | null;
  address: string;
  city: string;
  gst_number: string;
  created_at: string;
}

export interface PurchaseOrderDoc {
  id: number;
  po_number: string;
  supplier_id: number;
  supplier_name: string;
  status: 'pending' | 'received';
  total_amount: number;
  notes: string | null;
  created_at: string;
  received_at?: string | null;
  item_count?: number;
}

export interface PurchaseOrderItemDoc {
  id: number;
  purchase_order_id: number;
  product_id: number;
  product_name: string;
  quantity: number;
  cost_price: number;
  total: number;
}

export const suppliersRepo = {
  async list(): Promise<SupplierDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'suppliers'));
    return snap.docs.map(d => withDocId<SupplierDoc>(d)).sort((a, b) => a.id - b.id);
  },

  async findById(id: number): Promise<SupplierDoc | null> {
    const ref = doc(firestoreDb, 'suppliers', String(id));
    const snap = await getDoc(ref);
    return snap.exists() ? withDocId<SupplierDoc>(snap) : null;
  },

  async create(data: Omit<SupplierDoc, 'id' | 'created_at'>, customId?: number): Promise<SupplierDoc> {
    const id = customId || (await getNextId('suppliers'));
    const sup: SupplierDoc = { ...data, id, created_at: new Date().toISOString() };
    await setDoc(doc(firestoreDb, 'suppliers', String(id)), sup);
    return sup;
  }
};

export const purchaseOrdersRepo = {
  async list(): Promise<PurchaseOrderDoc[]> {
    const snap = await getDocs(collection(firestoreDb, 'purchase_orders'));
    const itemsSnap = await getDocs(collection(firestoreDb, 'purchase_order_items'));
    const items = itemsSnap.docs.map(d => withDocId<PurchaseOrderItemDoc>(d));

    const countMap: Record<number, number> = {};
    for (const it of items) {
      countMap[it.purchase_order_id] = (countMap[it.purchase_order_id] || 0) + 1;
    }

    const pos = snap.docs.map(d => {
      const data = withDocId<PurchaseOrderDoc>(d);
      return {
        ...data,
        item_count: countMap[data.id] || 0
      };
    });
    return pos.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async create(supplierId: number, items: { product_id: number; product_name: string; quantity: number; cost_price: number }[], notes?: string): Promise<PurchaseOrderDoc> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('At least one purchase order line item is required.');
    }

    const supplierRef = doc(firestoreDb, 'suppliers', String(supplierId));
    const uniqueProdIds = Array.from(new Set(items.map(it => Number(it.product_id))));

    return await runTransaction(firestoreDb, async (tx) => {
      const [supplierSnap, prodSnapshots] = await Promise.all([
        tx.get(supplierRef),
        Promise.all(
          uniqueProdIds.map(async pid => {
            const prodRef = doc(firestoreDb, 'products', String(pid));
            const prodSnap = await tx.get(prodRef);
            return { pid, prodSnap };
          })
        )
      ]);

      if (!supplierSnap.exists()) throw new Error('Supplier not found.');
      const supplier = withDocId<SupplierDoc>(supplierSnap);

      const prodMap = new Map<number, ProductDoc>();
      for (const { pid, prodSnap } of prodSnapshots) {
        if (!prodSnap.exists()) throw new Error(`Product #${pid} not found.`);
        const prod = withDocId<ProductDoc>(prodSnap);
        if (prod.is_deleted) throw new Error(`Product "${prod.name}" has been deleted.`);
        prodMap.set(pid, prod);
      }

      const poNumber = `PO-KL-${Date.now().toString().slice(-6)}-${crypto.randomInt(10, 99)}`;
      const poId = nextUniqueNumericId();
      const nowIso = new Date().toISOString();

      let totalAmount = 0;
      const itemDocs: PurchaseOrderItemDoc[] = [];
      for (const it of items) {
        const pid = Number(it.product_id);
        const qty = Math.round(Number(it.quantity) * 100) / 100;
        const cost = Math.round(Number(it.cost_price) * 100) / 100;
        const prod = prodMap.get(pid);
        if (!prod || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) {
          throw new Error('Each purchase order item must reference a valid product with positive quantity and valid cost.');
        }
        const lineTotal = Math.round(cost * qty * 100) / 100;
        totalAmount += lineTotal;
        const itemId = nextUniqueNumericId();
        itemDocs.push({
          id: itemId,
          purchase_order_id: poId,
          product_id: pid,
          product_name: prod.name || it.product_name,
          quantity: qty,
          cost_price: cost,
          total: lineTotal
        });
      }

      const po: PurchaseOrderDoc = {
        id: poId,
        po_number: poNumber,
        supplier_id: supplierId,
        supplier_name: supplier.name,
        status: 'pending',
        total_amount: Math.round(totalAmount * 100) / 100,
        notes: notes || null,
        created_at: nowIso
      };

      tx.set(doc(firestoreDb, 'purchase_orders', String(poId)), po);
      for (const itemDoc of itemDocs) {
        tx.set(doc(firestoreDb, 'purchase_order_items', String(itemDoc.id)), itemDoc);
      }

      return po;
    });
  },

  async receive(id: number): Promise<PurchaseOrderDoc> {
    const poRef = doc(firestoreDb, 'purchase_orders', String(id));
    const itemsSnap = await getDocs(
      query(collection(firestoreDb, 'purchase_order_items'), where('purchase_order_id', '==', id))
    );
    const items = itemsSnap.docs.map(d => withDocId<PurchaseOrderItemDoc>(d));

    return await runTransaction(firestoreDb, async (tx) => {
      const poSnap = await tx.get(poRef);
      if (!poSnap.exists()) throw new Error('Purchase order not found.');
      const po = withDocId<PurchaseOrderDoc>(poSnap);
      if (po.status === 'received') throw new Error('Purchase order has already been received.');
      if (items.length === 0) throw new Error('Purchase order has no line items to receive.');

      // Read all referenced products BEFORE any writes
      const uniqueProdIds = Array.from(new Set(items.map(it => Number(it.product_id)).filter(pid => pid > 0)));
      const prodSnapshots = await Promise.all(
        uniqueProdIds.map(async pid => {
          const prodRef = doc(firestoreDb, 'products', String(pid));
          const prodSnap = await tx.get(prodRef);
          return { pid, prodRef, prodSnap };
        })
      );
      const prodStateMap = new Map<number, { prodRef: ReturnType<typeof doc>; stock: number }>();
      for (const { pid, prodRef, prodSnap } of prodSnapshots) {
        if (!prodSnap.exists()) {
          throw new Error(`Cannot receive stock: Product #${pid} no longer exists.`);
        }
        const pData = prodSnap.data() as ProductDoc;
        if (pData.is_deleted) {
          throw new Error(`Cannot receive stock: Product "${pData.name}" (#${pid}) has been deleted.`);
        }
        prodStateMap.set(pid, { prodRef, stock: Number(pData.stock || 0) });
      }

      const nowIso = new Date().toISOString();

      for (const it of items) {
        const entry = prodStateMap.get(Number(it.product_id));
        if (!entry) {
          throw new Error(`Cannot receive stock: Invalid product #${it.product_id} on purchase order.`);
        }
        const addQty = Math.round(Number(it.quantity || 0) * 100) / 100;
        if (!Number.isFinite(addQty) || addQty <= 0) {
          throw new Error(`Invalid item quantity on purchase order #${po.po_number}.`);
        }
        const newStock = Math.round((entry.stock + addQty) * 100) / 100;
        entry.stock = newStock;
        tx.update(entry.prodRef, { stock: newStock, updated_at: nowIso });

        const logId = nextUniqueNumericId();
        tx.set(doc(firestoreDb, 'inventory', String(logId)), {
          id: logId,
          product_id: it.product_id,
          change_type: 'purchase_receive',
          quantity_change: addQty,
          stock_after: newStock,
          reference_id: po.po_number,
          notes: `Received via PO ${po.po_number}`,
          created_at: nowIso
        });
      }

      const updated: PurchaseOrderDoc = {
        ...po,
        status: 'received',
        received_at: nowIso
      };
      tx.set(poRef, updated, { merge: true });
      return updated;
    });
  }
};

// ----------------------------------------------------
// COD RECONCILIATIONS REPOSITORY
// ----------------------------------------------------
export interface CodReconciliationDoc {
  id: number;
  reconciliation_number: string;
  rider_id: number;
  rider_name: string;
  total_amount: number;
  order_count: number;
  order_ids: string;
  reconciled_by: number;
  notes: string | null;
  created_at: string;
}

export const codReconciliationsRepo = {
  async getPendingPerRider(): Promise<any[]> {
    const riders = await usersRepo.listRiders();
    const orders = await ordersRepo.list();

    const pendingOrders = orders.filter(
      o => o.status === 'delivered' && o.cod_collected === true && (o.cod_reconciled === false || !o.cod_reconciled)
    );

    const riderSummaryMap: Record<number, { count: number; total: number }> = {};
    for (const o of pendingOrders) {
      if (o.rider_id) {
        if (!riderSummaryMap[o.rider_id]) riderSummaryMap[o.rider_id] = { count: 0, total: 0 };
        riderSummaryMap[o.rider_id].count++;
        riderSummaryMap[o.rider_id].total += Number(o.total_amount) || 0;
      }
    }

    return riders
      .map(r => ({
        rider_id: r.id,
        rider_name: r.name,
        rider_phone: r.phone,
        unreconciled_order_count: riderSummaryMap[r.id]?.count || 0,
        total_cash_pending: Math.round((riderSummaryMap[r.id]?.total || 0) * 100) / 100
      }))
      .filter(r => r.total_cash_pending > 0)
      .sort((a, b) => b.total_cash_pending - a.total_cash_pending);
  },

  async reconcileRider(riderId: number, adminId: number, notes?: string): Promise<CodReconciliationDoc> {
    const riderRef = doc(firestoreDb, 'users', String(riderId));
    const candidateOrdersSnap = await getDocs(
      query(collection(firestoreDb, 'orders'), where('rider_id', '==', riderId))
    );
    const candidateOrders = candidateOrdersSnap.docs
      .map(d => withDocId<OrderDoc>(d))
      .filter(o => o.status === 'delivered' && o.cod_collected === true && !o.cod_reconciled);

    if (candidateOrders.length === 0) {
      throw new Error('No pending COD cash to reconcile for this delivery rider.');
    }

    return await runTransaction(firestoreDb, async (tx) => {
      const [riderSnap, orderSnapshots] = await Promise.all([
        tx.get(riderRef),
        Promise.all(
          candidateOrders.map(async o => {
            const oRef = doc(firestoreDb, 'orders', String(o.id));
            const oSnap = await tx.get(oRef);
            return { oRef, oSnap };
          })
        )
      ]);

      if (!riderSnap.exists()) throw new Error('Delivery rider not found.');
      const rider = withDocId<UserDoc>(riderSnap);

      const pendingFresh: Array<{ oRef: ReturnType<typeof doc>; order: OrderDoc }> = [];
      for (const { oRef, oSnap } of orderSnapshots) {
        if (!oSnap.exists()) continue;
        const fresh = withDocId<OrderDoc>(oSnap);
        if (fresh.rider_id === riderId && fresh.status === 'delivered' && fresh.cod_collected === true && !fresh.cod_reconciled) {
          pendingFresh.push({ oRef, order: fresh });
        }
      }

      if (pendingFresh.length === 0) {
        throw new Error('No pending COD cash to reconcile for this delivery rider.');
      }

      const nowIso = new Date().toISOString();
      const recNumber = `REC-KL-${Date.now().toString().slice(-6)}-${crypto.randomInt(10, 99)}`;
      const recId = nextUniqueNumericId();
      const totalAmount = Math.round(
        pendingFresh.reduce((sum, item) => sum + Number(item.order.total_amount || 0), 0) * 100
      ) / 100;
      const orderIds = pendingFresh.map(item => item.order.id);

      for (const { oRef } of pendingFresh) {
        tx.update(oRef, {
          cod_reconciled: true,
          cod_reconciled_at: nowIso,
          updated_at: nowIso
        });
      }

      const rec: CodReconciliationDoc = {
        id: recId,
        reconciliation_number: recNumber,
        rider_id: riderId,
        rider_name: rider.name,
        total_amount: totalAmount,
        order_count: orderIds.length,
        order_ids: JSON.stringify(orderIds),
        reconciled_by: adminId,
        notes: notes || null,
        created_at: nowIso
      };
      tx.set(doc(firestoreDb, 'cod_reconciliations', String(recId)), rec);

      const notifId = nextUniqueNumericId();
      tx.set(doc(firestoreDb, 'notifications', String(notifId)), {
        id: notifId,
        user_id: riderId,
        title: 'COD Cash Handed Over & Reconciled ✅',
        message: `Admin reconciled ₹${totalAmount} collected across ${orderIds.length} orders (Ref: #${recNumber}).`,
        type: 'reconciliation',
        is_read: false,
        created_at: nowIso
      });

      return rec;
    });
  }
};

// ----------------------------------------------------
// AUDIT LOGS & PASSWORD RESET
// ----------------------------------------------------
export const auditLogsRepo = {
  async create(data: {
    user_id: number | null;
    user_role: string | null;
    action: string;
    entity: string;
    entity_id: string | number | null;
    details: string;
    ip_address?: string;
  }): Promise<void> {
    const id = nextUniqueNumericId();
    await setDoc(doc(firestoreDb, 'audit_logs', String(id)), {
      id,
      ...data,
      entity_id: data.entity_id ? String(data.entity_id) : null,
      ip_address: data.ip_address || 'internal',
      created_at: new Date().toISOString()
    });
  },

  async list(limitCount: number = 50): Promise<any[]> {
    const q = query(collection(firestoreDb, 'audit_logs'), orderBy('created_at', 'desc'), limit(limitCount));
    const snap = await getDocs(q);
    return snap.docs.map(d => withDocId<any>(d));
  }
};

export const passwordResetsRepo = {
  async create(phone: string, name: string, role: string, notes?: string): Promise<any> {
    const id = nextUniqueNumericId();
    const req = {
      id,
      phone,
      name,
      role,
      status: 'pending',
      notes: notes || 'Requested via single login portal',
      created_at: new Date().toISOString()
    };
    await setDoc(doc(firestoreDb, 'password_reset_requests', String(id)), req);
    return req;
  },

  async listPending(): Promise<any[]> {
    const snap = await getDocs(query(collection(firestoreDb, 'password_reset_requests'), orderBy('created_at', 'desc'), limit(50)));
    return snap.docs.map(d => withDocId<any>(d));
  },

  async resolve(phone: string, requestId?: number): Promise<void> {
    if (requestId) {
      const ref = doc(firestoreDb, 'password_reset_requests', String(requestId));
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data()?.phone === phone) {
        await updateDoc(ref, {
          status: 'resolved',
          resolved_at: new Date().toISOString()
        });
        return;
      }
    }
    const q = query(collection(firestoreDb, 'password_reset_requests'), where('phone', '==', phone));
    const snap = await getDocs(q);
    const matches = snap.docs.filter(d => {
      const data = d.data();
      if (requestId) return data.id === requestId;
      return data.status === 'pending';
    });
    for (const d of matches) {
      await updateDoc(d.ref, {
        status: 'resolved',
        resolved_at: new Date().toISOString()
      });
    }
  }
};

export interface SavedAddressDoc {
  id: number;
  user_id: number;
  label: string;
  recipient_name?: string;
  phone?: string;
  address: string;
  landmark?: string;
  pincode?: string;
  lat?: number | null;
  lng?: number | null;
  is_default: boolean;
  created_at: string;
}

export const addressesRepo = {
  async listByUser(userId: number): Promise<SavedAddressDoc[]> {
    const q = query(collection(firestoreDb, 'addresses'), where('user_id', '==', userId));
    const snap = await getDocs(q);
    return snap.docs
      .map(d => d.data() as SavedAddressDoc)
      .sort((a, b) => Number(Boolean(b.is_default)) - Number(Boolean(a.is_default)) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async create(userId: number, data: Omit<SavedAddressDoc, 'id' | 'user_id' | 'created_at'>): Promise<SavedAddressDoc> {
    const id = await getNextId('addresses');
    const addrDoc: SavedAddressDoc = {
      ...data,
      id,
      user_id: userId,
      created_at: new Date().toISOString()
    };
    await setDoc(doc(firestoreDb, 'addresses', String(id)), addrDoc);
    return addrDoc;
  },

  async remove(userId: number, id: number): Promise<'deleted' | 'not_found' | 'forbidden'> {
    const ref = doc(firestoreDb, 'addresses', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) return 'not_found';
    const existing = snap.data() as SavedAddressDoc;
    if (existing.user_id !== userId) return 'forbidden';
    await deleteDoc(ref);
    return 'deleted';
  }
};

// ----------------------------------------------------
// INITIAL FIRESTORE DATABASE SEEDER (Pure Firestore, Zero Mocks)
// ----------------------------------------------------
export async function seedFirestoreIfEmpty(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const allowDemoSeed =
    !isProduction &&
    (process.env.IS_TEST_SUITE === 'true' ||
      process.env.ALLOW_INSECURE_SEED_DEFAULTS === 'true');

  console.log('🌱 Checking Firestore collections for S Kirana grocery store...');

  // 1. Always ensure default product categories, delivery slots, delivery config & platform config exist
  const existingCats = await categoriesRepo.list(true);
  if (existingCats.length === 0) {
    const categoriesData = [
      { id: 1, name: 'Grocery', slug: 'grocery', desc: 'Flours, Grains, Pulses, Cooking Oils & Masalas', order: 1, img: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=400&q=80' },
      { id: 2, name: 'Fruits', slug: 'fruits', desc: 'Farm fresh regional & seasonal fruits', order: 2, img: 'https://images.unsplash.com/photo-1619566636858-adf3ef46400b?auto=format&fit=crop&w=400&q=80' },
      { id: 3, name: 'Vegetables', slug: 'vegetables', desc: 'Daily harvest fresh vegetables', order: 3, img: 'https://images.unsplash.com/photo-1597362925123-77861d3fbac7?auto=format&fit=crop&w=400&q=80' },
      { id: 4, name: 'Dairy', slug: 'dairy', desc: 'Fresh Milk, Curd, Paneer, Butter & Ghee', order: 4, img: 'https://images.unsplash.com/photo-1628088062854-d1870b4553da?auto=format&fit=crop&w=400&q=80' },
      { id: 5, name: 'Snacks', slug: 'snacks', desc: 'Namkeen, Biscuits & Daily Snacks', order: 5, img: 'https://images.unsplash.com/photo-1621996346565-e3d5d628169e?auto=format&fit=crop&w=400&q=80' },
      { id: 6, name: 'Beverages', slug: 'beverages', desc: 'Tea, Coffee, Juices & Refreshing Drinks', order: 6, img: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=400&q=80' },
      { id: 7, name: 'Household', slug: 'household', desc: 'Detergents, Cleaners & Daily Home Essentials', order: 7, img: 'https://images.unsplash.com/photo-1583947215259-38e31be8751f?auto=format&fit=crop&w=400&q=80' },
      { id: 8, name: 'Bakery', slug: 'bakery', desc: 'Fresh Bread, Pav, Buns, Rusk & Cakes', order: 8, img: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=400&q=80' },
      { id: 9, name: 'Personal Care', slug: 'personal-care', desc: 'Soaps, Shampoos, Oral & Skin Care', order: 9, img: 'https://images.unsplash.com/photo-1556228720-195a672e8a03?auto=format&fit=crop&w=400&q=80' }
    ];

    for (const c of categoriesData) {
      await categoriesRepo.create(
        {
          name: c.name,
          slug: c.slug,
          description: c.desc,
          image_url: c.img,
          display_order: c.order,
          is_active: true
        },
        c.id
      );
    }
  }

  await settingsRepo.getPlatformSettings();
  await settingsRepo.getDeliverySettings();

  const existingSlots = await deliverySlotsRepo.list();
  if (existingSlots.length === 0) {
    const defaultSlots = [
      { id: 1, name: 'Morning Express', time_window: '07:00 AM - 09:00 AM', max_orders_per_slot: 25, is_active: true, display_order: 1 },
      { id: 2, name: 'Mid-Morning', time_window: '09:00 AM - 12:00 PM', max_orders_per_slot: 30, is_active: true, display_order: 2 },
      { id: 3, name: 'Afternoon', time_window: '12:00 PM - 03:00 PM', max_orders_per_slot: 25, is_active: true, display_order: 3 },
      { id: 4, name: 'Evening', time_window: '03:00 PM - 06:00 PM', max_orders_per_slot: 30, is_active: true, display_order: 4 },
      { id: 5, name: 'Night Express', time_window: '06:00 PM - 09:00 PM', max_orders_per_slot: 30, is_active: true, display_order: 5 }
    ];
    for (const slot of defaultSlots) {
      await deliverySlotsRepo.create(slot, slot.id);
    }
  }

  // 2. Secure initial admin provisioning (only if no admin exists for primary phone and INITIAL_ADMIN_PASSWORD is set; never resets existing admins)
  const rawAdminPhone = String(process.env.INITIAL_ADMIN_PHONE || '9699925206').replace(/\D/g, '').slice(-10);
  const initialAdminPhone = rawAdminPhone.length === 10 ? rawAdminPhone : '9699925206';
  const existingPrimaryAdmin = await usersRepo.findByPhoneAndRole(initialAdminPhone, 'admin');
  if (!existingPrimaryAdmin) {
    const initialAdminPassword = (process.env.INITIAL_ADMIN_PASSWORD || '').trim();
    const looksWeakOrDefault =
      initialAdminPassword.length < 12 ||
      !/[A-Z]/.test(initialAdminPassword) ||
      !/[a-z]/.test(initialAdminPassword) ||
      !/\d/.test(initialAdminPassword) ||
      /(test@|adminpassword|customerpassword|changeme|password|123456)/i.test(initialAdminPassword);
    if (!looksWeakOrDefault) {
      const primaryAdminHash = await bcrypt.hash(initialAdminPassword, 12);
      await usersRepo.create({
        phone: initialAdminPhone,
        name: 'S Kirana Admin',
        email: 'admin@skirana.in',
        role: 'admin',
        password_hash: primaryAdminHash,
        address: 'S Kirana Store HQ',
        landmark: 'Main Market',
        city: '',
        pincode: '',
        is_active: true,
        created_at: new Date().toISOString()
      });
    } else if (isProduction) {
      console.warn('⚠️ Primary admin account missing and INITIAL_ADMIN_PASSWORD (min 12 strong chars) not configured.');
    }
  }

  // 3. Non-production automated test / local dev seeding (strictly blocked when NODE_ENV === 'production', zero hardcoded passwords)
  if (allowDemoSeed) {
    const testAdminPassword = (process.env.TEST_ADMIN_PASSWORD || '').trim();
    if (testAdminPassword.length >= 8) {
      const adminCheck = await usersRepo.findByPhoneAndRole('9876543210', 'admin');
      if (!adminCheck) {
        const adminHash = await bcrypt.hash(testAdminPassword, 10);
        await usersRepo.create({
          phone: '9876543210',
          name: 'S Kirana Test Admin',
          email: 'admin@skirana.in',
          role: 'admin',
          password_hash: adminHash,
          address: 'S Kirana Dark Store',
          landmark: 'India',
          city: '',
          pincode: '',
          is_active: true,
          created_at: new Date().toISOString()
        });
      }
    }

    const testCustomerPassword = (process.env.TEST_CUSTOMER_PASSWORD || '').trim();
    if (testCustomerPassword.length >= 8) {
      const customerCheck = await usersRepo.findByPhoneAndRole('9123456780', 'customer');
      if (!customerCheck) {
        const customerHash = await bcrypt.hash(testCustomerPassword, 10);
        await usersRepo.create({
          phone: '9123456780',
          name: 'Test Customer',
          email: 'customer.test@skirana.in',
          role: 'customer',
          password_hash: customerHash,
          address: 'Test Delivery Address',
          landmark: 'India',
          city: '',
          pincode: '',
          is_active: true,
          created_at: new Date().toISOString()
        });
      }
    }

    const testRiderPassword = (process.env.TEST_RIDER_PASSWORD || '').trim();
    if (testRiderPassword.length >= 8) {
      const riderCheck = await usersRepo.findByPhoneAndRole('9111222333', 'rider');
      if (!riderCheck) {
        const riderHash = await bcrypt.hash(testRiderPassword, 10);
        await usersRepo.create({
          phone: '9111222333',
          name: 'Test Delivery Boy',
          email: null,
          role: 'rider',
          password_hash: riderHash,
          address: 'S Kirana Hub',
          landmark: 'Main Market',
          city: '',
          pincode: '',
          is_active: true,
          created_at: new Date().toISOString()
        });
      }
    }
  }

  // Ensure sequence counters have safe floors
  await ensureCounterMin('users', 10);
  await ensureCounterMin('categories', 10);
  await ensureCounterMin('products', 35);
  await ensureCounterMin('delivery_slots', 10);
  await ensureCounterMin('suppliers', 5);

  console.log('✅ Pure Firestore S Kirana collections verified and ready!');
}

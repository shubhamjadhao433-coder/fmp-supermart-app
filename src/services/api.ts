import {
  User,
  Category,
  Product,
  Order,
  ProductReview,
  AdminStats,
  NotificationItem,
  DeliverySettings,
  DeliveryQuote,
  DeliverySlot,
  CartQuoteResponse,
  OsmLocationSuggestion,
  ReverseGeocodeResponse,
  Complaint,
  ComplaintStatus,
  SavedAddress,
  PlatformSettings,
  AuditLogEntry,
  InventoryLogEntry,
  Supplier,
  PurchaseOrder,
  RiderUser,
  RiderSummary,
  CodPendingRider,
  CodReconciliation,
  StructuredAddressDetails
} from '../types.ts';

const LEGACY_TOKEN_KEY = 'fmp_supermart_token';
const LEGACY_USER_KEY = 'fmp_supermart_user';
const USER_KEY = 's_kirana_user';

// Auth token is held strictly in JS memory (never written to localStorage/sessionStorage);
// persistent reloads authenticate automatically via the server-set HttpOnly cookie.
let inMemoryToken: string | null = null;
let inMemoryUser: User | null = null;

function purgeLegacyStoredTokens(): void {
  try {
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem('s_kirana_token');
    sessionStorage.removeItem('s_kirana_token');
  } catch {
    // Storage access blocked or restricted
  }
}

purgeLegacyStoredTokens();

function normalizeCachedUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const id = Number(candidate.id);
  const role = candidate.role;
  if (!Number.isFinite(id) || id <= 0) return null;
  if (role !== 'customer' && role !== 'admin' && role !== 'rider') return null;

  const cleanName =
    typeof candidate.name === 'string' && candidate.name.trim()
      ? candidate.name.trim()
      : role === 'admin'
      ? 'Store Admin'
      : role === 'rider'
      ? 'Delivery Partner'
      : 'Customer';

  return {
    id,
    phone: typeof candidate.phone === 'string' ? candidate.phone : '',
    name: cleanName,
    role,
    is_active: candidate.is_active !== false
  };
}

function sanitizeCachedUser(user: User): User {
  return normalizeCachedUser(user) || {
    id: Number(user.id) || 0,
    phone: typeof user.phone === 'string' ? user.phone : '',
    name: typeof user.name === 'string' && user.name.trim() ? user.name.trim() : 'Customer',
    role: user.role === 'admin' || user.role === 'rider' ? user.role : 'customer',
    is_active: user.is_active !== false
  };
}

export const authStorage = {
  getToken: (): string | null => {
    return inMemoryToken;
  },

  setToken: (token: string): void => {
    inMemoryToken = token;
    purgeLegacyStoredTokens();
  },

  clearToken: (): void => {
    inMemoryToken = null;
    purgeLegacyStoredTokens();
  },

  getUser: (): User | null => {
    if (inMemoryUser) return inMemoryUser;
    try {
      const raw =
        localStorage.getItem(USER_KEY) ||
        sessionStorage.getItem(USER_KEY) ||
        localStorage.getItem(LEGACY_USER_KEY) ||
        sessionStorage.getItem(LEGACY_USER_KEY);
      if (raw) {
        const parsed = normalizeCachedUser(JSON.parse(raw));
        if (parsed) {
          inMemoryUser = parsed;
          return parsed;
        }
        // Self-heal corrupted or incomplete cached user payload
        localStorage.removeItem(USER_KEY);
        sessionStorage.removeItem(USER_KEY);
        localStorage.removeItem(LEGACY_USER_KEY);
        sessionStorage.removeItem(LEGACY_USER_KEY);
      }
    } catch {
      // JSON parse error or storage restricted
      try {
        localStorage.removeItem(USER_KEY);
        sessionStorage.removeItem(USER_KEY);
        localStorage.removeItem(LEGACY_USER_KEY);
        sessionStorage.removeItem(LEGACY_USER_KEY);
      } catch {
        // ignore cleanup error
      }
    }
    return inMemoryUser;
  },

  setUser: (user: User): void => {
    const clean = sanitizeCachedUser(user);
    inMemoryUser = clean;
    try {
      const raw = JSON.stringify(clean);
      localStorage.setItem(USER_KEY, raw);
      sessionStorage.setItem(USER_KEY, raw);
      localStorage.removeItem(LEGACY_USER_KEY);
      sessionStorage.removeItem(LEGACY_USER_KEY);
    } catch {
      // Ignore storage write issues
    }
  },

  clearUser: (): void => {
    inMemoryUser = null;
    try {
      localStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(USER_KEY);
      localStorage.removeItem(LEGACY_USER_KEY);
      sessionStorage.removeItem(LEGACY_USER_KEY);
    } catch {
      // Ignore storage cleanup issues
    }
  },

  clearAll: (): void => {
    authStorage.clearToken();
    authStorage.clearUser();
  },

  hasActiveSession: (): boolean => {
    return Boolean(authStorage.getToken() || authStorage.getUser());
  }
};

async function fetchWithAuth(url: string, options: RequestInit & { timeoutMs?: number } = {}) {
  const token = authStorage.getToken();
  const headers = new Headers(options.headers || {});
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 20000;

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (controller && !options.signal) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }

  let response: Response;
  try {
    const { timeoutMs: _ignoredTimeout, ...fetchOptions } = options;
    response = await fetch(url, {
      ...fetchOptions,
      signal: options.signal || controller?.signal,
      credentials: 'include',
      headers
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Server request timed out. Please check your connection and try again.');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get('content-type') || '';
  const text = await response.text().catch(() => '');
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Error(
          contentType.includes('text/html')
            ? 'API returned an HTML page instead of JSON. Please check backend server routing.'
            : 'Server returned an invalid JSON response.'
        );
      }
    }
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      (url.startsWith('/api/auth/me') || url.startsWith('/api/admin') || url.startsWith('/api/rider'))
    ) {
      authStorage.clearAll();
    }
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  return data;
}

export const api = {
  // Auth
  register: async (payload: any): Promise<{ token: string; user: User; message: string }> => {
    const data = await fetchWithAuth('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (data?.token) authStorage.setToken(data.token);
    if (data?.user) authStorage.setUser(data.user);
    return data;
  },

  login: async (phone: string, password: string): Promise<{ token: string; user: User }> => {
    const data = await fetchWithAuth('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, password })
    });
    if (data?.token) authStorage.setToken(data.token);
    if (data?.user) authStorage.setUser(data.user);
    return data;
  },

  logout: async (): Promise<{ message: string }> => {
    try {
      const res = await fetchWithAuth('/api/auth/logout', { method: 'POST' });
      authStorage.clearAll();
      return res;
    } catch {
      authStorage.clearAll();
      return { message: 'Logged out successfully.' };
    }
  },

  requestPasswordReset: (
    phone: string,
    notes?: string
  ): Promise<{ message: string; support_phone: string; support_address: string }> =>
    fetchWithAuth('/api/auth/forgot-password-request', { method: 'POST', body: JSON.stringify({ phone, notes }) }),

  getMe: async (): Promise<{ user: User }> => {
    const data = await fetchWithAuth('/api/auth/me');
    if (data?.user) {
      authStorage.setUser(data.user);
    }
    return data;
  },

  updateProfile: async (payload: {
    name?: string;
    address?: string;
    landmark?: string;
    email?: string;
    city?: string;
    pincode?: string;
    address_details?: StructuredAddressDetails | null;
    lat?: number | null;
    lng?: number | null;
  }): Promise<{ message: string; user: User }> => {
    const data = await fetchWithAuth('/api/auth/profile', { method: 'PUT', body: JSON.stringify(payload) });
    if (data?.user) {
      authStorage.setUser(data.user);
    }
    return data;
  },

  // Public Catalog
  getCategories: async (): Promise<Category[]> => {
    const data = await fetchWithAuth('/api/categories');
    if (!Array.isArray(data)) {
      throw new Error('Invalid categories response from server.');
    }
    return data;
  },

  getProducts: async (params?: { category?: string; search?: string; in_stock?: boolean }): Promise<Product[]> => {
    const q = new URLSearchParams();
    if (params?.category) q.set('category', params.category);
    if (params?.search) q.set('search', params.search);
    if (params?.in_stock) q.set('in_stock', 'true');
    const qs = q.toString();
    const data = await fetchWithAuth(`/api/products${qs ? `?${qs}` : ''}`);
    if (!Array.isArray(data)) {
      throw new Error('Invalid products response from server.');
    }
    return data;
  },

  // Delivery Settings, Quotes & Slots
  getDeliverySettings: (): Promise<DeliverySettings> => fetchWithAuth('/api/settings/delivery'),

  getAdminDeliverySettings: (): Promise<DeliverySettings> => fetchWithAuth('/api/admin/settings/delivery'),

  updateAdminDeliverySettings: (
    payload: Partial<DeliverySettings>
  ): Promise<{ message: string; settings: DeliverySettings }> =>
    fetchWithAuth('/api/admin/settings/delivery', {
      method: 'PUT',
      body: JSON.stringify(payload)
    }),

  calculateDeliveryFee: (customer_lat: number, customer_lng: number): Promise<DeliveryQuote> =>
    fetchWithAuth('/api/delivery/calculate-fee', {
      method: 'POST',
      body: JSON.stringify({ customer_lat, customer_lng })
    }),

  getDeliverySlots: (): Promise<DeliverySlot[]> => fetchWithAuth('/api/delivery-slots'),

  getAdminDeliverySlots: (): Promise<DeliverySlot[]> => fetchWithAuth('/api/admin/delivery-slots'),

  createAdminDeliverySlot: (payload: {
    name: string;
    time_window: string;
    max_orders_per_slot?: number;
    display_order?: number;
  }): Promise<DeliverySlot> =>
    fetchWithAuth('/api/admin/delivery-slots', { method: 'POST', body: JSON.stringify(payload) }),

  updateAdminDeliverySlot: (id: number, payload: Partial<DeliverySlot>): Promise<DeliverySlot> =>
    fetchWithAuth(`/api/admin/delivery-slots/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  deleteAdminDeliverySlot: (id: number): Promise<{ message: string }> =>
    fetchWithAuth(`/api/admin/delivery-slots/${id}`, { method: 'DELETE' }),

  // Location Search & Reverse Geocoding
  searchLocations: (query: string, lat?: number, lng?: number): Promise<{ query: string; results: OsmLocationSuggestion[] }> => {
    const q = new URLSearchParams({ q: query });
    if (typeof lat === 'number' && Number.isFinite(lat)) q.set('lat', String(lat));
    if (typeof lng === 'number' && Number.isFinite(lng)) q.set('lng', String(lng));
    return fetchWithAuth(`/api/locations/search?${q.toString()}`);
  },

  reverseGeocodeLocation: (lat: number, lng: number): Promise<ReverseGeocodeResponse> => {
    const q = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    return fetchWithAuth(`/api/locations/reverse?${q.toString()}`);
  },

  calculateCartPricing: (items: { product_id: number; quantity: number }[]): Promise<CartQuoteResponse> =>
    fetchWithAuth('/api/pricing/calculate-cart', {
      method: 'POST',
      body: JSON.stringify({ items })
    }),

  // Favorites
  getFavorites: (): Promise<Product[]> => fetchWithAuth('/api/favorites'),

  toggleFavorite: (productId: number): Promise<{ is_favorite: boolean; message: string }> =>
    fetchWithAuth(`/api/favorites/${productId}`, { method: 'POST' }),

  // Reviews
  getProductReviews: (
    productId: number
  ): Promise<{ reviews: ProductReview[]; stats: { review_count: number; average_rating: number } }> =>
    fetchWithAuth(`/api/products/${productId}/reviews`),

  submitProductReview: (
    productId: number,
    rating: number,
    review_text: string
  ): Promise<{ message: string; review: ProductReview }> =>
    fetchWithAuth(`/api/products/${productId}/reviews`, {
      method: 'POST',
      body: JSON.stringify({ rating, review_text })
    }),

  // Saved Addresses
  getAddresses: (): Promise<SavedAddress[]> => fetchWithAuth('/api/addresses'),

  saveAddress: (payload: {
    label: string;
    recipient_name?: string;
    phone?: string;
    address: string;
    landmark?: string;
    pincode?: string;
    address_details?: StructuredAddressDetails | null;
    lat?: number | null;
    lng?: number | null;
    is_default?: boolean;
  }): Promise<SavedAddress> =>
    fetchWithAuth('/api/addresses', { method: 'POST', body: JSON.stringify(payload) }),

  deleteAddress: (id: number): Promise<{ message: string }> =>
    fetchWithAuth(`/api/addresses/${id}`, { method: 'DELETE' }),

  // Orders
  createOrder: (payload: {
    items: { product_id: number; quantity: number }[];
    payment_mode?: 'COD';
    idempotency_key?: string;
    customer_name?: string;
    customer_phone?: string;
    delivery_address?: string;
    landmark?: string;
    pincode?: string;
    address_details?: StructuredAddressDetails | null;
    delivery_type?: 'immediate' | 'scheduled';
    scheduled_date?: string;
    time_slot?: string;
    delivery_slot_id?: number | null;
    tip_amount?: number;
    customer_lat: number;
    customer_lng: number;
  }): Promise<{ message: string; order: Order }> =>
    fetchWithAuth('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),

  getOrders: (): Promise<Order[]> => fetchWithAuth('/api/orders'),

  getOrderDetails: (orderId: number): Promise<Order> => fetchWithAuth(`/api/orders/${orderId}`),

  cancelOrder: (orderId: number, reason?: string): Promise<{ message: string; order: Order }> =>
    fetchWithAuth(`/api/orders/${orderId}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),

  // Admin Order Workflow
  updateOrderStatus: (
    orderId: number,
    status: 'confirmed' | 'packed' | 'dispatched' | 'cancelled',
    rejection_reason?: string
  ): Promise<Order> =>
    fetchWithAuth(`/api/orders/${orderId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status, rejection_reason })
    }),

  assignOrderRider: (orderId: number, rider_id: number): Promise<Order> =>
    fetchWithAuth(`/api/orders/${orderId}/assign-rider`, {
      method: 'PUT',
      body: JSON.stringify({ rider_id })
    }),

  overrideOrderDeliveryFee: (orderId: number, delivery_fee: number): Promise<Order> =>
    fetchWithAuth(`/api/orders/${orderId}/delivery-fee`, {
      method: 'PUT',
      body: JSON.stringify({ delivery_fee })
    }),

  dispatchOrderOtp: (orderId: number, rider_id?: number): Promise<{ message: string; order: Order }> =>
    fetchWithAuth(`/api/orders/${orderId}/dispatch`, {
      method: 'POST',
      body: JSON.stringify(rider_id ? { rider_id } : {})
    }),

  // Notifications
  getNotifications: (): Promise<NotificationItem[]> => fetchWithAuth('/api/notifications'),

  markNotificationRead: (id: number): Promise<{ success: boolean }> =>
    fetchWithAuth(`/api/notifications/${id}/read`, { method: 'PUT' }),

  markAllNotificationsRead: (): Promise<{ success: boolean }> =>
    fetchWithAuth('/api/notifications/mark-all-read', { method: 'PUT' }),

  // Admin Product & Inventory Management
  getAdminProducts: (params?: { category?: string; search?: string; in_stock?: boolean }): Promise<Product[]> => {
    const q = new URLSearchParams();
    if (params?.category) q.set('category', params.category);
    if (params?.search) q.set('search', params.search);
    if (params?.in_stock) q.set('in_stock', 'true');
    const qs = q.toString();
    return fetchWithAuth(`/api/admin/products${qs ? `?${qs}` : ''}`);
  },

  createAdminProduct: (payload: Partial<Product>): Promise<Product> =>
    fetchWithAuth('/api/products', { method: 'POST', body: JSON.stringify(payload) }),

  updateAdminProduct: (id: number, payload: Partial<Product>): Promise<Product> =>
    fetchWithAuth(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  updateAdminProductStock: (id: number, stock: number, is_active?: boolean, reason?: string): Promise<Product> =>
    fetchWithAuth(`/api/products/${id}/stock`, {
      method: 'PUT',
      body: JSON.stringify({ stock, ...(typeof is_active === 'boolean' ? { is_active } : {}), ...(reason ? { reason } : {}) })
    }),

  adminUpdateProductStatus: (id: number, is_active: boolean, reason?: string): Promise<Product> =>
    fetchWithAuth(`/api/admin/products/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ is_active, reason })
    }),

  adminDeleteProduct: (id: number): Promise<{ message: string }> =>
    fetchWithAuth(`/api/admin/products/${id}`, { method: 'DELETE' }),

  getAdminInventoryLogs: (): Promise<InventoryLogEntry[]> => fetchWithAuth('/api/admin/inventory-logs'),

  // Admin Image Library
  getAdminImages: (): Promise<Array<{ id: string; store_id: number; hash: string; image_url: string; byte_length: number; created_at: string }>> =>
    fetchWithAuth('/api/admin/images'),

  uploadAdminImage: (image_url: string): Promise<{ id: string; image_url: string; hash: string; deduplicated: boolean }> =>
    fetchWithAuth('/api/admin/images', { method: 'POST', body: JSON.stringify({ image_url }) }),

  deleteAdminImage: (id: string): Promise<{ message: string }> =>
    fetchWithAuth(`/api/admin/images/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Admin Delivery Boy (Rider) Management
  getAdminRiders: (): Promise<RiderUser[]> => fetchWithAuth('/api/admin/riders'),

  createAdminRider: (payload: { name: string; phone: string; password: string; address?: string }): Promise<RiderUser> =>
    fetchWithAuth('/api/admin/riders', { method: 'POST', body: JSON.stringify(payload) }),

  updateAdminRider: (id: number, payload: { name?: string; phone?: string; is_active?: boolean; address?: string }): Promise<RiderUser> =>
    fetchWithAuth(`/api/admin/riders/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  resetRiderPassword: (id: number, new_password: string): Promise<{ message: string }> =>
    fetchWithAuth(`/api/admin/riders/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ new_password })
    }),

  // Admin Suppliers & Purchase Orders
  getSuppliers: (): Promise<Supplier[]> => fetchWithAuth('/api/suppliers'),

  createSupplier: (payload: {
    name: string;
    phone: string;
    contact_person?: string;
    email?: string;
    address?: string;
    city?: string;
    gst_number?: string;
  }): Promise<Supplier> => fetchWithAuth('/api/suppliers', { method: 'POST', body: JSON.stringify(payload) }),

  getPurchaseOrders: (): Promise<PurchaseOrder[]> => fetchWithAuth('/api/purchase-orders'),

  createPurchaseOrder: (payload: {
    supplier_id: number;
    items: { product_id: number; product_name: string; quantity: number; cost_price: number }[];
    notes?: string;
  }): Promise<PurchaseOrder> => fetchWithAuth('/api/purchase-orders', { method: 'POST', body: JSON.stringify(payload) }),

  receivePurchaseOrder: (id: number): Promise<{ message: string; purchase_order: PurchaseOrder }> =>
    fetchWithAuth(`/api/purchase-orders/${id}/receive`, { method: 'POST' }),

  // Admin COD Reconciliation
  getAdminCodPending: (): Promise<CodPendingRider[]> => fetchWithAuth('/api/admin/cod-pending'),

  reconcileAdminCod: (
    rider_id: number,
    notes?: string
  ): Promise<{ message: string; reconciliation: CodReconciliation }> =>
    fetchWithAuth('/api/admin/cod-reconcile', {
      method: 'POST',
      body: JSON.stringify({ rider_id, ...(notes ? { notes } : {}) })
    }),

  // Delivery Boy (Rider) Portal
  getRiderAssignedOrders: (): Promise<Order[]> => fetchWithAuth('/api/rider/assigned-orders'),

  riderVerifyOtpDeliver: (orderId: number, otp: string): Promise<{ message: string; order: Order }> =>
    fetchWithAuth(`/api/rider/orders/${orderId}/verify-otp-deliver`, {
      method: 'POST',
      body: JSON.stringify({ otp })
    }),

  riderReportFailed: (orderId: number, reason: string): Promise<{ message: string; order: Order }> =>
    fetchWithAuth(`/api/rider/orders/${orderId}/report-failed`, {
      method: 'POST',
      body: JSON.stringify({ reason })
    }),

  getRiderCodSummary: (): Promise<RiderSummary> => fetchWithAuth('/api/rider/cod-summary'),

  // Admin Analytics, Customers, Categories, Reviews, Complaints & Settings
  getAdminStats: (): Promise<AdminStats> => fetchWithAuth('/api/admin/stats'),

  getAdminReports: (): Promise<{ categorySales: any[]; inventoryLogs: any[] }> => fetchWithAuth('/api/admin/reports'),

  getAdminAuditLogs: (limit = 100): Promise<AuditLogEntry[]> =>
    fetchWithAuth(`/api/admin/audit-logs?limit=${encodeURIComponent(String(limit))}`),

  getPasswordResetRequests: (): Promise<any[]> => fetchWithAuth('/api/admin/password-reset-requests'),

  adminResetUserPassword: (phone: string, new_password: string, request_id?: number): Promise<{ message: string }> =>
    fetchWithAuth('/api/admin/reset-user-password', {
      method: 'POST',
      body: JSON.stringify({ phone, new_password, request_id })
    }),

  getAdminReviews: (): Promise<ProductReview[]> => fetchWithAuth('/api/admin/reviews'),

  moderateReview: (id: number, status: 'approved' | 'rejected'): Promise<ProductReview> =>
    fetchWithAuth(`/api/admin/reviews/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),

  deleteReview: (id: number): Promise<{ success: boolean }> =>
    fetchWithAuth(`/api/admin/reviews/${id}`, { method: 'DELETE' }),

  submitComplaint: (payload: {
    subject: string;
    description: string;
    order_id?: number | null;
    product_id?: number | null;
  }): Promise<Complaint> => fetchWithAuth('/api/complaints', { method: 'POST', body: JSON.stringify(payload) }),

  getMyComplaints: (): Promise<Complaint[]> => fetchWithAuth('/api/complaints/my'),

  getAdminCustomers: (): Promise<(User & { order_count: number; total_spent: number; masked_phone?: string; masked_address?: string | null })[]> =>
    fetchWithAuth('/api/admin/customers'),

  getAdminCustomerOrders: (customerId: number): Promise<{
    customer: User & { masked_phone?: string; masked_address?: string | null };
    orders: Order[];
    complaints: Complaint[];
  }> => fetchWithAuth(`/api/admin/customers/${customerId}/orders`),

  toggleCustomerStatus: (customerId: number, is_active: boolean): Promise<User & { masked_phone?: string; masked_address?: string | null }> =>
    fetchWithAuth(`/api/admin/customers/${customerId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ is_active })
    }),

  getAdminCategories: (): Promise<Category[]> => fetchWithAuth('/api/admin/categories'),

  createAdminCategory: (payload: { name: string; description?: string; image_url?: string; display_order?: number }): Promise<Category> =>
    fetchWithAuth('/api/admin/categories', { method: 'POST', body: JSON.stringify(payload) }),

  updateAdminCategory: (id: number, payload: Partial<Category>): Promise<Category> =>
    fetchWithAuth(`/api/admin/categories/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  deleteAdminCategory: (id: number): Promise<{ message: string }> =>
    fetchWithAuth(`/api/admin/categories/${id}`, { method: 'DELETE' }),

  getAdminComplaints: (): Promise<Complaint[]> => fetchWithAuth('/api/admin/complaints'),

  updateAdminComplaint: (id: number, status: ComplaintStatus, admin_notes?: string): Promise<Complaint> =>
    fetchWithAuth(`/api/admin/complaints/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status, admin_notes })
    }),

  getPlatformSettings: (): Promise<PlatformSettings> => fetchWithAuth('/api/settings/platform'),

  getAdminPlatformSettings: (): Promise<PlatformSettings> => fetchWithAuth('/api/admin/settings/platform'),

  updateAdminPlatformSettings: (payload: Partial<PlatformSettings>): Promise<{ message: string; settings: PlatformSettings }> =>
    fetchWithAuth('/api/admin/settings/platform', {
      method: 'PUT',
      body: JSON.stringify(payload)
    })
};

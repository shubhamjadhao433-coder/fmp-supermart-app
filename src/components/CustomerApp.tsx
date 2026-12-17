import React, { useState, useEffect } from 'react';
import {
  Search,
  Heart,
  Star,
  Plus,
  Minus,
  ShoppingCart,
  Clock,
  MapPin,
  CheckCircle2,
  Truck,
  ChevronRight,
  AlertCircle,
  Trash2,
  X,
  Package,
  ArrowRight,
  ShoppingBag,
  Bell,
  User as UserIcon,
  LogOut,
  ChevronDown,
  Home,
  Grid,
  Phone,
  Tag,
  MessageSquare,
  Crosshair,
  Loader2,
  RefreshCw,
  Banknote,
  ChevronLeft,
  FileText,
  BookmarkPlus,
  Key
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  Product,
  Category,
  CartItem,
  Order,
  User,
  ProductReview,
  NotificationItem,
  DeliveryQuote,
  DeliverySettings,
  DeliverySlot,
  CartQuoteItem,
  CartQuoteResponse,
  Complaint,
  SavedAddress,
  PlatformSettings,
  StructuredAddressDetails
} from '../types.ts';
import { api, authStorage } from '../services/api.ts';
import {
  resolveProductQuantityPricing,
  normalizeProductPriceSlabs,
  normalizeProductType,
  formatSlabRangeLabel
} from '../shared/quantityPricing.ts';
import { OsmMapPicker, OsmMapPickerChangeMeta } from './OsmMapPicker.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { matchesProductSearch } from '../shared/productSearch.ts';

interface CustomerAppProps {
  currentUser: User | null;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  cart: CartItem[];
  onAddToCart: (product: Product, qty?: number) => void;
  onUpdateCartQty: (productId: number, qty: number) => void;
  onRemoveFromCart: (productId: number) => void;
  onClearCart: () => void;
  isCartOpen: boolean;
  onCloseCart: () => void;
  onOpenCart?: () => void;
  isFavoritesOpen: boolean;
  onCloseFavorites: () => void;
  onOpenFavorites?: () => void;
  isOrdersOpen: boolean;
  onCloseOrders: () => void;
  onOpenOrders?: () => void;
  onOrderPlaced: (order: Order) => void;
  onUserUpdate?: (user: User) => void;
  onLogout?: () => void;
}

function makeOrderIdempotencyKey(): string {
  return `ord_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const CUSTOMER_LOCATION_STORAGE_KEY = 's_kirana_customer_location';
const LEGACY_CUSTOMER_LOCATION_STORAGE_KEY = 'fmp_customer_location';

interface AreaLocationMeta {
  house_number?: string;
  street?: string;
  locality?: string;
  landmark?: string;
  city?: string;
  village?: string;
  district?: string;
  state?: string;
  pincode?: string;
  country?: string;
  accuracyMeters?: number;
}

interface StoredCustomerLocation extends AreaLocationMeta {
  lat: number;
  lng: number;
  confirmed: boolean;
  areaLabel: string;
  status: 'default' | 'gps_detected' | 'manual' | 'permission_denied' | 'error';
}

function cleanAddrStr(value: unknown, maxLen = 120): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanPincodeStr(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\D/g, '').slice(0, 6);
}

function composeStructuredAddress(fields: {
  house_number?: string;
  street?: string;
  locality?: string;
  landmark?: string;
  village?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  country?: string;
}): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const pushPart = (raw?: string) => {
    const val = cleanAddrStr(raw, 160);
    if (!val) return;
    const key = val.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(val);
  };

  pushPart(fields.house_number);
  pushPart(fields.street);
  pushPart(fields.locality);
  pushPart(fields.village);
  pushPart(fields.city);
  pushPart(fields.district);
  const stateVal = cleanAddrStr(fields.state, 80);
  const pinVal = cleanPincodeStr(fields.pincode);
  if (stateVal && pinVal.length === 6) {
    pushPart(`${stateVal} ${pinVal}`);
  } else {
    pushPart(stateVal);
    if (pinVal.length === 6) pushPart(pinVal);
  }
  pushPart(fields.country);

  return parts.join(', ');
}

function readStoredCustomerLocation(): StoredCustomerLocation | null {
  try {
    const raw =
      localStorage.getItem(CUSTOMER_LOCATION_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_CUSTOMER_LOCATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const lat = Number(parsed.lat);
    const lng = Number(parsed.lng);
    const confirmed =
      Boolean(parsed.confirmed) &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0);
    return {
      lat: confirmed ? lat : 0,
      lng: confirmed ? lng : 0,
      confirmed,
      areaLabel: typeof parsed.areaLabel === 'string' && parsed.areaLabel.trim() ? parsed.areaLabel.trim() : 'Set Delivery Location',
      house_number: typeof parsed.house_number === 'string' ? parsed.house_number : undefined,
      street: typeof parsed.street === 'string' ? parsed.street : undefined,
      locality: typeof parsed.locality === 'string' ? parsed.locality : undefined,
      landmark: typeof parsed.landmark === 'string' ? parsed.landmark : undefined,
      city: typeof parsed.city === 'string' ? parsed.city : undefined,
      village: typeof parsed.village === 'string' ? parsed.village : undefined,
      district: typeof parsed.district === 'string' ? parsed.district : undefined,
      state: typeof parsed.state === 'string' ? parsed.state : undefined,
      pincode: typeof parsed.pincode === 'string' ? cleanPincodeStr(parsed.pincode) : undefined,
      country: typeof parsed.country === 'string' ? parsed.country : undefined,
      accuracyMeters: typeof parsed.accuracyMeters === 'number' && Number.isFinite(parsed.accuracyMeters) ? parsed.accuracyMeters : undefined,
      status:
        parsed.status === 'gps_detected' || parsed.status === 'manual'
          ? parsed.status
          : 'default'
    };
  } catch {
    return null;
  }
}

function formatDistanceShort(km: number | null | undefined): string | null {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return null;
  if (km < 1) {
    const meters = Math.round((km * 1000) / 10) * 10;
    if (meters < 50) return '< 50 m';
    return `${meters} m`;
  }
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

function isOrderRejected(order: Order): boolean {
  return (
    order.status === 'cancelled' &&
    (order.cancelled_by_role === 'admin' || Boolean(order.rejection_reason))
  );
}

function getCustomerOrderStatusMeta(order: Order): {
  label: string;
  hint: string;
  step: number;
  badgeClass: string;
} {
  if (order.status === 'placed') {
    return {
      label: 'Placed',
      hint: 'Order received by S Kirana dark store. Waiting for confirmation.',
      step: 1,
      badgeClass: 'bg-blue-100 text-blue-800'
    };
  }
  if (order.status === 'confirmed') {
    return {
      label: 'Confirmed',
      hint: 'S Kirana confirmed your order for packing.',
      step: 2,
      badgeClass: 'bg-indigo-100 text-indigo-800'
    };
  }
  if (order.status === 'packed') {
    return {
      label: 'Packed',
      hint: 'Your groceries are packed and awaiting Delivery Boy dispatch.',
      step: 3,
      badgeClass: 'bg-amber-100 text-amber-800'
    };
  }
  if (order.status === 'dispatched') {
    return {
      label: 'Out for Delivery',
      hint: order.rider_name
        ? `${order.rider_name} is on the way! Share your 4-digit Delivery OTP upon handover.`
        : 'Out for delivery! Share your 4-digit Delivery OTP upon handover.',
      step: 4,
      badgeClass: 'bg-amber-100 text-amber-900 animate-pulse'
    };
  }
  if (order.status === 'delivered') {
    return {
      label: 'Delivered',
      hint: 'Delivered & paid via Cash on Delivery.',
      step: 5,
      badgeClass: 'bg-emerald-100 text-emerald-800'
    };
  }
  if (isOrderRejected(order)) {
    return {
      label: 'Cancelled by Store',
      hint: order.rejection_reason || order.failure_reason || 'Order could not be fulfilled.',
      step: 0,
      badgeClass: 'bg-rose-100 text-rose-800'
    };
  }
  return {
    label: 'Cancelled',
    hint: order.failure_reason || 'Cancelled by customer.',
    step: 0,
    badgeClass: 'bg-red-100 text-red-800'
  };
}

export const CustomerApp: React.FC<CustomerAppProps> = ({
  currentUser,
  onOpenAuth,
  cart,
  onAddToCart,
  onUpdateCartQty,
  onRemoveFromCart,
  onClearCart,
  isCartOpen,
  onCloseCart,
  onOpenCart,
  isFavoritesOpen,
  onCloseFavorites,
  onOpenFavorites,
  isOrdersOpen,
  onCloseOrders,
  onOpenOrders,
  onOrderPlaced,
  onUserUpdate,
  onLogout,
}) => {
  // Store Catalog & Platform Config State
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings | null>(null);
  const [deliverySlots, setDeliverySlots] = useState<DeliverySlot[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'featured' | 'price_low' | 'price_high' | 'rating' | 'discount'>('featured');
  const [onlyInStock, setOnlyInStock] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Active Bottom Nav Tab
  const [activeNav, setActiveNav] = useState<'home' | 'categories' | 'favorites' | 'orders' | 'profile'>('home');

  // Favorites
  const [favorites, setFavorites] = useState<Product[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<number>>(new Set());

  // Customer Orders
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);

  // Profile Modal
  const [isProfileOpen, setIsProfileOpen] = useState<boolean>(false);

  // Product Detail & Reviews Modal
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [detailQty, setDetailQty] = useState<number>(1);
  const [detailQtyInput, setDetailQtyInput] = useState<string>('1');
  const [productReviews, setProductReviews] = useState<ProductReview[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(false);
  const [newRating, setNewRating] = useState<number>(5);
  const [newReviewText, setNewReviewText] = useState<string>('');
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const initialSavedLocation = React.useMemo(() => readStoredCustomerLocation(), []);
  const prevUserRef = React.useRef<User | null>(currentUser);

  // Checkout & Structured Address Form State
  const initialAddrDetails = currentUser?.address_details;
  const initialComposedFromSaved = initialSavedLocation
    ? composeStructuredAddress({
        house_number: initialSavedLocation.house_number,
        street: initialSavedLocation.street,
        locality: initialSavedLocation.locality,
        village: initialSavedLocation.village,
        city: initialSavedLocation.city,
        district: initialSavedLocation.district,
        state: initialSavedLocation.state,
        pincode: initialSavedLocation.pincode,
        country: initialSavedLocation.country
      })
    : '';
  const [deliveryType, setDeliveryType] = useState<'immediate' | 'scheduled'>('immediate');
  const [scheduledDate, setScheduledDate] = useState<string>('');
  const [scheduledSlot, setScheduledSlot] = useState<string>('');
  const [tipAmount, setTipAmount] = useState<number>(0);
  const [customerName, setCustomerName] = useState<string>(currentUser?.name || '');
  const [customerPhone, setCustomerPhone] = useState<string>(currentUser?.phone || '');
  const [addrHouseNumber, setAddrHouseNumber] = useState<string>(
    cleanAddrStr(initialAddrDetails?.house_number || initialSavedLocation?.house_number, 60)
  );
  const [addrStreet, setAddrStreet] = useState<string>(
    cleanAddrStr(initialAddrDetails?.street || initialSavedLocation?.street, 140)
  );
  const [addrLocality, setAddrLocality] = useState<string>(
    cleanAddrStr(initialAddrDetails?.locality || initialSavedLocation?.locality, 120)
  );
  const [addrCity, setAddrCity] = useState<string>(
    cleanAddrStr(
      initialAddrDetails?.village ||
        initialAddrDetails?.city ||
        currentUser?.city ||
        initialSavedLocation?.village ||
        initialSavedLocation?.city,
      100
    )
  );
  const [addrDistrict, setAddrDistrict] = useState<string>(
    cleanAddrStr(initialAddrDetails?.district || initialSavedLocation?.district, 100)
  );
  const [addrState, setAddrState] = useState<string>(
    cleanAddrStr(initialAddrDetails?.state || initialSavedLocation?.state, 80)
  );
  const [addrPincode, setAddrPincode] = useState<string>(
    cleanPincodeStr(initialAddrDetails?.pincode || currentUser?.pincode || initialSavedLocation?.pincode)
  );
  const [addrCountry, setAddrCountry] = useState<string>(
    cleanAddrStr(initialAddrDetails?.country || initialSavedLocation?.country, 80)
  );
  const [deliveryAddress, setDeliveryAddress] = useState<string>(
    currentUser?.address || initialComposedFromSaved || ''
  );
  const [landmark, setLandmark] = useState<string>(
    cleanAddrStr(initialAddrDetails?.landmark || currentUser?.landmark || initialSavedLocation?.landmark, 120)
  );
  const [checkoutSubmitting, setCheckoutSubmitting] = useState<boolean>(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Profile Edit State
  const [isEditingAddress, setIsEditingAddress] = useState<boolean>(false);
  const [profileSaving, setProfileSaving] = useState<boolean>(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);

  // Live backend OSRM dark-store delivery quote
  const [customerLat, setCustomerLat] = useState<number>(initialSavedLocation?.lat ?? 0);
  const [customerLng, setCustomerLng] = useState<number>(initialSavedLocation?.lng ?? 0);
  const [hasUserMovedPin, setHasUserMovedPin] = useState<boolean>(initialSavedLocation?.confirmed ?? false);
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState<boolean>(true);

  const [isLocationModalOpen, setIsLocationModalOpen] = useState<boolean>(false);
  const [areaLabel, setAreaLabel] = useState<string>(initialSavedLocation?.areaLabel || 'Set Delivery Location');
  const [selectedAreaMeta, setSelectedAreaMeta] = useState<AreaLocationMeta>({
    house_number: initialAddrDetails?.house_number || initialSavedLocation?.house_number,
    street: initialAddrDetails?.street || initialSavedLocation?.street,
    locality: initialAddrDetails?.locality || initialSavedLocation?.locality,
    landmark: initialAddrDetails?.landmark || initialSavedLocation?.landmark,
    city: initialAddrDetails?.city || initialSavedLocation?.city,
    village: initialAddrDetails?.village || initialSavedLocation?.village,
    district: initialAddrDetails?.district || initialSavedLocation?.district,
    state: initialAddrDetails?.state || initialSavedLocation?.state,
    pincode: cleanPincodeStr(initialAddrDetails?.pincode || currentUser?.pincode || initialSavedLocation?.pincode) || undefined,
    country: initialAddrDetails?.country || initialSavedLocation?.country,
    accuracyMeters: initialSavedLocation?.accuracyMeters
  });
  const [locatingCustomer, setLocatingCustomer] = useState<boolean>(false);
  const [reverseLookupPending, setReverseLookupPending] = useState<boolean>(false);
  const [reverseGeocodeFailed, setReverseGeocodeFailed] = useState<boolean>(false);
  const [locationStatus, setLocationStatus] = useState<'default' | 'gps_detected' | 'manual' | 'permission_denied' | 'error'>(
    initialSavedLocation?.status || 'default'
  );
  const [locationNotice, setLocationNotice] = useState<{
    type: 'success' | 'error';
    title: string;
    message: string;
    steps?: string[];
  } | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [cancelConfirmOrderId, setCancelConfirmOrderId] = useState<number | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState<string>('Cancelled by customer');

  // Saved Addresses & Order History/Detail State
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<number | 'new' | null>(null);
  const [newAddressLabel, setNewAddressLabel] = useState<string>('Home');
  const [savingNewAddress, setSavingNewAddress] = useState<boolean>(false);
  const [addressSaveNotice, setAddressSaveNotice] = useState<string | null>(null);
  const [checkoutIdempotencyKey, setCheckoutIdempotencyKey] = useState<string>(() => makeOrderIdempotencyKey());
  const [orderFilter, setOrderFilter] = useState<'all' | 'active' | 'completed' | 'cancelled' | 'rejected'>('all');
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);
  const [detailOrderLoading, setDetailOrderLoading] = useState<boolean>(false);

  // Customer Problem Reporting (Complaints)
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [showComplaintForm, setShowComplaintForm] = useState<boolean>(false);
  const [complaintSubject, setComplaintSubject] = useState<string>('');
  const [complaintDescription, setComplaintDescription] = useState<string>('');
  const [complaintSubmitting, setComplaintSubmitting] = useState<boolean>(false);
  const [complaintMsg, setComplaintMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const fallbackSlots = [
    '07:00 AM - 09:00 AM (Early Morning Fresh)',
    '09:00 AM - 12:00 PM (Morning Slot)',
    '12:00 PM - 03:00 PM (Afternoon Slot)',
    '03:00 PM - 06:00 PM (Evening Slot)',
    '06:00 PM - 09:00 PM (Night Slot)'
  ];

  const activeConfiguredSlots = deliverySlots.filter(s => s.is_active !== false);

  const availableSlotOptions =
    activeConfiguredSlots.length > 0
      ? activeConfiguredSlots.map(s => `${s.time_window} (${s.name})`)
      : fallbackSlots;

  const next7Days = React.useMemo(
    () =>
      Array.from({ length: 7 }).map((_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i);
        if (i === 0) return 'Today, ' + d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
        if (i === 1) return 'Tomorrow, ' + d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
        return d.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });
      }),
    []
  );

  useEffect(() => {
    if (!scheduledDate && next7Days.length > 0) {
      setScheduledDate(next7Days[0]);
    }
  }, [next7Days, scheduledDate]);

  useEffect(() => {
    if ((!scheduledSlot || !availableSlotOptions.includes(scheduledSlot)) && availableSlotOptions.length > 0) {
      setScheduledSlot(availableSlotOptions[0]);
    }
  }, [deliverySlots]);

  // Backend Authoritative Quantity-Based Pricing State
  const [cartQuote, setCartQuote] = useState<CartQuoteResponse | null>(null);
  const [cartQuoteLoading, setCartQuoteLoading] = useState<boolean>(false);

  const showCartNotice = (msg: string) => {
    setCartNotice(msg);
    setTimeout(() => setCartNotice(null), 3500);
  };

  const safeCart = Array.isArray(cart)
    ? cart.filter((item): item is CartItem => Boolean(item && item.product && item.product.id))
    : [];

  // Resolve local preview fallback while backend quote loads
  const localResolvedItems = safeCart.map(item =>
    resolveProductQuantityPricing(item.product, item.quantity)
  );
  const cartQuoteMap: Record<number, CartQuoteItem> = {};
  if (cartQuote && Array.isArray(cartQuote.items)) {
    cartQuote.items.forEach(qi => {
      cartQuoteMap[qi.product_id] = qi;
    });
  } else {
    localResolvedItems.forEach(li => {
      cartQuoteMap[li.product_id] = li;
    });
  }

  const cartSubtotal = cartQuote
    ? cartQuote.subtotal
    : Math.round(localResolvedItems.reduce((sum, i) => sum + i.line_total, 0) * 100) / 100;
  const regularCartSubtotal = cartQuote
    ? cartQuote.regular_subtotal
    : Math.round(localResolvedItems.reduce((sum, i) => sum + i.regular_total, 0) * 100) / 100;
  const cartTotalSavings = cartQuote
    ? cartQuote.total_savings
    : Math.round(localResolvedItems.reduce((sum, i) => sum + i.savings, 0) * 100) / 100;
  const cartValidationErrors = cartQuote
    ? cartQuote.errors
    : localResolvedItems.filter(i => !i.valid && i.error).map(i => i.error as string);
  const hasCartPricingError = cartQuote ? !cartQuote.all_valid : cartValidationErrors.length > 0;

  const priceChangedItems = cartQuote
    ? cart
        .map(item => {
          const snapshot = resolveProductQuantityPricing(item.product, item.quantity);
          const live = cartQuoteMap[item.product.id];
          if (!live || !live.valid) return null;
          if (Math.abs(live.applied_unit_price - snapshot.applied_unit_price) > 0.009) {
            return {
              product_id: item.product.id,
              name: item.product.name,
              old_unit_price: snapshot.applied_unit_price,
              new_unit_price: live.applied_unit_price
            };
          }
          return null;
        })
        .filter((x): x is { product_id: number; name: string; old_unit_price: number; new_unit_price: number } => Boolean(x))
    : [];

  const minOrderAmount = Number(
    deliveryQuote?.min_order_amount ?? deliverySettings?.min_order_amount ?? 0
  );
  const belowMinOrder = minOrderAmount > 0 && cartSubtotal < minOrderAmount;

  const deliveryCharge =
    cartSubtotal === 0
      ? 0
      : deliveryQuote && deliveryQuote.deliverable
      ? Number(deliveryQuote.delivery_fee || 0)
      : Number(deliverySettings?.default_delivery_fee ?? 0);

  const handlingFee =
    cartSubtotal === 0
      ? 0
      : Number(deliveryQuote?.handling_fee ?? deliverySettings?.handling_fee ?? 0);

  const totalAmount = Math.round((cartSubtotal + deliveryCharge + handlingFee + (cartSubtotal > 0 ? tipAmount : 0)) * 100) / 100;
  const cartItemCount = cart.length;

  // Persist customer selected area location in localStorage (lat/lng stored separately from text fields)
  useEffect(() => {
    try {
      if (hasUserMovedPin && customerLat !== 0 && customerLng !== 0) {
        localStorage.setItem(
          CUSTOMER_LOCATION_STORAGE_KEY,
          JSON.stringify({
            lat: customerLat,
            lng: customerLng,
            confirmed: true,
            areaLabel,
            house_number: selectedAreaMeta.house_number,
            street: selectedAreaMeta.street,
            locality: selectedAreaMeta.locality,
            landmark: selectedAreaMeta.landmark,
            city: selectedAreaMeta.city,
            village: selectedAreaMeta.village,
            district: selectedAreaMeta.district,
            state: selectedAreaMeta.state,
            pincode: selectedAreaMeta.pincode,
            country: selectedAreaMeta.country,
            accuracyMeters: selectedAreaMeta.accuracyMeters,
            status: locationStatus
          })
        );
        localStorage.removeItem(LEGACY_CUSTOMER_LOCATION_STORAGE_KEY);
      } else {
        localStorage.removeItem(CUSTOMER_LOCATION_STORAGE_KEY);
        localStorage.removeItem(LEGACY_CUSTOMER_LOCATION_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, [customerLat, customerLng, hasUserMovedPin, areaLabel, selectedAreaMeta, locationStatus]);

  // Dynamic Document Title, Meta Description & Canonical URL
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const baseUrl = window.location.origin || 'https://skirana.in';
    const nextTitle =
      selectedCategory !== 'all'
        ? `${selectedCategory} | S Kirana Grocery Delivery`
        : 'S Kirana — Fast Dark-Store Grocery & Daily Essentials Delivery';
    const nextDescription =
      selectedCategory !== 'all'
        ? `Order fresh ${selectedCategory} groceries online from S Kirana with quick dark-store Cash on Delivery.`
        : 'S Kirana delivers fresh groceries, staples, dairy, snacks, and daily essentials directly from our dark store with transparent Cash on Delivery.';
    const nextCanonical =
      selectedCategory !== 'all'
        ? `${baseUrl}/?category=${encodeURIComponent(selectedCategory)}`
        : `${baseUrl}/`;

    document.title = nextTitle;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', nextDescription);
    let canonEl = document.querySelector('link[rel="canonical"]');
    if (!canonEl) {
      canonEl = document.createElement('link');
      canonEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonEl);
    }
    canonEl.setAttribute('href', nextCanonical);
  }, [selectedCategory]);

  // Load Catalog & Dark-Store Settings
  const loadCatalogData = async () => {
    setLoading(true);
    setCatalogError(null);
    try {
      const [catsRes, prodsRes, delivRes, slotsRes, platRes] = await Promise.allSettled([
        api.getCategories(),
        api.getProducts(),
        api.getDeliverySettings(),
        api.getDeliverySlots(),
        api.getPlatformSettings()
      ]);

      let nextCats = catsRes.status === 'fulfilled' ? catsRes.value : null;
      let nextProds = prodsRes.status === 'fulfilled' ? prodsRes.value : null;
      let catsErr = catsRes.status === 'rejected' ? catsRes.reason : null;
      let prodsErr = prodsRes.status === 'rejected' ? prodsRes.reason : null;

      if (delivRes.status === 'fulfilled' && delivRes.value) setDeliverySettings(delivRes.value);
      if (slotsRes.status === 'fulfilled' && Array.isArray(slotsRes.value)) setDeliverySlots(slotsRes.value);
      if (platRes.status === 'fulfilled' && platRes.value) setPlatformSettings(platRes.value);

      // Perform one resilient retry if categories or products failed (e.g., cold start)
      if (catsRes.status === 'rejected' || prodsRes.status === 'rejected') {
        await new Promise(resolve => setTimeout(resolve, 450));
        const [retryCatsRes, retryProdsRes] = await Promise.allSettled([
          catsRes.status === 'rejected' ? api.getCategories() : Promise.resolve(nextCats!),
          prodsRes.status === 'rejected' ? api.getProducts() : Promise.resolve(nextProds!)
        ]);

        if (retryCatsRes.status === 'fulfilled') {
          nextCats = retryCatsRes.value;
          catsErr = null;
        } else {
          catsErr = retryCatsRes.reason;
        }

        if (retryProdsRes.status === 'fulfilled') {
          nextProds = retryProdsRes.value;
          prodsErr = null;
        } else {
          prodsErr = retryProdsRes.reason;
        }
      }

      if (Array.isArray(nextCats)) setCategories(nextCats);
      if (Array.isArray(nextProds)) setProducts(nextProds);

      if (prodsErr || catsErr) {
        const errMsg =
          (prodsErr instanceof Error ? prodsErr.message : '') ||
          (catsErr instanceof Error ? catsErr.message : '') ||
          'Unable to load S Kirana catalog from the server.';
        setCatalogError(errMsg);
      }
    } catch (e: any) {
      console.error('Failed to load store catalog:', e);
      setCatalogError(e?.message || 'Unable to load S Kirana catalog from the server.');
    } finally {
      setLoading(false);
    }
  };

  const loadUserData = async () => {
    if (!currentUser) return;
    try {
      const [favs, notifs, ords, myComplaints, addrs] = await Promise.all([
        api.getFavorites().catch(() => []),
        api.getNotifications().catch(() => []),
        api.getOrders().catch(() => []),
        api.getMyComplaints().catch(() => []),
        api.getAddresses().catch(() => [])
      ]);
      const safeFavs = Array.isArray(favs) ? favs : [];
      const safeNotifs = Array.isArray(notifs) ? notifs : [];
      const safeOrders = Array.isArray(ords) ? ords : [];
      setFavorites(safeFavs);
      setFavoriteIds(new Set(safeFavs.map((f: Product) => f.id)));
      setNotifications(safeNotifs);
      setOrders(safeOrders);
      if (Array.isArray(myComplaints)) setComplaints(myComplaints);
      if (Array.isArray(addrs)) setSavedAddresses(addrs);
    } catch (e) {
      console.error('Failed to load customer profile data:', e);
    }
  };

  useEffect(() => {
    loadCatalogData();
  }, []);

  // Helper to update a single structured field and keep full composed deliveryAddress & metadata synchronized
  const buildStructuredAddressPayload = (overrides?: Partial<StructuredAddressDetails>): StructuredAddressDetails => ({
    house_number: cleanAddrStr(overrides?.house_number ?? addrHouseNumber, 60),
    street: cleanAddrStr(overrides?.street ?? addrStreet, 140),
    locality: cleanAddrStr(overrides?.locality ?? addrLocality, 120),
    landmark: cleanAddrStr(overrides?.landmark ?? landmark, 120),
    village: cleanAddrStr(overrides?.village ?? (selectedAreaMeta.village || ''), 100),
    city: cleanAddrStr(overrides?.city ?? addrCity, 100),
    district: cleanAddrStr(overrides?.district ?? addrDistrict, 100),
    state: cleanAddrStr(overrides?.state ?? addrState, 80),
    pincode: cleanPincodeStr(overrides?.pincode ?? addrPincode),
    country: cleanAddrStr(overrides?.country ?? addrCountry, 80)
  });

  const updateStructuredField = (field: keyof StructuredAddressDetails, value: string) => {
    const cleanVal = field === 'pincode' ? cleanPincodeStr(value) : value;
    if (field === 'house_number') setAddrHouseNumber(cleanVal);
    if (field === 'street') setAddrStreet(cleanVal);
    if (field === 'locality') setAddrLocality(cleanVal);
    if (field === 'landmark') setLandmark(cleanVal);
    if (field === 'city') setAddrCity(cleanVal);
    if (field === 'district') setAddrDistrict(cleanVal);
    if (field === 'state') setAddrState(cleanVal);
    if (field === 'pincode') setAddrPincode(cleanVal);
    if (field === 'country') setAddrCountry(cleanVal);

    const nextDetails = buildStructuredAddressPayload({
      [field]: cleanVal,
      ...(field === 'city' ? { village: cleanAddrStr(cleanVal, 100) } : {})
    });

    setSelectedAreaMeta(prev => ({
      ...prev,
      house_number: nextDetails.house_number || undefined,
      street: nextDetails.street || undefined,
      locality: nextDetails.locality || undefined,
      landmark: nextDetails.landmark || undefined,
      city: nextDetails.city || undefined,
      village: nextDetails.village || undefined,
      district: nextDetails.district || undefined,
      state: nextDetails.state || undefined,
      pincode: nextDetails.pincode || undefined,
      country: nextDetails.country || undefined
    }));

    const composed = composeStructuredAddress(nextDetails);
    if (composed) {
      setDeliveryAddress(composed);
    }
    const primaryLabel = nextDetails.locality || nextDetails.city || nextDetails.village || nextDetails.district;
    if (primaryLabel) {
      setAreaLabel(`${primaryLabel}${nextDetails.state ? `, ${nextDetails.state}` : ''}`);
    }
  };

  // Apply structured address components from reverse geocoding / map search (never inventing missing fields)
  const applyResolvedLocationToForm = (
    displayAddress: string | undefined,
    meta: OsmMapPickerChangeMeta | undefined,
    coords: { lat: number; lng: number }
  ): string => {
    if (meta?.reverseFailed) {
      setReverseGeocodeFailed(true);
      setAreaLabel(`GPS Pin (${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)})`);
      return '';
    }

    setReverseGeocodeFailed(false);

    const houseNumber = cleanAddrStr(meta?.house_number, 60);
    const street = cleanAddrStr(meta?.street, 140);
    const locality = cleanAddrStr(meta?.locality, 120);
    const landmarkVal = cleanAddrStr(meta?.landmark, 120);
    const village = cleanAddrStr(meta?.village, 100);
    const city = cleanAddrStr(meta?.city, 100);
    const cityOrVillage = village || city;
    const district = cleanAddrStr(meta?.district, 100);
    const state = cleanAddrStr(meta?.state, 80);
    const pincode = cleanPincodeStr(meta?.postcode);
    const country = cleanAddrStr(meta?.country, 80);

    setAddrHouseNumber(houseNumber);
    setAddrStreet(street);
    setAddrLocality(locality);
    setLandmark(landmarkVal);
    setAddrCity(cityOrVillage);
    setAddrDistrict(district);
    setAddrState(state);
    setAddrPincode(pincode);
    setAddrCountry(country);

    setSelectedAreaMeta({
      house_number: houseNumber || undefined,
      street: street || undefined,
      locality: locality || undefined,
      landmark: landmarkVal || undefined,
      city: city || undefined,
      village: village || undefined,
      district: district || undefined,
      state: state || undefined,
      pincode: pincode || undefined,
      country: country || undefined,
      accuracyMeters: meta?.accuracyMeters
    });

    const composed = composeStructuredAddress({
      house_number: houseNumber,
      street,
      locality,
      village,
      city,
      district,
      state,
      pincode,
      country
    });

    const rawDisplay = cleanAddrStr(meta?.formatted_address || displayAddress, 280);
    const isCoordFallback = /^pinned location\s*\(/i.test(rawDisplay);
    const finalAddress = composed || (!isCoordFallback ? rawDisplay : '');
    if (finalAddress) {
      setDeliveryAddress(finalAddress);
    }

    const primaryArea = locality || cityOrVillage || district;
    const stateTail = state ? `, ${state}` : '';
    const label = primaryArea
      ? `${primaryArea}${stateTail}`
      : finalAddress
      ? finalAddress.split(',')[0].trim()
      : `${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)}`;
    setAreaLabel(label);
    return label;
  };

  // Explicit user-initiated GPS location detection with graceful permission-denied & reverse-geocode handling
  const handleDetectCustomerLocation = () => {
    if (!window.isSecureContext) {
      setLocationStatus('error');
      setLocationNotice({
        type: 'error',
        title: 'HTTPS Required for Automatic GPS',
        message: 'Automatic GPS detection requires a secure HTTPS connection. Please enter your address manually or pick your area on the map.',
        steps: ['Tap "Set on Map" to search your area or enter your address details manually below.']
      });
      return;
    }

    if (!navigator.geolocation) {
      setLocationStatus('error');
      setLocationNotice({
        type: 'error',
        title: 'GPS Not Supported',
        message: 'Your browser does not support automatic location detection. Please enter your delivery address manually.',
        steps: ['Tap "Set on Map" to search your neighborhood or type your address in checkout.']
      });
      return;
    }

    setLocatingCustomer(true);
    setReverseLookupPending(false);
    setLocationNotice(null);

    const onSuccess = async (pos: GeolocationPosition) => {
      const newLat = Number(pos.coords.latitude.toFixed(6));
      const newLng = Number(pos.coords.longitude.toFixed(6));
      const accuracyMeters =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : undefined;
      const isApproximate = typeof accuracyMeters === 'number' && accuracyMeters > 1500;

      setHasUserMovedPin(true);
      setCustomerLat(newLat);
      setCustomerLng(newLng);
      setLocationStatus('gps_detected');
      setReverseLookupPending(true);

      let detectedCityLabel = '';
      let reverseFailed = false;
      let missingHouseOrLandmark = false;

      try {
        const rev = await api.reverseGeocodeLocation(newLat, newLng);
        reverseFailed = Boolean(rev?.network_error || rev?.source === 'coordinates');
        if (reverseFailed) {
          applyResolvedLocationToForm(undefined, { reverseFailed: true, accuracyMeters, source: 'gps' }, { lat: newLat, lng: newLng });
        } else {
          detectedCityLabel = applyResolvedLocationToForm(
            rev?.formatted_address || rev?.display_name || '',
            {
              house_number: rev?.house_number,
              street: rev?.street,
              landmark: rev?.landmark,
              locality: rev?.locality,
              village: rev?.village,
              city: rev?.city,
              district: rev?.district,
              state: rev?.state,
              postcode: rev?.postcode,
              country: rev?.country,
              formatted_address: rev?.formatted_address,
              accuracyMeters,
              source: 'gps'
            },
            { lat: newLat, lng: newLng }
          );
          missingHouseOrLandmark = !rev?.house_number || !rev?.landmark;
        }
      } catch {
        reverseFailed = true;
        applyResolvedLocationToForm(undefined, { reverseFailed: true, accuracyMeters, source: 'gps' }, { lat: newLat, lng: newLng });
      } finally {
        setReverseLookupPending(false);
        setLocatingCustomer(false);

        if (reverseFailed) {
          setLocationNotice({
            type: 'error',
            title: 'GPS Coordinates Saved — Complete Address Manually',
            message: `Detected GPS coordinates (${newLat.toFixed(4)}, ${newLng.toFixed(4)}), but could not fetch street & PIN details automatically. Please enter your House No., Street, Locality, City, and PIN Code manually.`,
            steps: ['Your GPS coordinates are saved separately for delivery fee calculation. Fill in your editable address fields in Checkout or Profile.']
          });
        } else if (isApproximate && accuracyMeters) {
          setLocationNotice({
            type: 'error',
            title: 'Approximate GPS Location Detected',
            message: `Browser reported an approximate location (±${(accuracyMeters / 1000).toFixed(1)} km accuracy${detectedCityLabel ? ` near ${detectedCityLabel}` : ''}). Review and edit your street, House/Flat No., or PIN Code.`,
            steps: ['Tap "Set on Map" to refine your exact pin or edit any address field in Checkout.']
          });
        } else {
          setLocationNotice({
            type: 'success',
            title: 'Location & Address Auto-Filled',
            message: `Detected address${detectedCityLabel ? ` (${detectedCityLabel})` : ''}${typeof accuracyMeters === 'number' ? ` (±${accuracyMeters} m)` : ''}.${
              missingHouseOrLandmark
                ? ' House/Flat No. or Landmark was not returned by map data — please enter if applicable.'
                : ''
            }`
          });
        }
      }
    };

    const onFailure = (err: GeolocationPositionError, allowCoarseRetry: boolean) => {
      if (err?.code === 3 && allowCoarseRetry) {
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          fallbackErr => {
            setLocatingCustomer(false);
            setReverseLookupPending(false);
            setLocationStatus(fallbackErr?.code === 1 ? 'permission_denied' : 'error');
            setLocationNotice({
              type: 'error',
              title: fallbackErr?.code === 1 ? 'Location Permission Denied' : 'Location Lookup Timed Out',
              message:
                fallbackErr?.code === 1
                  ? 'Location access was blocked. You can search on the map or enter your full address manually.'
                  : 'GPS signal timed out. Try again or enter your delivery address manually.',
              steps: ['Tap "Set on Map" to search your area, or fill in your address details manually in Checkout.']
            });
          },
          { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
        );
        return;
      }

      setLocatingCustomer(false);
      setReverseLookupPending(false);
      const denied = err?.code === 1;
      setLocationStatus(denied ? 'permission_denied' : 'error');
      setLocationNotice({
        type: 'error',
        title: denied ? 'Location Permission Denied' : err?.code === 2 ? 'GPS / Location Services Off' : 'Location Timeout',
        message: denied
          ? 'Location permission was denied. Enable browser location permission or enter your delivery address manually.'
          : err?.code === 2
          ? 'Device GPS or location services appear to be turned off. Please enable GPS or enter your address manually.'
          : 'Could not read GPS in time. Please try again or enter your address manually.',
        steps: ['Tap "Set on Map" to search your area, or type your complete address in Checkout.']
      });
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      err => onFailure(err, true),
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 15000 }
    );
  };

  // Backend OSRM Road Distance & Tiered Fee Calculation from S Kirana Dark Store
  useEffect(() => {
    if (cart.length === 0 || !hasUserMovedPin || customerLat === 0 || customerLng === 0) {
      setDeliveryQuote(null);
      setQuoteError(null);
      setQuoteLoading(false);
      return;
    }

    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);

    const timer = setTimeout(async () => {
      try {
        const quote = await api.calculateDeliveryFee(customerLat, customerLng);
        if (!cancelled) {
          setDeliveryQuote(quote);
          setQuoteError(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setDeliveryQuote(null);
          setQuoteError(err?.message || 'Unable to calculate delivery fee right now.');
        }
      } finally {
        if (!cancelled) {
          setQuoteLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cart.length, isCartOpen, customerLat, customerLng, hasUserMovedPin]);

  // Authoritative Backend Cart Pricing Calculation (Quantity Slabs + Stock Validation)
  const cartSignature = safeCart.map(i => `${i.product.id}:${i.quantity}`).join('|');
  useEffect(() => {
    setCheckoutIdempotencyKey(makeOrderIdempotencyKey());
    if (cart.length === 0) {
      setCartQuote(null);
      setCartQuoteLoading(false);
      return;
    }

    let cancelled = false;
    setCartQuoteLoading(true);

    const timer = setTimeout(async () => {
      try {
        const res = await api.calculateCartPricing(
          cart.map(i => ({ product_id: i.product.id, quantity: i.quantity }))
        );
        if (!cancelled) {
          setCartQuote(res);
        }
      } catch {
        // Fallback smoothly to shared pricing rules
      } finally {
        if (!cancelled) {
          setCartQuoteLoading(false);
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cartSignature, isCartOpen]);

  useEffect(() => {
    const wasLoggedIn = prevUserRef.current !== null;
    prevUserRef.current = currentUser;

    if (currentUser) {
      loadUserData();
      setCustomerName(currentUser.name || '');
      setCustomerPhone(currentUser.phone || '');
      if (!hasUserMovedPin) {
        const d = currentUser.address_details;
        setDeliveryAddress(currentUser.address || '');
        setLandmark(cleanAddrStr(d?.landmark || currentUser.landmark, 120));
        setAddrHouseNumber(cleanAddrStr(d?.house_number, 60));
        setAddrStreet(cleanAddrStr(d?.street, 140));
        setAddrLocality(cleanAddrStr(d?.locality, 120));
        setAddrCity(cleanAddrStr(d?.village || d?.city || currentUser.city, 100));
        setAddrDistrict(cleanAddrStr(d?.district, 100));
        setAddrState(cleanAddrStr(d?.state, 80));
        setAddrPincode(cleanPincodeStr(d?.pincode || currentUser.pincode));
        setAddrCountry(cleanAddrStr(d?.country, 80));
        if (d || currentUser.city || currentUser.pincode) {
          setSelectedAreaMeta(prev => ({
            ...prev,
            house_number: d?.house_number || prev.house_number,
            street: d?.street || prev.street,
            locality: d?.locality || prev.locality,
            landmark: d?.landmark || currentUser.landmark || prev.landmark,
            village: d?.village || prev.village,
            city: d?.city || currentUser.city || prev.city,
            district: d?.district || prev.district,
            state: d?.state || prev.state,
            pincode: cleanPincodeStr(d?.pincode || currentUser.pincode) || prev.pincode,
            country: d?.country || prev.country
          }));
        }
        if (
          typeof currentUser.lat === 'number' &&
          typeof currentUser.lng === 'number' &&
          currentUser.lat !== 0 &&
          currentUser.lng !== 0
        ) {
          setCustomerLat(currentUser.lat);
          setCustomerLng(currentUser.lng);
          setHasUserMovedPin(true);
        }
        if (d?.locality || d?.city || currentUser.city) {
          const areaPart = d?.locality || d?.city || currentUser.city || '';
          setAreaLabel(`${areaPart}${d?.state ? `, ${d.state}` : ''}`);
        }
      }
    } else {
      setCustomerName('');
      setCustomerPhone('');
      if (wasLoggedIn) {
        setDeliveryAddress('');
        setLandmark('');
        setAddrHouseNumber('');
        setAddrStreet('');
        setAddrLocality('');
        setAddrCity('');
        setAddrDistrict('');
        setAddrState('');
        setAddrPincode('');
        setAddrCountry('');
        setDeliveryQuote(null);
        setQuoteError(null);
      }
      setFavorites([]);
      setFavoriteIds(new Set());
      setNotifications([]);
      setOrders([]);
      setSavedAddresses([]);
      setSelectedSavedAddressId(null);
      setSelectedOrderDetail(null);
      setIsProfileOpen(false);
    }
  }, [currentUser]);

  // Handle Orders Drawer open
  useEffect(() => {
    if (isOrdersOpen && currentUser) {
      setOrdersLoading(true);
      api.getOrders()
        .then(res => setOrders(res))
        .catch(() => {})
        .finally(() => setOrdersLoading(false));
    } else if (!isOrdersOpen) {
      setSelectedOrderDetail(null);
    }
  }, [isOrdersOpen, currentUser]);

  // Synchronize active bottom navigation tab
  useEffect(() => {
    if (isOrdersOpen) {
      setActiveNav('orders');
    } else if (isFavoritesOpen) {
      setActiveNav('favorites');
    } else if (isProfileOpen) {
      setActiveNav('profile');
    } else {
      setActiveNav('home');
    }
  }, [isOrdersOpen, isFavoritesOpen, isProfileOpen]);

  // Toggle Favorite
  const handleToggleFavorite = async (e: React.MouseEvent, product: Product) => {
    e.stopPropagation();
    if (!currentUser) {
      onOpenAuth();
      return;
    }

    try {
      const res = await api.toggleFavorite(product.id);
      if (res.is_favorite) {
        setFavoriteIds(prev => new Set([...prev, product.id]));
        setFavorites(prev => [...prev, product]);
      } else {
        setFavoriteIds(prev => {
          const next = new Set(prev);
          next.delete(product.id);
          return next;
        });
        setFavorites(prev => prev.filter(p => p.id !== product.id));
      }
    } catch (err) {
      console.error('Failed to toggle favorite:', err);
    }
  };

  // Open Product Details, Quantity Slabs & Reviews Modal
  const handleOpenReviewsModal = async (product: Product) => {
    const inCart = cart.find(i => i.product.id === product.id);
    const minOrder = Math.max(Number(product.min_order_qty) || 1, 0.1);
    const initialQty = inCart ? inCart.quantity : minOrder;
    setSelectedProduct(product);
    setDetailQty(initialQty);
    setDetailQtyInput(String(initialQty));
    setReviewsLoading(true);
    setReviewMessage(null);
    setNewReviewText('');
    setNewRating(5);
    try {
      const res = await api.getProductReviews(product.id);
      setProductReviews(res.reviews || []);
    } catch {
      setProductReviews([]);
    } finally {
      setReviewsLoading(false);
    }
  };

  // Submit Product Review
  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    if (!selectedProduct) return;

    setReviewSubmitting(true);
    setReviewMessage(null);
    try {
      const res = await api.submitProductReview(
        selectedProduct.id,
        newRating,
        newReviewText.trim()
      );
      setReviewMessage(res.message || 'Review submitted successfully!');
      setNewReviewText('');
      const updatedRes = await api.getProductReviews(selectedProduct.id);
      setProductReviews(updatedRes.reviews || []);
      loadCatalogData();
    } catch (err: any) {
      setReviewMessage(err.message || 'Failed to submit review.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  // Update Customer Profile & Saved Address
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setProfileSaving(true);
    setProfileMessage(null);
    try {
      const details = buildStructuredAddressPayload();
      const composed = composeStructuredAddress(details);
      const finalAddress = (deliveryAddress.trim() || composed).trim();
      const res = await api.updateProfile({
        name: customerName.trim(),
        address: finalAddress,
        landmark: landmark.trim(),
        city: details.city || details.village || '',
        pincode: details.pincode || '',
        address_details: details,
        lat: hasUserMovedPin && customerLat !== 0 ? customerLat : null,
        lng: hasUserMovedPin && customerLng !== 0 ? customerLng : null
      });
      setProfileMessage('Address & profile updated successfully!');
      setIsEditingAddress(false);
      if (res.user) {
        authStorage.setUser(res.user);
        if (onUserUpdate) {
          onUserUpdate(res.user);
        }
      }
    } catch (err: any) {
      setProfileMessage(err.message || 'Failed to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  // Select saved address at checkout
  const handleSelectSavedAddress = (addr: SavedAddress) => {
    setSelectedSavedAddressId(addr.id);
    setDeliveryAddress(addr.address);
    const d = addr.address_details;
    setAddrHouseNumber(cleanAddrStr(d?.house_number, 60));
    setAddrStreet(cleanAddrStr(d?.street, 140));
    setAddrLocality(cleanAddrStr(d?.locality, 120));
    setAddrCity(cleanAddrStr(d?.village || d?.city, 100));
    setAddrDistrict(cleanAddrStr(d?.district, 100));
    setAddrState(cleanAddrStr(d?.state, 80));
    setAddrPincode(cleanPincodeStr(d?.pincode || addr.pincode));
    setAddrCountry(cleanAddrStr(d?.country, 80));
    setLandmark(cleanAddrStr(d?.landmark || addr.landmark, 120));
    if (addr.recipient_name) setCustomerName(addr.recipient_name);
    if (addr.phone) setCustomerPhone(addr.phone);
    setSelectedAreaMeta(prev => ({
      ...prev,
      house_number: d?.house_number,
      street: d?.street,
      locality: d?.locality,
      landmark: d?.landmark || addr.landmark,
      village: d?.village,
      city: d?.city,
      district: d?.district,
      state: d?.state,
      pincode: cleanPincodeStr(d?.pincode || addr.pincode) || undefined,
      country: d?.country
    }));
    if (d?.locality || d?.city || d?.village) {
      const areaPart = d?.locality || d?.city || d?.village || '';
      setAreaLabel(`${areaPart}${d?.state ? `, ${d.state}` : ''}`);
    }
    if (typeof addr.lat === 'number' && typeof addr.lng === 'number' && addr.lat !== 0 && addr.lng !== 0) {
      setCustomerLat(addr.lat);
      setCustomerLng(addr.lng);
      setHasUserMovedPin(true);
    }
    setReverseGeocodeFailed(false);
    setCheckoutError(null);
    setAddressSaveNotice(null);
  };

  // Save current delivery form as reusable customer address
  const handleSaveNewCheckoutAddress = async () => {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    const details = buildStructuredAddressPayload();
    const cleanAddr = (composeStructuredAddress(details) || deliveryAddress).trim();
    const cleanPhone = customerPhone.trim().replace(/\D/g, '');
    if (cleanAddr.length < 5) {
      setCheckoutError('Please enter a complete street/house address (min 5 characters) before saving.');
      return;
    }
    if (cleanPhone.length < 10) {
      setCheckoutError('Please enter a valid 10-digit mobile number before saving address.');
      return;
    }
    setSavingNewAddress(true);
    setAddressSaveNotice(null);
    setCheckoutError(null);
    try {
      const saved = await api.saveAddress({
        label: newAddressLabel.trim() || 'Home',
        recipient_name: customerName.trim() || currentUser.name,
        phone: cleanPhone,
        address: cleanAddr,
        landmark: landmark.trim(),
        pincode: details.pincode || selectedAreaMeta.pincode || currentUser?.pincode || '',
        address_details: details,
        lat: hasUserMovedPin ? customerLat : null,
        lng: hasUserMovedPin ? customerLng : null,
        is_default: savedAddresses.length === 0
      });
      setSavedAddresses(prev => [saved, ...prev]);
      setSelectedSavedAddressId(saved.id);
      setAddressSaveNotice(`Saved "${saved.label}" address for faster checkout.`);
    } catch (err: any) {
      setCheckoutError(err.message || 'Could not save address.');
    } finally {
      setSavingNewAddress(false);
    }
  };

  const handleDeleteSavedAddress = async (addrId: number) => {
    try {
      await api.deleteAddress(addrId);
      setSavedAddresses(prev => prev.filter(a => a.id !== addrId));
      if (selectedSavedAddressId === addrId) {
        setSelectedSavedAddressId('new');
      }
    } catch (err: any) {
      showCartNotice(err.message || 'Could not delete saved address.');
    }
  };

  // Submit Checkout
  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onOpenAuth();
      return;
    }

    if (cart.length === 0 || checkoutSubmitting) return;

    const finalName = (customerName || currentUser.name || '').trim();
    const finalPhone = (customerPhone || currentUser.phone || '').trim().replace(/\D/g, '');
    const addressDetails = buildStructuredAddressPayload();
    const composedAddress = composeStructuredAddress(addressDetails);
    const finalAddress = (composedAddress || deliveryAddress || currentUser.address || '').trim();
    const finalLandmark = (landmark || currentUser.landmark || '').trim();
    const finalPincode = cleanPincodeStr(addressDetails.pincode || selectedAreaMeta.pincode || currentUser?.pincode || '');

    if (!finalName || finalPhone.length < 10) {
      setCheckoutError('Please provide your full name and a valid 10-digit mobile number.');
      return;
    }

    if (!finalAddress || finalAddress.length < 5) {
      setCheckoutError('Please enter a complete delivery address (house/flat no., street, locality, city).');
      return;
    }

    if (addrPincode.trim() && finalPincode.length !== 6) {
      setCheckoutError('PIN Code must be a valid 6-digit number.');
      return;
    }

    if (belowMinOrder) {
      setCheckoutError(`Minimum order amount is ₹${minOrderAmount}.`);
      return;
    }

    if (!hasUserMovedPin || customerLat === 0 || customerLng === 0 || !Number.isFinite(customerLat) || !Number.isFinite(customerLng)) {
      setShowMapPicker(true);
      setCheckoutError('Please select a valid delivery location by searching your area, tapping "Use My Current Location", or dragging the map pin.');
      return;
    }

    if (quoteLoading) {
      setCheckoutError('Calculating road distance and delivery fee. Please wait a moment.');
      return;
    }

    if (quoteError || !deliveryQuote) {
      setCheckoutError(quoteError || 'Unable to verify road distance for the selected pin. Please adjust your delivery pin.');
      return;
    }

    if (!deliveryQuote.deliverable) {
      setCheckoutError(deliveryQuote.reason || 'Delivery is unavailable at your selected location.');
      return;
    }

    if (hasCartPricingError) {
      setCheckoutError(cartValidationErrors[0] || 'Please fix quantity or stock errors in your cart before checkout.');
      return;
    }

    setCheckoutSubmitting(true);
    setCheckoutError(null);

    try {
      const matchedSlot =
        deliveryType === 'scheduled'
          ? activeConfiguredSlots.find(
              s => `${s.time_window} (${s.name})` === scheduledSlot || s.time_window === scheduledSlot
            )
          : undefined;
      const payload = {
        items: cart.map(i => ({ product_id: i.product.id, quantity: i.quantity })),
        payment_mode: 'COD' as const,
        idempotency_key: checkoutIdempotencyKey,
        customer_name: finalName,
        customer_phone: finalPhone,
        delivery_address: finalAddress,
        landmark: finalLandmark,
        pincode: finalPincode,
        address_details: addressDetails,
        delivery_type: deliveryType,
        scheduled_date: deliveryType === 'scheduled' ? scheduledDate : 'Immediate Express',
        time_slot: deliveryType === 'scheduled' ? (matchedSlot?.time_window || scheduledSlot) : 'Within 30-45 mins',
        delivery_slot_id: deliveryType === 'scheduled' && matchedSlot ? matchedSlot.id : undefined,
        tip_amount: tipAmount,
        customer_lat: customerLat,
        customer_lng: customerLng
      };

      const res = await api.createOrder(payload);

      try {
        confetti({
          particleCount: 100,
          spread: 70,
          origin: { y: 0.6 }
        });
      } catch {
        // ignore confetti animation errors
      }

      setCheckoutIdempotencyKey(makeOrderIdempotencyKey());
      setTipAmount(0);
      onClearCart();
      onCloseCart();
      onOrderPlaced(res.order);
      loadCatalogData();
      loadUserData();
    } catch (err: any) {
      const msg = err.message || '';
      if (msg.includes('User account not found') || msg.includes('Session expired') || msg.includes('Authentication required') || msg.includes('401')) {
        authStorage.clearAll();
        setCheckoutError('Session expired. Please log in to complete your checkout.');
        onOpenAuth();
      } else {
        setCheckoutError(msg || 'Checkout failed. Please try again.');
      }
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handleOpenOrderDetail = async (order: Order) => {
    setSelectedOrderDetail(order);
    setDetailOrderLoading(true);
    try {
      const fullOrder = await api.getOrderDetails(order.id);
      setSelectedOrderDetail(fullOrder);
    } catch {
      // keep existing order summary
    } finally {
      setDetailOrderLoading(false);
    }
  };

  const executeCancelOrder = async (orderId: number) => {
    const finalReason = cancelReasonInput.trim() || 'Cancelled by customer';
    setCancelConfirmOrderId(null);
    setCancellingOrderId(orderId);
    try {
      const res = await api.cancelOrder(orderId, finalReason);
      const updated = await api.getOrders();
      setOrders(updated);
      if (selectedOrderDetail?.id === orderId) {
        const refreshedDetail = updated.find(o => o.id === orderId) || res.order;
        setSelectedOrderDetail(refreshedDetail);
      }
      loadCatalogData();
      showCartNotice('Order cancelled and reserved stock restored.');
      setCancelReasonInput('Cancelled by customer');
    } catch (err: any) {
      showCartNotice(err.message || 'Failed to cancel order.');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    if (!complaintSubject.trim() || !complaintDescription.trim()) return;
    setComplaintSubmitting(true);
    setComplaintMsg(null);
    try {
      await api.submitComplaint({
        subject: complaintSubject.trim(),
        description: complaintDescription.trim()
      });
      setComplaintSubject('');
      setComplaintDescription('');
      setComplaintMsg({ text: 'Report submitted! S Kirana Admin will review it shortly.', type: 'success' });
      const updated = await api.getMyComplaints().catch(() => []);
      if (Array.isArray(updated)) setComplaints(updated);
    } catch (err: any) {
      setComplaintMsg({ text: err.message || 'Failed to submit report.', type: 'error' });
    } finally {
      setComplaintSubmitting(false);
    }
  };

  const handleMarkNotificationRead = async (id: number) => {
    await api.markNotificationRead(id).catch(() => {});
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
  };

  const filteredProducts = products
    .filter(product => {
      if (selectedCategory !== 'all') {
        const selectedTarget = selectedCategory.trim().toLowerCase();
        const prodCatName = String(product.category_name || '').trim().toLowerCase();
        const prodCatSlug = String(product.category_slug || '').trim().toLowerCase();
        if (prodCatName !== selectedTarget && prodCatSlug !== selectedTarget) {
          return false;
        }
      }
      if (onlyInStock && (product.is_active === false || Number(product.stock) <= 0)) {
        return false;
      }
      if (searchQuery.trim()) {
        return matchesProductSearch(product, searchQuery, { includeStoreName: false });
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'price_low') return Number(a.price) - Number(b.price);
      if (sortBy === 'price_high') return Number(b.price) - Number(a.price);
      if (sortBy === 'rating') return (Number(b.average_rating) || 0) - (Number(a.average_rating) || 0);
      if (sortBy === 'discount') {
        const discA = Number(a.mrp) > 0 ? ((Number(a.mrp) - Number(a.price)) / Number(a.mrp)) * 100 : 0;
        const discB = Number(b.mrp) > 0 ? ((Number(b.mrp) - Number(b.price)) / Number(b.mrp)) * 100 : 0;
        return discB - discA;
      }
      return 0;
    });

  const unreadNotifs = notifications.filter(n => !n.is_read).length;
  const servicePaused = platformSettings && platformSettings.service_available === false;
  const warehouseCenterLat = Number(deliverySettings?.warehouse_lat || 20.483);
  const warehouseCenterLng = Number(deliverySettings?.warehouse_lng || 77.49);
  const rawSupportEmail = String(platformSettings?.support_email || '').trim();
  const supportEmail =
    !rawSupportEmail ||
    /fmpsupermart/i.test(rawSupportEmail) ||
    rawSupportEmail.toLowerCase() === 'support@skirana.in'
      ? 'contactfindmyproduct@gmail.com'
      : rawSupportEmail;
  const supportPhone = String(platformSettings?.support_phone || '9699925206').trim() || '9699925206';

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans w-full pb-28 md:pb-12 text-gray-900 selection:bg-emerald-600 selection:text-white">
      {/* ======================================================== */}
      {/* RESPONSIVE STICKY TOP HEADER */}
      {/* ======================================================== */}
      <header className="sticky top-0 z-40 bg-white border-b border-gray-200 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 w-full min-w-0">
          <div className="flex items-center justify-between gap-2 sm:gap-6 w-full min-w-0">
            {/* Logo */}
            <div
              onClick={() => {
                setSelectedCategory('all');
                setSearchQuery('');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="flex items-center gap-2 sm:gap-2.5 cursor-pointer shrink-0 min-w-0"
            >
              <div className="bg-emerald-600 text-white p-1.5 sm:p-2 rounded-xl sm:rounded-2xl shadow-sm flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <span className="text-base sm:text-xl font-black tracking-tight text-gray-900 truncate">
                    S <span className="text-emerald-600">Kirana</span>
                  </span>
                  <span className="bg-emerald-100 text-emerald-800 text-[9px] sm:text-[10px] font-extrabold px-1.5 py-0.2 rounded-md uppercase tracking-wider shrink-0 hidden xs:inline">
                    Fresh
                  </span>
                </div>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setIsLocationModalOpen(true);
                  }}
                  className="text-[10px] sm:text-[11px] text-emerald-700 hover:text-emerald-900 font-semibold flex items-center gap-0.5 truncate cursor-pointer"
                  title="Change your delivery pin"
                >
                  <MapPin className="w-3 h-3 text-emerald-600 shrink-0 inline" />
                  <span className="truncate max-w-[130px] sm:max-w-[190px]">{areaLabel}</span>
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>
              </div>
            </div>

            {/* Desktop Search Bar */}
            <div className="hidden md:flex flex-1 max-w-xl relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search atta, rice, oil, dairy, snacks, or daily essentials..."
                className="w-full pl-10 pr-9 py-2.5 bg-gray-100 focus:bg-white border border-gray-200 focus:border-emerald-500 rounded-2xl text-xs font-medium text-gray-900 outline-hidden transition shadow-inner"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Header Right Actions */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <PWAInstallButton variant="compact" />

              {/* Favorites (Desktop) */}
              <button
                onClick={() => {
                  if (!currentUser) onOpenAuth();
                  else if (onOpenFavorites) onOpenFavorites();
                }}
                title="Favorite Products"
                className="hidden md:flex relative p-2 text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-xl transition cursor-pointer"
              >
                <Heart className={`w-5 h-5 ${favorites.length > 0 ? 'text-red-500 fill-red-500' : ''}`} />
                {favorites.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                    {favorites.length}
                  </span>
                )}
              </button>

              {/* Notifications */}
              {currentUser && (
                <div className="relative">
                  <button
                    onClick={() => setShowNotifications(!showNotifications)}
                    className="relative p-1.5 sm:p-2 text-gray-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-xl transition cursor-pointer shrink-0"
                    title="Notifications"
                  >
                    <Bell className="w-4 h-4 sm:w-5 sm:h-5" />
                    {unreadNotifs > 0 && (
                      <span className="absolute -top-1 -right-1 bg-amber-500 text-white text-[9px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center animate-pulse">
                        {unreadNotifs}
                      </span>
                    )}
                  </button>

                  {showNotifications && (
                    <div className="absolute right-0 mt-2 w-72 sm:w-80 md:w-96 bg-white rounded-2xl shadow-2xl border border-gray-100 py-2 z-50 animate-in fade-in zoom-in-95">
                      <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                        <span className="font-bold text-gray-900 text-xs">Notifications</span>
                        <span className="text-[10px] text-gray-500">{notifications.length} updates</span>
                      </div>
                      <div className="max-h-72 overflow-y-auto divide-y divide-gray-50 text-xs">
                        {notifications.length === 0 ? (
                          <div className="p-6 text-center text-gray-400 text-xs">
                            No notifications yet. You're up to date!
                          </div>
                        ) : (
                          notifications.map((n, idx) => (
                            <div
                              key={n.id || `notif-${idx}`}
                              onClick={() => handleMarkNotificationRead(n.id)}
                              className={`p-3 text-xs hover:bg-gray-50 transition cursor-pointer ${
                                !n.is_read ? 'bg-emerald-50/50' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-bold text-gray-900">{n.title}</span>
                                {!n.is_read && (
                                  <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0 mt-1"></span>
                                )}
                              </div>
                              <p className="text-gray-600 mt-1 leading-relaxed text-[11px]">{n.message}</p>
                              <span className="text-[10px] text-gray-400 mt-1 block">
                                {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Cart Button */}
              <button
                onClick={() => {
                  if (onOpenCart) onOpenCart();
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl flex items-center gap-1.5 sm:gap-2 font-bold text-xs shadow-sm transition cursor-pointer shrink-0"
              >
                <ShoppingCart className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left leading-tight">
                  <span className="text-[9px] sm:text-[10px] text-emerald-200">
                    {cartItemCount} {cartItemCount === 1 ? 'item' : 'items'}
                  </span>
                  <span className="text-xs font-black">₹{totalAmount}</span>
                </div>
              </button>

              {/* User Account Button */}
              {currentUser ? (
                <button
                  onClick={() => setIsProfileOpen(true)}
                  className="hidden sm:flex items-center gap-1.5 p-1.5 pl-2.5 rounded-2xl bg-gray-100 hover:bg-gray-200 transition cursor-pointer text-xs shrink-0"
                >
                  <div className="w-7 h-7 rounded-xl bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center">
                    {(currentUser.name || 'U').charAt(0)}
                  </div>
                  <span className="hidden md:inline font-semibold text-gray-800 max-w-[90px] truncate">
                    {(currentUser.name || 'User').split(' ')[0]}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
                </button>
              ) : (
                <button
                  onClick={() => onOpenAuth('login')}
                  className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl font-bold text-xs transition cursor-pointer shrink-0"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>

          {/* Mobile Search Bar */}
          <div className="mt-2.5 md:hidden relative w-full">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search groceries, staples, oil, dairy..."
              className="w-full pl-9 pr-8 py-2 bg-gray-100 focus:bg-white border border-gray-200 focus:border-emerald-500 rounded-xl text-xs text-gray-900 outline-hidden font-medium"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* PWA Install Banner */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-2.5 w-full min-w-0">
        <PWAInstallButton variant="banner" />
      </div>

      {/* ======================================================== */}
      {/* S KIRANA STOREFRONT HERO & DELIVERY LOCATION BAR */}
      {/* ======================================================== */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 w-full min-w-0 space-y-3">
        {servicePaused && (
          <div className="bg-red-50 border border-red-200 text-red-900 rounded-2xl p-3 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{platformSettings?.maintenance_message || 'S Kirana is temporarily paused for maintenance.'}</span>
          </div>
        )}

        <div className="bg-gradient-to-r from-emerald-800 via-emerald-700 to-emerald-600 rounded-2xl sm:rounded-3xl p-4 sm:p-6 text-white shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex items-center gap-1.5 bg-white/15 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider">
                <Truck className="w-3 h-3" />
                <span>S Kirana Express Dark Store</span>
              </div>
              <h1 className="text-lg sm:text-2xl font-black tracking-tight">
                Fresh Groceries Delivered to Your Doorstep
              </h1>
              <p className="text-xs text-emerald-100 max-w-2xl leading-relaxed">
                {deliverySettings?.warehouse_address
                  ? `Dispatched directly from ${deliverySettings.warehouse_address}. `
                  : 'Dispatched directly from our S Kirana warehouse. '}
                Transparent Cash on Delivery with 4-digit OTP handover security.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-bold">
                <span className="bg-emerald-950/30 border border-white/20 px-2.5 py-1 rounded-xl">
                  {deliverySettings?.delivery_pricing_mode === 'per_km'
                    ? `Delivery ₹${deliverySettings.base_delivery_fee} + ₹${deliverySettings.per_km_rate}/km`
                    : Array.isArray(deliverySettings?.delivery_slabs) && deliverySettings.delivery_slabs.length > 0
                    ? (() => {
                        const fees = deliverySettings.delivery_slabs.map(s => Number(s.fee) || 0);
                        const minF = Math.min(...fees);
                        const maxF = Math.max(...fees);
                        return minF === maxF ? `Delivery ₹${minF}` : `Delivery ₹${minF} - ₹${maxF}`;
                      })()
                    : `Delivery ₹${Number(deliverySettings?.default_delivery_fee ?? 0)}`}
                </span>
                {Number(deliverySettings?.min_order_amount || 0) > 0 && (
                  <span className="bg-emerald-950/30 border border-white/20 px-2.5 py-1 rounded-xl">
                    Min order ₹{deliverySettings?.min_order_amount}
                  </span>
                )}
                <span className="bg-emerald-950/30 border border-white/20 px-2.5 py-1 rounded-xl">
                  Cash on Delivery (COD)
                </span>
              </div>
            </div>

            <div className="bg-white text-gray-900 rounded-2xl p-3 sm:p-3.5 shadow-sm shrink-0 md:w-80 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-extrabold flex items-center gap-1.5 text-gray-900 truncate">
                  <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="truncate">{hasUserMovedPin ? areaLabel : 'Select Delivery Pin'}</span>
                </span>
                {selectedAreaMeta.pincode && (
                  <span className="text-[10px] font-mono bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded font-bold shrink-0">
                    {selectedAreaMeta.pincode}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={handleDetectCustomerLocation}
                  disabled={locatingCustomer}
                  className="text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 bg-emerald-50 border border-emerald-200 px-2 py-1.5 rounded-xl cursor-pointer flex items-center justify-center gap-1 disabled:opacity-60"
                >
                  {locatingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crosshair className="w-3.5 h-3.5" />}
                  <span>{locatingCustomer ? 'Locating...' : 'Use GPS'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLocationModalOpen(true)}
                  className="text-[11px] font-bold text-gray-800 hover:bg-gray-100 bg-gray-50 border border-gray-200 px-2 py-1.5 rounded-xl cursor-pointer flex items-center justify-center gap-1"
                >
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Set on Map</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {locationNotice && (
          <div
            role={locationNotice.type === 'error' ? 'alert' : 'status'}
            className={`rounded-xl p-2.5 border text-[11px] space-y-1.5 ${
              locationNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-extrabold">{locationNotice.title}</div>
                <p className="text-[11px] opacity-90 mt-0.5">{locationNotice.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setLocationNotice(null)}
                aria-label="Dismiss location message"
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {locationNotice.steps && locationNotice.steps.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] opacity-90">
                {locationNotice.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            )}
            {locationNotice.type === 'error' && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setIsLocationModalOpen(true)}
                  className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                >
                  Select Location Manually
                </button>
                <button
                  type="button"
                  onClick={handleDetectCustomerLocation}
                  className="px-2.5 py-1.5 bg-white hover:bg-gray-50 border border-gray-300 text-gray-800 rounded-lg text-[10px] font-bold cursor-pointer flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Try Again</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ======================================================== */}
      {/* CATEGORIES HORIZONTAL FILTER BAR */}
      {/* ======================================================== */}
      <section id="categories-section" className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 w-full min-w-0">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-extrabold text-xs sm:text-base text-gray-900 flex items-center gap-1.5 sm:gap-2">
            <span>Shop by Category</span>
            <span className="text-[10px] sm:text-[11px] font-medium text-gray-400">({categories.length} sections)</span>
          </h3>
          {selectedCategory !== 'all' && (
            <button
              onClick={() => setSelectedCategory('all')}
              className="text-xs text-emerald-700 hover:text-emerald-800 font-bold cursor-pointer"
            >
              Reset to All
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-2 scrollbar-none w-full max-w-full min-w-0 touch-pan-x">
          <button
            onClick={() => setSelectedCategory('all')}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              selectedCategory === 'all'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>All Items</span>
          </button>

          {categories.map((category, idx) => {
            const isSelected = selectedCategory === category.name;
            return (
              <button
                key={category.id || `cat-${category.slug || category.name || idx}`}
                onClick={() => setSelectedCategory(category.name)}
                className={`px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  isSelected
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                <span>{category.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ======================================================== */}
      {/* FILTER & SORT BAR */}
      {/* ======================================================== */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-3 w-full">
        <div className="bg-white p-3 rounded-2xl border border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-gray-900">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'Product' : 'Products'}
            </span>
            {selectedCategory !== 'all' && (
              <span className="bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded-lg text-[10px] font-bold">
                in {selectedCategory}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-gray-700 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={onlyInStock}
                onChange={e => setOnlyInStock(e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded-md border-gray-300 focus:ring-emerald-500"
              />
              <span>In Stock Only</span>
            </label>

            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value as any)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-gray-700 focus:bg-white focus:ring-2 focus:ring-emerald-500"
            >
              <option value="featured">Featured First</option>
              <option value="price_low">Price: Low to High</option>
              <option value="price_high">Price: High to Low</option>
              <option value="rating">Top Rated (★)</option>
              <option value="discount">Biggest Discount (%)</option>
            </select>
          </div>
        </div>
      </section>

      {/* ======================================================== */}
      {/* PRODUCT GRID */}
      {/* ======================================================== */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-5 flex-1 w-full">
        {loading ? (
          <div className="py-20 text-center text-gray-500">
            <div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <p className="text-xs font-medium">Loading S Kirana catalog...</p>
          </div>
        ) : catalogError ? (
          <div className="bg-red-50 rounded-3xl p-8 sm:p-10 text-center border border-red-200 shadow-xs max-w-md mx-auto my-8 space-y-3">
            <AlertCircle className="w-11 h-11 text-red-500 mx-auto" />
            <h4 className="font-extrabold text-red-900 text-sm">Unable to Load Store Catalog</h4>
            <p className="text-xs text-red-700 leading-relaxed">{catalogError}</p>
            <button
              type="button"
              onClick={loadCatalogData}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Loading Catalog</span>
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 sm:p-12 text-center border border-gray-200 shadow-xs max-w-md mx-auto my-8 space-y-3">
            <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto" />
            <h4 className="font-extrabold text-gray-900 text-sm">No Active Products Published</h4>
            <p className="text-xs text-gray-500">
              There are currently no active grocery products listed in S Kirana. Please refresh or check back shortly.
            </p>
            <button
              type="button"
              onClick={loadCatalogData}
              className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh Storefront</span>
            </button>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 sm:p-12 text-center border border-gray-200 shadow-xs max-w-md mx-auto my-8 space-y-3">
            <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto" />
            <h4 className="font-extrabold text-gray-900 text-sm">No Products Found</h4>
            <p className="text-xs text-gray-500">
              No products match "{searchQuery}" in {selectedCategory}. Try resetting filters.
            </p>
            <button
              onClick={() => {
                setSelectedCategory('all');
                setSearchQuery('');
                setOnlyInStock(false);
              }}
              className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 cursor-pointer"
            >
              Clear All Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-4 w-full min-w-0">
            {filteredProducts.map((product, idx) => {
              const inCart = cart.find(i => i.product.id === product.id);
              const isFavorite = favoriteIds.has(product.id);
              const isOutOfStock = product.is_active === false || Number(product.stock) <= 0;
              const pType = normalizeProductType(product.product_type, product.unit);
              const slabs = normalizeProductPriceSlabs(product.pricing_slabs, pType === 'loose' ? 'kg' : '');
              const lowestSlabPrice = slabs.length > 0 ? Math.min(...slabs.map(s => s.price_per_unit)) : null;
              const inCartResolved = inCart ? resolveProductQuantityPricing(product, inCart.quantity) : null;
              const minQty = Math.max(Number(product.min_order_qty) || 1, pType === 'loose' ? 0.1 : 1);
              const stepQty = pType === 'loose' && minQty < 1 ? 0.5 : 1;
              const hasDiscount = Number(product.mrp) > Number(product.price);
              const imgCacheKey = `prod-${product.id}-${product.image_url || ''}`;
              const hasProdImg = Boolean(product.image_url && !brokenImages[imgCacheKey]);

              return (
                <div
                  key={product.id || `prod-${product.name || idx}`}
                  className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs hover:shadow-md transition flex flex-col justify-between group relative w-full min-w-0"
                >
                  <div
                    onClick={() => handleOpenReviewsModal(product)}
                    className="relative aspect-square bg-gray-50 overflow-hidden cursor-pointer flex items-center justify-center"
                  >
                    {hasProdImg ? (
                      <img
                        src={product.image_url}
                        alt={product.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => setBrokenImages(prev => ({ ...prev, [imgCacheKey]: true }))}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-gray-300 bg-gray-50 p-3 text-center">
                        <Package className="w-8 h-8 mb-1" />
                        <span className="text-[10px] font-semibold text-gray-400 line-clamp-1">{product.name}</span>
                      </div>
                    )}

                    <button
                      onClick={e => handleToggleFavorite(e, product)}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-white/80 hover:bg-white text-gray-400 hover:text-red-500 transition shadow-xs cursor-pointer z-10"
                      title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${
                          isFavorite ? 'text-red-500 fill-red-500' : 'text-gray-400'
                        }`}
                      />
                    </button>

                    {lowestSlabPrice !== null && lowestSlabPrice < Number(product.price) && !isOutOfStock && (
                      <div className="absolute bottom-2 left-2 bg-emerald-700/95 text-white text-[9px] font-extrabold px-2 py-0.5 rounded-lg shadow-xs flex items-center gap-1">
                        <Tag className="w-2.5 h-2.5 shrink-0" />
                        <span>Bulk from ₹{lowestSlabPrice}/{pType === 'loose' ? 'kg' : 'unit'}</span>
                      </div>
                    )}

                    {isOutOfStock && (
                      <div className="absolute inset-0 bg-white/85 backdrop-blur-2xs flex items-center justify-center">
                        <span className="bg-gray-800 text-white font-bold text-[10px] uppercase px-2.5 py-1 rounded-md tracking-wider">
                          Unavailable
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-2 sm:p-3 flex-1 flex flex-col justify-between space-y-1.5 sm:space-y-2 min-w-0">
                    <div
                      onClick={() => handleOpenReviewsModal(product)}
                      className="min-w-0 cursor-pointer"
                    >
                      {product.brand && (
                        <div className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wide text-emerald-700 truncate">
                          {product.brand}
                        </div>
                      )}
                      <h3 className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-2 leading-snug break-words hover:text-emerald-700 transition">
                        {product.name}
                      </h3>
                      <div className="flex items-center justify-between gap-1 mt-0.5">
                        <p className="text-[10px] sm:text-[11px] text-gray-500 font-medium truncate">
                          {product.unit} {pType === 'loose' ? '· Loose' : ''}
                        </p>
                        {slabs.length > 0 && (
                          <span className="text-[9px] font-bold text-emerald-700 shrink-0 underline">
                            {slabs.length} qty rates
                          </span>
                        )}
                      </div>
                      <div className={`text-[10px] font-semibold mt-0.5 ${isOutOfStock ? 'text-red-600' : 'text-emerald-700'}`}>
                        {isOutOfStock
                          ? product.is_active === false
                            ? 'Unavailable'
                            : 'Out of Stock'
                          : `In Stock (${product.stock} ${pType === 'loose' ? 'kg' : 'left'})`}
                      </div>
                    </div>

                    {inCartResolved && inCartResolved.savings > 0 && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5 text-[10px] font-bold text-emerald-800 flex items-center justify-between">
                        <span>@₹{inCartResolved.applied_unit_price}/{pType === 'loose' ? 'kg' : 'u'}</span>
                        <span>Saved ₹{inCartResolved.savings}</span>
                      </div>
                    )}

                    <div className="pt-1.5 sm:pt-2 border-t border-gray-100 flex items-center justify-between gap-1 min-w-0">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-1">
                          <span className="text-xs sm:text-sm md:text-base font-black text-gray-900 tabular-nums">
                            ₹{inCartResolved ? inCartResolved.applied_unit_price : product.price}
                          </span>
                          {hasDiscount && (
                            <span className="text-[9px] sm:text-[10px] text-gray-400 line-through tabular-nums">
                              ₹{product.mrp}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isOutOfStock ? (
                          <button
                            disabled
                            className="px-2 py-1 rounded-xl bg-gray-100 text-gray-400 text-[10px] sm:text-xs font-semibold cursor-not-allowed"
                          >
                            Unavailable
                          </button>
                        ) : inCart ? (
                          <div className="flex items-center bg-emerald-50 border border-emerald-300 rounded-xl overflow-hidden text-emerald-800">
                            <button
                              onClick={() => {
                                const nextQty = Math.round((inCart.quantity - stepQty) * 100) / 100;
                                if (nextQty < minQty) {
                                  onRemoveFromCart(product.id);
                                } else {
                                  onUpdateCartQty(product.id, nextQty);
                                }
                              }}
                              className="px-2 py-1 hover:bg-emerald-100 text-xs font-bold transition cursor-pointer"
                              title="Decrease"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenReviewsModal(product)}
                              className="px-1.5 text-xs font-black cursor-pointer hover:underline"
                              title="Tap to select bulk kg or units"
                            >
                              {inCart.quantity}{pType === 'loose' ? 'kg' : ''}
                            </button>
                            <button
                              onClick={() => {
                                const nextQty = Math.round((inCart.quantity + stepQty) * 100) / 100;
                                if (product.max_order_qty && nextQty > product.max_order_qty) {
                                  showCartNotice(`Max ${product.max_order_qty} allowed per order for ${product.name}.`);
                                } else if (nextQty <= product.stock) {
                                  onUpdateCartQty(product.id, nextQty);
                                } else {
                                  showCartNotice(`Only ${product.stock} ${pType === 'loose' ? 'kg' : 'units'} available in stock.`);
                                }
                              }}
                              className="px-2 py-1 hover:bg-emerald-100 text-xs font-bold transition cursor-pointer"
                              title="Increase"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              if (minQty > product.stock) {
                                showCartNotice(`Insufficient stock for minimum order qty (${minQty}).`);
                                return;
                              }
                              onAddToCart(product, minQty);
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* ======================================================== */}
      {/* STORE FOOTER */}
      {/* ======================================================== */}
      <footer className="bg-white border-t border-gray-200 mt-16 pt-10 pb-20 text-gray-600">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8 mb-8 text-xs">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="bg-emerald-600 text-white p-1.5 rounded-xl">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <span className="font-black text-gray-900 text-sm">S Kirana</span>
              </div>
              <p className="text-gray-500 leading-relaxed">
                Your trusted dark-store grocery partner delivering fresh staples, produce, dairy, and household essentials right to your door.
              </p>
              <div className="text-emerald-800 font-semibold flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                <span>{deliverySettings?.warehouse_address || 'S Kirana Central Warehouse'}</span>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-gray-900 mb-3 uppercase tracking-wider text-[11px]">Delivery &amp; Pricing</h4>
              <ul className="space-y-2 text-gray-500">
                <li>• Immediate Express &amp; Scheduled Delivery Slots</li>
                <li>• Distance-based fee calculated from S Kirana store</li>
                <li>• Bulk wholesale quantity slab pricing on staples</li>
                <li>• Cash on Delivery (COD) with 4-digit Delivery OTP</li>
              </ul>
            </div>

            <div>
              <h4 className="font-bold text-gray-900 mb-3 uppercase tracking-wider text-[11px]">Support &amp; Helpline</h4>
              <ul className="space-y-2 text-gray-500">
                <li>
                  • Helpline:{' '}
                  <a href={`tel:${supportPhone}`} className="text-emerald-700 hover:underline font-semibold">
                    {supportPhone}
                  </a>
                </li>
                <li>
                  • Email:{' '}
                  <a href={`mailto:${supportEmail}`} className="text-emerald-700 hover:underline font-semibold break-all">
                    {supportEmail}
                  </a>
                </li>
                <li>• Direct issue reporting inside your Profile</li>
                <li>• Instant stock restoration on cancelled orders</li>
              </ul>
            </div>

            <div>
              <h4 className="font-bold text-gray-900 mb-3 uppercase tracking-wider text-[11px]">Quality Promise</h4>
              <p className="text-gray-500 mb-3 leading-relaxed">
                Every S Kirana order is packed fresh from our inventory, sealed, and verified at your doorstep via 4-digit OTP.
              </p>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-800 rounded-xl font-bold text-xs border border-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>S Kirana Quality Verified</span>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-gray-100 text-center text-[11px] text-gray-400 flex flex-col sm:flex-row items-center justify-between gap-2">
            <span>© {new Date().getFullYear()} S Kirana • All Rights Reserved</span>
            <span>Fresh Grocery Dark-Store Delivery</span>
          </div>
        </div>
      </footer>

      {/* ======================================================== */}
      {/* FLOATING CART BAR */}
      {/* ======================================================== */}
      {cart.length > 0 && !isCartOpen && (
        <div className="fixed bottom-16 md:bottom-4 left-4 right-4 max-w-lg mx-auto z-40 animate-in slide-in-from-bottom duration-300">
          <div
            onClick={() => {
              if (onOpenCart) onOpenCart();
            }}
            className="bg-emerald-700 hover:bg-emerald-800 text-white rounded-2xl p-3.5 shadow-2xl flex items-center justify-between gap-3 cursor-pointer border border-emerald-600"
          >
            <div className="flex items-center gap-3">
              <div className="bg-emerald-800 p-2 rounded-xl text-white">
                <ShoppingCart className="w-5 h-5" />
              </div>
              <div>
                <div className="font-black text-sm">
                  {cartItemCount} {cartItemCount === 1 ? 'item' : 'items'} • ₹{totalAmount}
                </div>
                <div className="text-[10px] text-emerald-200">
                  {deliveryQuote
                    ? !deliveryQuote.deliverable
                      ? `Out of delivery range (${formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`})`
                      : `Delivery: ₹${deliveryQuote.delivery_fee} (${formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`}) • Cash on Delivery`
                    : 'S Kirana Delivery • Cash on Delivery'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 text-xs font-black bg-white text-emerald-900 px-3.5 py-2 rounded-xl shadow-xs">
              <span>View Cart</span>
              <ArrowRight className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MOBILE STICKY BOTTOM NAVIGATION BAR */}
      {/* ======================================================== */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-gray-200 pt-1.5 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]">
        <div className="grid grid-cols-5 gap-0.5 text-center">
          <button
            onClick={() => {
              setActiveNav('home');
              setSelectedCategory('all');
              setSearchQuery('');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`flex flex-col items-center py-1 transition cursor-pointer ${
              activeNav === 'home' ? 'text-emerald-700 font-bold' : 'text-gray-500'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[9px] sm:text-[10px] mt-0.5 truncate max-w-full">Home</span>
          </button>

          <button
            onClick={() => {
              setActiveNav('categories');
              const el = document.getElementById('categories-section');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
              else window.scrollTo({ top: 200, behavior: 'smooth' });
            }}
            className={`flex flex-col items-center py-1 transition cursor-pointer ${
              activeNav === 'categories' ? 'text-emerald-700 font-bold' : 'text-gray-500'
            }`}
          >
            <Grid className="w-5 h-5" />
            <span className="text-[9px] sm:text-[10px] mt-0.5 truncate max-w-full">Categories</span>
          </button>

          <button
            onClick={() => {
              setActiveNav('favorites');
              if (!currentUser) onOpenAuth();
              else if (onOpenFavorites) onOpenFavorites();
            }}
            className={`flex flex-col items-center py-1 transition cursor-pointer relative ${
              activeNav === 'favorites' ? 'text-emerald-700 font-bold' : 'text-gray-500'
            }`}
          >
            <Heart className="w-5 h-5" />
            {favorites.length > 0 && (
              <span className="absolute top-0 right-2 sm:right-4 bg-red-600 text-white text-[9px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center">
                {favorites.length}
              </span>
            )}
            <span className="text-[9px] sm:text-[10px] mt-0.5 truncate max-w-full">Favorites</span>
          </button>

          <button
            onClick={() => {
              setActiveNav('orders');
              if (!currentUser) onOpenAuth();
              else if (onOpenOrders) onOpenOrders();
            }}
            className={`flex flex-col items-center py-1 transition cursor-pointer relative ${
              activeNav === 'orders' ? 'text-emerald-700 font-bold' : 'text-gray-500'
            }`}
          >
            <Package className="w-5 h-5" />
            <span className="text-[9px] sm:text-[10px] mt-0.5 truncate max-w-full">My Orders</span>
          </button>

          <button
            onClick={() => {
              setActiveNav('profile');
              if (!currentUser) onOpenAuth();
              else setIsProfileOpen(true);
            }}
            className={`flex flex-col items-center py-1 transition cursor-pointer ${
              activeNav === 'profile' ? 'text-emerald-700 font-bold' : 'text-gray-500'
            }`}
          >
            <UserIcon className="w-5 h-5" />
            <span className="text-[9px] sm:text-[10px] mt-0.5 truncate max-w-full">Profile</span>
          </button>
        </div>
      </nav>

      {/* ======================================================== */}
      {/* CUSTOMER PROFILE MODAL */}
      {/* ======================================================== */}
      {isProfileOpen && currentUser && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full space-y-4 shadow-2xl border border-gray-100 max-h-[90vh] overflow-y-auto my-4">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-gray-900 text-base">My S Kirana Account</h3>
              <button
                onClick={() => setIsProfileOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-emerald-50 rounded-2xl flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white font-black text-lg flex items-center justify-center shrink-0">
                {(currentUser.name || 'U').charAt(0)}
              </div>
              <div className="min-w-0">
                <div className="font-extrabold text-gray-900 truncate">{currentUser.name}</div>
                <div className="text-xs text-emerald-800 font-semibold">{currentUser.phone}</div>
                <span className="text-[10px] bg-emerald-200 text-emerald-900 font-bold px-1.5 py-0.2 rounded">
                  S Kirana Customer
                </span>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-3 bg-gray-50 rounded-xl space-y-1.5 border border-gray-100">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase text-gray-400">Saved Delivery Address</span>
                  <button
                    onClick={() => setIsEditingAddress(!isEditingAddress)}
                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    {isEditingAddress ? 'Cancel' : 'Edit'}
                  </button>
                </div>

                {isEditingAddress ? (
                  <form onSubmit={handleSaveProfile} className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={handleDetectCustomerLocation}
                      disabled={locatingCustomer}
                      className="w-full py-1.5 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {locatingCustomer ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Crosshair className="w-3.5 h-3.5" />
                      )}
                      <span>{locatingCustomer ? 'Detecting GPS & Address...' : 'Use Current Location (Auto-Fill)'}</span>
                    </button>

                    {reverseGeocodeFailed && (
                      <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] text-amber-900">
                        Automatic street lookup failed for your GPS coordinates. Please enter your address manually below.
                      </div>
                    )}

                    <div>
                      <label className="block text-[10px] font-bold text-gray-500">Full Name</label>
                      <input
                        type="text"
                        value={customerName}
                        onChange={e => setCustomerName(e.target.value)}
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-xs font-semibold"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">House / Flat No.</label>
                        <input
                          type="text"
                          value={addrHouseNumber}
                          onChange={e => updateStructuredField('house_number', e.target.value)}
                          placeholder="Flat / House No."
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">PIN Code</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={addrPincode}
                          onChange={e => updateStructuredField('pincode', e.target.value)}
                          placeholder="6-digit PIN"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-500">Building / Street</label>
                      <input
                        type="text"
                        value={addrStreet}
                        onChange={e => updateStructuredField('street', e.target.value)}
                        placeholder="Building name or street"
                        className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">Area / Locality</label>
                        <input
                          type="text"
                          value={addrLocality}
                          onChange={e => updateStructuredField('locality', e.target.value)}
                          placeholder="Area / Colony"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">Landmark (Optional)</label>
                        <input
                          type="text"
                          value={landmark}
                          onChange={e => updateStructuredField('landmark', e.target.value)}
                          placeholder="Near Chowk / Temple"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">Village / City</label>
                        <input
                          type="text"
                          value={addrCity}
                          onChange={e => updateStructuredField('city', e.target.value)}
                          placeholder="City / Town / Village"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">District</label>
                        <input
                          type="text"
                          value={addrDistrict}
                          onChange={e => updateStructuredField('district', e.target.value)}
                          placeholder="District"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">State</label>
                        <input
                          type="text"
                          value={addrState}
                          onChange={e => updateStructuredField('state', e.target.value)}
                          placeholder="State"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500">Country</label>
                        <input
                          type="text"
                          value={addrCountry}
                          onChange={e => updateStructuredField('country', e.target.value)}
                          placeholder="Country"
                          className="w-full p-1.5 bg-white border border-gray-200 rounded-lg text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-500">Full Delivery Address</label>
                      <textarea
                        rows={2}
                        value={deliveryAddress}
                        onChange={e => setDeliveryAddress(e.target.value)}
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-xs"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={profileSaving}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs shadow-xs cursor-pointer"
                    >
                      {profileSaving ? 'Saving...' : 'Save Updated Address'}
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="text-gray-800 font-medium">{currentUser.address || 'No saved address yet'}</div>
                    {currentUser.landmark && (
                      <div className="text-[11px] text-gray-500">Landmark: {currentUser.landmark}</div>
                    )}
                    {currentUser.pincode && (
                      <div className="text-[11px] text-emerald-700 font-bold">Pincode: {currentUser.pincode}</div>
                    )}
                  </>
                )}
                {profileMessage && (
                  <div className="text-[11px] font-bold text-emerald-800 mt-1">{profileMessage}</div>
                )}
              </div>

              <button
                onClick={() => {
                  setIsProfileOpen(false);
                  if (onOpenOrders) onOpenOrders();
                }}
                className="w-full text-left p-3 hover:bg-gray-50 rounded-xl flex items-center justify-between border border-gray-100 font-bold text-gray-800 cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-emerald-600" />
                  <span>View Order History &amp; Delivery OTP</span>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-400" />
              </button>

              <div className="border border-gray-100 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowComplaintForm(!showComplaintForm)}
                  className="w-full text-left p-3 hover:bg-gray-50 flex items-center justify-between font-bold text-gray-800 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-amber-600" />
                    <span>Report a Problem / Help ({complaints.length})</span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-gray-400 transition ${showComplaintForm ? 'rotate-180' : ''}`} />
                </button>

                {showComplaintForm && (
                  <div className="p-3 bg-gray-50 border-t border-gray-100 space-y-2.5">
                    <div className="bg-white p-2.5 rounded-lg border border-gray-200 text-[11px] space-y-1">
                      <div className="font-bold text-gray-800">Direct S Kirana Support</div>
                      <div className="text-gray-600">
                        Helpline:{' '}
                        <a href={`tel:${supportPhone}`} className="text-emerald-700 font-semibold hover:underline">
                          {supportPhone}
                        </a>
                      </div>
                      <div className="text-gray-600">
                        Email:{' '}
                        <a href={`mailto:${supportEmail}`} className="text-emerald-700 font-semibold hover:underline break-all">
                          {supportEmail}
                        </a>
                      </div>
                    </div>

                    <form onSubmit={handleSubmitComplaint} className="space-y-2">
                      <input
                        type="text"
                        required
                        value={complaintSubject}
                        onChange={e => setComplaintSubject(e.target.value)}
                        placeholder="Issue subject (e.g. Missing item / Delivery delay)"
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-xs"
                      />
                      <textarea
                        rows={2}
                        required
                        value={complaintDescription}
                        onChange={e => setComplaintDescription(e.target.value)}
                        placeholder="Describe your issue..."
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-xs"
                      />
                      {complaintMsg && (
                        <div className={`text-[11px] font-bold ${complaintMsg.type === 'success' ? 'text-emerald-700' : 'text-red-600'}`}>
                          {complaintMsg.text}
                        </div>
                      )}
                      <button
                        type="submit"
                        disabled={complaintSubmitting}
                        className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {complaintSubmitting ? 'Submitting...' : 'Submit Report to Admin'}
                      </button>
                    </form>

                    {complaints.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-gray-200 max-h-32 overflow-y-auto">
                        <div className="text-[10px] font-bold uppercase text-gray-400">Your Reports</div>
                        {complaints.map(c => (
                          <div key={c.id} className="bg-white p-2 rounded-lg border border-gray-200 text-[11px]">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-gray-900 truncate">{c.subject}</span>
                              <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase shrink-0 ${
                                c.status === 'resolved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : c.status === 'in_review'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}>
                                {c.status.replace('_', ' ')}
                              </span>
                            </div>
                            {c.admin_notes && (
                              <div className="text-[10px] text-emerald-700 mt-1">Admin Note: {c.admin_notes}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="p-3 bg-gray-50 rounded-xl border border-gray-100 space-y-1 text-[11px]">
                <div className="text-[10px] font-bold uppercase text-gray-400">Customer Support Contact</div>
                <div className="text-gray-700">
                  Helpline:{' '}
                  <a href={`tel:${supportPhone}`} className="text-emerald-700 font-bold hover:underline">
                    {supportPhone}
                  </a>
                </div>
                <div className="text-gray-700">
                  Email:{' '}
                  <a href={`mailto:${supportEmail}`} className="text-emerald-700 font-bold hover:underline break-all">
                    {supportEmail}
                  </a>
                </div>
              </div>

              <div className="pt-1">
                <PWAInstallButton variant="full" />
              </div>
            </div>

            {onLogout && (
              <button
                onClick={() => {
                  setIsProfileOpen(false);
                  onLogout();
                }}
                className="w-full py-2.5 bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Log Out</span>
              </button>
            )}
          </div>
        </div>
      )}

      {cartNotice && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2 max-w-[90vw]">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{cartNotice}</span>
        </div>
      )}

      {/* ======================================================== */}
      {/* PRODUCT DETAILS, QUANTITY SLABS & REVIEWS MODAL */}
      {/* ======================================================== */}
      {selectedProduct && (() => {
        const pType = normalizeProductType(selectedProduct.product_type, selectedProduct.unit);
        const unitSuffix = pType === 'loose' ? 'kg' : 'units';
        const slabs = normalizeProductPriceSlabs(selectedProduct.pricing_slabs, pType === 'loose' ? 'kg' : '');
        const resolved = resolveProductQuantityPricing(selectedProduct, detailQty);
        const existingInCart = cart.find(i => i.product.id === selectedProduct.id);
        const stepSize = pType === 'loose' ? 0.5 : 1;
        const isSelectedUnavailable =
          selectedProduct.is_active === false || Number(selectedProduct.stock) <= 0;
        const detailImgKey = `prod-${selectedProduct.id}-${selectedProduct.image_url || ''}`;
        const hasDetailImg = Boolean(selectedProduct.image_url && !brokenImages[detailImgKey]);

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-gray-100 space-y-4 my-6 max-h-[92vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {hasDetailImg ? (
                    <img
                      src={selectedProduct.image_url}
                      alt={selectedProduct.name}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenImages(prev => ({ ...prev, [detailImgKey]: true }))}
                      className="w-16 h-16 rounded-2xl object-cover border border-gray-200 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-gray-100 border border-gray-200 shrink-0 flex items-center justify-center text-gray-400">
                      <Package className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    {selectedProduct.brand && (
                      <div className="text-[10px] font-extrabold uppercase tracking-wide text-emerald-700">
                        {selectedProduct.brand}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-extrabold text-gray-900 text-base leading-snug">
                        {selectedProduct.name}
                      </h3>
                      <span className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                        pType === 'loose' ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700'
                      }`}>
                        {pType === 'loose' ? 'Loose Weight' : 'Packaged'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs mt-1">
                      <span className="font-bold text-emerald-700">Regular: ₹{selectedProduct.price}</span>
                      {Number(selectedProduct.mrp) > Number(selectedProduct.price) && (
                        <span className="text-gray-400 line-through text-[11px]">
                          ₹{selectedProduct.mrp}
                        </span>
                      )}
                      <span className="text-gray-500">• {selectedProduct.unit}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        !isSelectedUnavailable ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'
                      }`}>
                        {!isSelectedUnavailable ? `${selectedProduct.stock} ${unitSuffix} in stock` : 'Unavailable'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedProduct(null)}
                  className="text-gray-400 hover:text-gray-600 p-1 shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {selectedProduct.description && (
                <p className="text-xs text-gray-600 bg-gray-50 p-3 rounded-2xl leading-relaxed">
                  {selectedProduct.description}
                </p>
              )}

              {slabs.length > 0 && (
                <div className="bg-emerald-50/50 border border-emerald-200 rounded-2xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-xs text-emerald-950 flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Quantity-Based Bulk Price Slabs</span>
                    </span>
                    <span className="text-[10px] text-emerald-700 font-semibold">Tap a slab to select</span>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5">
                    {slabs.map((slab, sIdx) => {
                      const isActiveSlab =
                        resolved.applied_slab?.min_qty === slab.min_qty &&
                        resolved.applied_slab?.max_qty === slab.max_qty;
                      const regPrice = Number(selectedProduct.price) || 0;
                      const unitSave = Math.round((regPrice - slab.price_per_unit) * 100) / 100;

                      return (
                        <button
                          type="button"
                          key={slab.id || `slab-opt-${sIdx}`}
                          onClick={() => {
                            setDetailQty(slab.min_qty);
                            setDetailQtyInput(String(slab.min_qty));
                          }}
                          className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                            isActiveSlab
                              ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                              : 'bg-white text-gray-800 border-gray-200 hover:border-emerald-400'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className={`font-extrabold text-xs ${isActiveSlab ? 'text-white' : 'text-gray-900'}`}>
                              {formatSlabRangeLabel(slab, unitSuffix)}
                            </span>
                            {isActiveSlab && (
                              <span className="text-[9px] bg-white/20 text-white font-bold px-1.5 py-0.5 rounded-full">
                                Applied
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {unitSave > 0 && (
                              <span className={`text-[10px] font-bold ${isActiveSlab ? 'text-emerald-100' : 'text-emerald-700'}`}>
                                Save ₹{unitSave}/{pType === 'loose' ? 'kg' : 'u'}
                              </span>
                            )}
                            <span className={`font-black text-xs sm:text-sm ${isActiveSlab ? 'text-white' : 'text-emerald-800'}`}>
                              ₹{slab.price_per_unit}/{pType === 'loose' ? 'kg' : 'unit'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-xs text-gray-900">
                      Select Quantity ({pType === 'loose' ? 'in kg / L' : 'in units'})
                    </div>
                    {(selectedProduct.min_order_qty || selectedProduct.max_order_qty) && (
                      <div className="text-[10px] text-gray-500">
                        Min: {selectedProduct.min_order_qty || 1} {unitSuffix}
                        {selectedProduct.max_order_qty ? ` • Max: ${selectedProduct.max_order_qty} ${unitSuffix}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center bg-white border border-gray-300 rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.max(0.1, Math.round((detailQty - stepSize) * 100) / 100);
                        setDetailQty(next);
                        setDetailQtyInput(String(next));
                      }}
                      className="px-3 py-2 hover:bg-gray-100 font-bold text-gray-700 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={pType === 'loose' ? '0.1' : '1'}
                      step={pType === 'loose' ? '0.5' : '1'}
                      value={detailQtyInput}
                      onChange={e => {
                        setDetailQtyInput(e.target.value);
                        const num = Number(e.target.value);
                        if (Number.isFinite(num) && num > 0) {
                          setDetailQty(Math.round(num * 100) / 100);
                        }
                      }}
                      className="w-16 text-center font-black text-sm text-gray-900 outline-hidden py-1.5"
                    />
                    <span className="pr-2 text-[11px] font-bold text-gray-500">
                      {pType === 'loose' ? 'kg' : 'u'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.round((detailQty + stepSize) * 100) / 100;
                        setDetailQty(next);
                        setDetailQtyInput(String(next));
                      }}
                      className="px-3 py-2 hover:bg-gray-100 font-bold text-gray-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-gray-200 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-gray-600">
                    <span>Applied Rate ({resolved.applied_slab_label || 'Regular Price'}):</span>
                    <div className="flex items-center gap-1.5">
                      {resolved.applied_unit_price < resolved.regular_unit_price && (
                        <span className="text-[11px] text-gray-400 line-through">
                          ₹{resolved.regular_unit_price}
                        </span>
                      )}
                      <span className="font-black text-emerald-800">
                        ₹{resolved.applied_unit_price}/{pType === 'loose' ? 'kg' : 'unit'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between font-black text-sm text-gray-900 pt-1 border-t border-gray-100">
                    <span>Final Applicable Price ({resolved.quantity} {unitSuffix}):</span>
                    <div className="flex items-center gap-2">
                      {resolved.savings > 0 && (
                        <span className="text-xs text-gray-400 line-through font-semibold">
                          ₹{resolved.regular_total}
                        </span>
                      )}
                      <span className="text-emerald-700 text-base">₹{resolved.line_total}</span>
                    </div>
                  </div>

                  {resolved.savings > 0 && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold flex items-center justify-between">
                      <span>You save vs regular price:</span>
                      <span>₹{resolved.savings} ({resolved.savings_percent}% OFF)</span>
                    </div>
                  )}

                  {resolved.next_slab_hint && resolved.valid && (
                    <div className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                      💡 {resolved.next_slab_hint}
                    </div>
                  )}

                  {!resolved.valid && resolved.error && (
                    <div className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{resolved.error}</span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isSelectedUnavailable || !resolved.valid}
                  onClick={() => {
                    if (isSelectedUnavailable || !resolved.valid) return;
                    if (existingInCart) {
                      onUpdateCartQty(selectedProduct.id, resolved.quantity);
                      showCartNotice(`Updated ${selectedProduct.name} quantity to ${resolved.quantity} ${unitSuffix}`);
                    } else {
                      onAddToCart(selectedProduct, resolved.quantity);
                      showCartNotice(`Added ${resolved.quantity} ${unitSuffix} of ${selectedProduct.name} to cart`);
                    }
                    setSelectedProduct(null);
                  }}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>
                    {isSelectedUnavailable
                      ? 'Product Currently Unavailable'
                      : existingInCart
                      ? `Update Cart Qty (${resolved.quantity} ${unitSuffix}) • ₹${resolved.line_total}`
                      : `Add ${resolved.quantity} ${unitSuffix} to Cart • ₹${resolved.line_total}`}
                  </span>
                </button>
              </div>

              {/* Customer Reviews */}
              <div className="space-y-3 pt-2 border-t border-gray-100">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-xs text-gray-900">Customer Ratings & Reviews</h4>
                  <div className="flex items-center gap-1 text-amber-500 font-bold text-xs">
                    <Star className="w-4 h-4 fill-amber-400" />
                    <span>
                      {(selectedProduct.review_count || 0) > 0 && Number(selectedProduct.average_rating) > 0
                        ? Number(selectedProduct.average_rating).toFixed(1)
                        : 'New'}
                    </span>
                    <span className="text-gray-400 font-normal">({selectedProduct.review_count || 0})</span>
                  </div>
                </div>

                <div className="max-h-44 overflow-y-auto divide-y divide-gray-100 text-xs">
                  {reviewsLoading ? (
                    <div className="p-4 text-center text-gray-400 text-xs">Loading reviews...</div>
                  ) : productReviews.length === 0 ? (
                    <div className="p-4 text-center text-gray-400 text-xs">
                      No reviews yet. Be the first to rate this product!
                    </div>
                  ) : (
                    productReviews.map((rev, idx) => (
                      <div key={rev.id || `rev-${idx}`} className="py-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-gray-900">{rev.customer_name}</span>
                          <div className="flex items-center text-amber-400">
                            {Array.from({ length: 5 }).map((_, starIdx) => (
                              <Star
                                key={`star-${starIdx}`}
                                className={`w-3 h-3 ${
                                  starIdx < rev.rating ? 'fill-amber-400' : 'text-gray-200'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                        <p className="text-gray-600 mt-1 text-[11px] leading-relaxed">{rev.review_text}</p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSubmitReview} className="bg-gray-50 p-3 rounded-2xl space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800 text-[11px]">Rate this product:</span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map(st => (
                        <button
                          type="button"
                          key={`rating-star-${st}`}
                          onClick={() => setNewRating(st)}
                          className="cursor-pointer"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              st <= newRating ? 'text-amber-400 fill-amber-400' : 'text-gray-300'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    required
                    value={newReviewText}
                    onChange={e => setNewReviewText(e.target.value)}
                    placeholder="Share your experience (taste, freshness, packaging)..."
                    className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                  />

                  {reviewMessage && (
                    <div className="text-[11px] text-emerald-700 font-semibold">{reviewMessage}</div>
                  )}

                  <button
                    type="submit"
                    disabled={reviewSubmitting}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
                  >
                    {reviewSubmitting ? 'Submitting...' : 'Post Verified Review'}
                  </button>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ======================================================== */}
      {/* CART & CHECKOUT DRAWER */}
      {/* ======================================================== */}
      {isCartOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between bg-emerald-50 shrink-0">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald-700" />
                <h3 className="font-extrabold text-gray-900 text-base">S Kirana Cart</h3>
                <span className="bg-emerald-200 text-emerald-900 text-xs font-bold px-2 py-0.5 rounded-full">
                  {cartItemCount}
                </span>
              </div>
              <button
                onClick={onCloseCart}
                className="text-gray-500 hover:text-gray-700 p-1 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {cart.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3">
                  <ShoppingBag className="w-16 h-16 text-gray-300" />
                  <div className="font-bold text-gray-900 text-base">Your Cart is Empty</div>
                  <p className="text-xs text-gray-500">
                    Add daily essentials, vegetables, fruits, and dairy from S Kirana.
                  </p>
                  <button
                    onClick={onCloseCart}
                    className="mt-2 bg-emerald-600 text-white font-bold px-5 py-2 rounded-xl text-xs hover:bg-emerald-700 transition cursor-pointer"
                  >
                    Start Shopping
                  </button>
                </div>
              ) : (
                <>
                  {priceChangedItems.length > 0 && (
                    <div className="mx-4 mt-3 bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs space-y-1">
                      <div className="font-extrabold text-amber-900 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Live Price Updated</span>
                      </div>
                      <p className="text-[11px] text-amber-800 leading-snug">
                        Updated store pricing for {priceChangedItems.length} item{priceChangedItems.length > 1 ? 's' : ''}:
                      </p>
                      <ul className="text-[11px] text-amber-900 font-semibold space-y-0.5 pl-1">
                        {priceChangedItems.map(pc => (
                          <li key={pc.product_id}>
                            • {pc.name}: <span className="line-through text-amber-700">₹{pc.old_unit_price}</span> → <span className="font-black">₹{pc.new_unit_price}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Cart Items */}
                  <div className="p-4 divide-y divide-gray-100">
                    {cart.map((item, idx) => {
                      const pType = normalizeProductType(item.product.product_type, item.product.unit);
                      const qItem = cartQuoteMap[item.product.id] || resolveProductQuantityPricing(item.product, item.quantity);
                      const stepSize = pType === 'loose' && (item.product.min_order_qty || 1) < 1 ? 0.5 : 1;
                      const minOrderQty = Math.max(Number(item.product.min_order_qty) || (pType === 'loose' ? 0.5 : 1), 0.1);
                      const maxOrderLimit = item.product.max_order_qty ? Math.min(qItem.stock, Number(item.product.max_order_qty)) : qItem.stock;
                      const isAtMaxStock = maxOrderLimit > 0 && item.quantity >= maxOrderLimit;
                      const snapshotPricing = resolveProductQuantityPricing(item.product, item.quantity);
                      const hasItemPriceShift = qItem.valid && Math.abs(qItem.applied_unit_price - snapshotPricing.applied_unit_price) > 0.009;
                      const cartImgKey = `prod-${item.product.id}-${item.product.image_url || ''}`;

                      return (
                        <div key={item.product?.id || `cart-${idx}`} className="py-3 space-y-1.5 text-xs">
                          <div className="flex items-start gap-3">
                            {item.product.image_url && !brokenImages[cartImgKey] ? (
                              <img
                                src={item.product.image_url}
                                alt={item.product.name}
                                referrerPolicy="no-referrer"
                                onError={() => setBrokenImages(prev => ({ ...prev, [cartImgKey]: true }))}
                                className="w-12 h-12 object-cover rounded-xl border border-gray-200 shrink-0"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-xl bg-gray-100 border border-gray-200 shrink-0 flex items-center justify-center text-gray-400">
                                <Package className="w-5 h-5" />
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="font-bold text-gray-900 truncate">{item.product.name}</div>
                              <div className="text-gray-500 text-[11px] flex items-center gap-1.5 flex-wrap">
                                <span>{item.product.unit}</span>
                                {qItem.applied_slab_label && (
                                  <span className="bg-emerald-100 text-emerald-800 text-[9px] font-extrabold px-1.5 py-0.2 rounded">
                                    Slab: {qItem.applied_slab_label}
                                  </span>
                                )}
                                {hasItemPriceShift && (
                                  <span className="bg-amber-100 text-amber-800 text-[9px] font-extrabold px-1.5 py-0.2 rounded">
                                    Price updated
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                {hasItemPriceShift && (
                                  <span className="text-[10px] text-amber-700 line-through">
                                    ₹{snapshotPricing.applied_unit_price}
                                  </span>
                                )}
                                <span className="font-extrabold text-emerald-700">
                                  ₹{qItem.applied_unit_price} × {item.quantity}{pType === 'loose' ? 'kg' : ''} = ₹{qItem.line_total}
                                </span>
                                {qItem.savings > 0 && (
                                  <>
                                    <span className="text-[10px] text-gray-400 line-through">
                                      ₹{qItem.regular_total}
                                    </span>
                                    <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded">
                                      Saved ₹{qItem.savings}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center bg-gray-100 rounded-xl overflow-hidden font-bold shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextQty = Math.round((item.quantity - stepSize) * 100) / 100;
                                  if (nextQty < minOrderQty && item.quantity <= minOrderQty) {
                                    onRemoveFromCart(item.product.id);
                                  } else {
                                    onUpdateCartQty(item.product.id, Math.max(minOrderQty, nextQty));
                                  }
                                }}
                                className="px-2 py-1.5 hover:bg-gray-200 transition cursor-pointer"
                                title="Decrease quantity"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min={pType === 'loose' ? '0.1' : '1'}
                                step={pType === 'loose' ? '0.5' : '1'}
                                value={item.quantity}
                                onChange={e => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v > 0) {
                                    if (maxOrderLimit > 0 && v > maxOrderLimit) {
                                      showCartNotice(`Maximum ${maxOrderLimit} available for ${item.product.name}.`);
                                      onUpdateCartQty(item.product.id, maxOrderLimit);
                                    } else {
                                      onUpdateCartQty(item.product.id, v);
                                    }
                                  }
                                }}
                                aria-label={`Quantity for ${item.product.name}`}
                                className="w-11 text-center bg-transparent text-xs font-black outline-hidden"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (isAtMaxStock) {
                                    showCartNotice(`Only ${maxOrderLimit} available for ${item.product.name}.`);
                                    return;
                                  }
                                  const nextQty = Math.round((item.quantity + stepSize) * 100) / 100;
                                  onUpdateCartQty(item.product.id, maxOrderLimit > 0 ? Math.min(nextQty, maxOrderLimit) : nextQty);
                                }}
                                disabled={qItem.stock <= 0}
                                className={`px-2 py-1.5 transition cursor-pointer ${
                                  isAtMaxStock || qItem.stock <= 0 ? 'opacity-40 cursor-not-allowed' : 'hover:bg-gray-200'
                                }`}
                                title="Increase quantity"
                              >
                                +
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => onRemoveFromCart(item.product.id)}
                              className="text-gray-400 hover:text-red-500 p-1 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {qItem.next_slab_hint && qItem.valid && (
                            <div className="text-[10px] text-amber-800 bg-amber-50/70 px-2.5 py-1 rounded-lg font-semibold">
                              💡 {qItem.next_slab_hint}
                            </div>
                          )}

                          {!qItem.valid && qItem.error && (
                            <div className="text-[10px] text-red-700 bg-red-50 border border-red-200 px-2.5 py-1.5 rounded-lg font-bold flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1 min-w-0">
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span>{qItem.error}</span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {qItem.stock > 0 && item.quantity > qItem.stock && (
                                  <button
                                    type="button"
                                    onClick={() => onUpdateCartQty(item.product.id, qItem.stock)}
                                    className="px-2 py-0.5 bg-white border border-red-300 text-red-700 rounded-md hover:bg-red-100 cursor-pointer"
                                  >
                                    Set Max ({qItem.stock})
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onRemoveFromCart(item.product.id)}
                                  className="px-2 py-0.5 bg-red-600 text-white rounded-md hover:bg-red-700 cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Checkout Form Section */}
                  <div className="border-t border-gray-200 p-4 bg-gray-50 space-y-3">
                    {/* Delivery Timing */}
                    <div className="space-y-1.5 text-xs">
                      <div className="font-bold text-gray-900 text-[11px]">Select Delivery Timing:</div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDeliveryType('immediate')}
                          className={`p-2 rounded-xl text-left border text-xs font-bold transition cursor-pointer ${
                            deliveryType === 'immediate'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white text-gray-700 border-gray-200'
                          }`}
                        >
                          ⚡ Immediate (30-45m)
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeliveryType('scheduled')}
                          className={`p-2 rounded-xl text-left border text-xs font-bold transition cursor-pointer ${
                            deliveryType === 'scheduled'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white text-gray-700 border-gray-200'
                          }`}
                        >
                          📅 Schedule a Slot
                        </button>
                      </div>

                      {deliveryType === 'scheduled' && (
                        <div className="space-y-1.5 pt-1">
                          <select
                            value={scheduledDate}
                            onChange={e => setScheduledDate(e.target.value)}
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold"
                          >
                            {next7Days.map(d => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>

                          <select
                            value={scheduledSlot}
                            onChange={e => setScheduledSlot(e.target.value)}
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold"
                          >
                            {availableSlotOptions.map(s => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Interactive OpenStreetMap Pin Picker */}
                    <div
                      className={`bg-white rounded-2xl p-3 space-y-2 shadow-xs border ${
                        hasUserMovedPin ? 'border-emerald-200' : 'border-amber-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <MapPin
                            className={`w-4 h-4 shrink-0 ${
                              hasUserMovedPin ? 'text-emerald-600' : 'text-amber-600'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-extrabold text-gray-900 text-xs">
                                Delivery Location (OpenStreetMap)
                              </span>
                              {!hasUserMovedPin && (
                                <span className="text-[9px] font-extrabold bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded-full">
                                  Required
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-gray-500 truncate">
                              {!hasUserMovedPin
                                ? 'Search area/landmark, Use Current Location, or tap map pin'
                                : quoteLoading
                                ? 'Calculating road distance & delivery fee...'
                                : deliveryQuote
                                ? `${formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`} from S Kirana • ${
                                    !deliveryQuote.deliverable
                                      ? 'Outside Zone'
                                      : `₹${deliveryQuote.delivery_fee} Delivery`
                                  }`
                                : `${customerLat.toFixed(4)}, ${customerLng.toFixed(4)}`}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowMapPicker(!showMapPicker)}
                          className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 px-2 py-1 rounded-lg bg-emerald-50 shrink-0 cursor-pointer"
                        >
                          {showMapPicker ? 'Hide Map' : 'Adjust Pin'}
                        </button>
                      </div>

                      {showMapPicker && (
                        <OsmMapPicker
                          lat={hasUserMovedPin && customerLat !== 0 ? customerLat : warehouseCenterLat}
                          lng={hasUserMovedPin && customerLng !== 0 ? customerLng : warehouseCenterLng}
                          warehouseLat={deliverySettings?.warehouse_lat}
                          warehouseLng={deliverySettings?.warehouse_lng}
                          warehouseLabel="S Kirana Store"
                          pinLabel="Delivery Pin"
                          pinColor="emerald"
                          heightClass="h-44"
                          isLocationConfirmed={hasUserMovedPin}
                          onChange={(newLat, newLng, displayAddress, meta) => {
                            setHasUserMovedPin(true);
                            setCustomerLat(newLat);
                            setCustomerLng(newLng);
                            setLocationStatus(meta?.source === 'gps' ? 'gps_detected' : 'manual');
                            setCheckoutError(null);
                            if (meta?.reversePending) {
                              setReverseLookupPending(true);
                              setReverseGeocodeFailed(false);
                              return;
                            }
                            setReverseLookupPending(false);
                            applyResolvedLocationToForm(displayAddress, meta, { lat: newLat, lng: newLng });
                          }}
                        />
                      )}
                    </div>

                    {/* Saved Delivery Addresses */}
                    {currentUser && (
                      <div className="bg-white rounded-2xl p-3 border border-gray-200 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                            <Home className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Saved Delivery Addresses</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSavedAddressId('new');
                              setAddressSaveNotice(null);
                            }}
                            className="text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-lg cursor-pointer"
                          >
                            + Add New Address
                          </button>
                        </div>

                        {savedAddresses.length > 0 ? (
                          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                            {savedAddresses.map(addr => {
                              const isSelected = selectedSavedAddressId === addr.id;
                              return (
                                <div
                                  key={addr.id}
                                  className={`p-2 rounded-xl border flex items-start justify-between gap-2 transition ${
                                    isSelected
                                      ? 'border-emerald-500 bg-emerald-50/70'
                                      : 'border-gray-200 bg-gray-50/50 hover:bg-gray-50'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleSelectSavedAddress(addr)}
                                    className="flex-1 text-left min-w-0 cursor-pointer"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-extrabold text-gray-900 text-[11px]">{addr.label}</span>
                                      {addr.phone && (
                                        <span className="text-[10px] text-gray-500 font-semibold">• {addr.phone}</span>
                                      )}
                                      {isSelected && (
                                        <span className="text-[9px] font-extrabold bg-emerald-600 text-white px-1.5 py-0.2 rounded">
                                          Selected
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-gray-600 truncate mt-0.5">{addr.address}</div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSavedAddress(addr.id)}
                                    title="Delete saved address"
                                    className="text-gray-400 hover:text-red-600 p-1 cursor-pointer shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[11px] text-gray-500">
                            No saved addresses yet. Enter your delivery details below and save them for faster checkout.
                          </div>
                        )}
                      </div>
                    )}

                    {/* Contact & Structured Editable Address Form */}
                    <div className="bg-white rounded-2xl p-3 border border-gray-200 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-gray-900 text-xs">Delivery &amp; Address Details</span>
                        {reverseLookupPending && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Auto-filling address...
                          </span>
                        )}
                      </div>

                      {reverseGeocodeFailed && (
                        <div
                          role="alert"
                          className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-1.5"
                        >
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span>
                            GPS coordinates are pinned ({customerLat.toFixed(4)}, {customerLng.toFixed(4)}), but automatic address lookup failed. Enter your street, locality, city, and PIN Code manually below.
                          </span>
                        </div>
                      )}

                      {hasUserMovedPin && !reverseGeocodeFailed && !reverseLookupPending && !addrHouseNumber && (
                        <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 text-[10px] text-blue-900">
                          House / Flat No. was not present in map data — add it below if applicable. All fields remain editable.
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="checkout-customer-name" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Customer Name
                          </label>
                          <input
                            id="checkout-customer-name"
                            type="text"
                            required
                            value={customerName}
                            onChange={e => setCustomerName(e.target.value)}
                            placeholder="Your full name"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="checkout-customer-phone" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Mobile Number
                          </label>
                          <input
                            id="checkout-customer-phone"
                            type="tel"
                            required
                            value={customerPhone}
                            onChange={e => setCustomerPhone(e.target.value)}
                            placeholder="10-digit mobile"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="addr-house-number" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            House / Flat Number
                          </label>
                          <input
                            id="addr-house-number"
                            type="text"
                            value={addrHouseNumber}
                            onChange={e => updateStructuredField('house_number', e.target.value)}
                            placeholder="e.g. Flat 204 / H.No. 15"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="addr-pincode" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            PIN Code
                          </label>
                          <input
                            id="addr-pincode"
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={addrPincode}
                            onChange={e => updateStructuredField('pincode', e.target.value)}
                            placeholder="6-digit PIN Code"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="addr-street" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                          Building / Street
                        </label>
                        <input
                          id="addr-street"
                          type="text"
                          value={addrStreet}
                          onChange={e => updateStructuredField('street', e.target.value)}
                          placeholder="Building, apartment, or street name"
                          className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="addr-locality" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Area / Locality
                          </label>
                          <input
                            id="addr-locality"
                            type="text"
                            value={addrLocality}
                            onChange={e => updateStructuredField('locality', e.target.value)}
                            placeholder="Colony, sector, or area"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="addr-landmark" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Landmark (Optional)
                          </label>
                          <input
                            id="addr-landmark"
                            type="text"
                            value={landmark}
                            onChange={e => updateStructuredField('landmark', e.target.value)}
                            placeholder="e.g. Near Main Market"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="addr-city" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Village / City
                          </label>
                          <input
                            id="addr-city"
                            type="text"
                            value={addrCity}
                            onChange={e => updateStructuredField('city', e.target.value)}
                            placeholder="City, town, or village"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="addr-district" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            District
                          </label>
                          <input
                            id="addr-district"
                            type="text"
                            value={addrDistrict}
                            onChange={e => updateStructuredField('district', e.target.value)}
                            placeholder="District"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="addr-state" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            State
                          </label>
                          <input
                            id="addr-state"
                            type="text"
                            value={addrState}
                            onChange={e => updateStructuredField('state', e.target.value)}
                            placeholder="State"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="addr-country" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                            Country
                          </label>
                          <input
                            id="addr-country"
                            type="text"
                            value={addrCountry}
                            onChange={e => updateStructuredField('country', e.target.value)}
                            placeholder="Country"
                            className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="addr-full-delivery" className="block text-[10px] font-bold text-gray-600 mb-0.5">
                          Full Delivery Address (Combined / Editable)
                        </label>
                        <textarea
                          id="addr-full-delivery"
                          rows={2}
                          required
                          value={deliveryAddress}
                          onChange={e => setDeliveryAddress(e.target.value)}
                          placeholder="House/Flat no., Street name, Locality, City, District, State, PIN"
                          className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                        />
                      </div>

                      {currentUser && (
                        <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl p-2">
                          <select
                            value={newAddressLabel}
                            onChange={e => setNewAddressLabel(e.target.value)}
                            className="bg-white border border-gray-200 rounded-lg px-2 py-1 text-[11px] font-bold text-gray-700"
                          >
                            <option value="Home">Home</option>
                            <option value="Work">Work</option>
                            <option value="Shop">Shop</option>
                            <option value="Other">Other</option>
                          </select>
                          <button
                            type="button"
                            onClick={handleSaveNewCheckoutAddress}
                            disabled={savingNewAddress}
                            className="flex-1 py-1 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            <span>{savingNewAddress ? 'Saving...' : 'Save Address for Future Orders'}</span>
                          </button>
                        </div>
                      )}

                      {addressSaveNotice && (
                        <div className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                          {addressSaveNotice}
                        </div>
                      )}
                    </div>

                    {/* Optional Delivery Partner Tip */}
                    <div className="bg-white rounded-2xl p-3 border border-gray-200 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-gray-900">Tip Your Delivery Boy (Optional)</span>
                        {tipAmount > 0 && (
                          <button
                            type="button"
                            onClick={() => setTipAmount(0)}
                            className="text-[10px] font-bold text-red-600 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[0, 10, 20, 30].map(val => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setTipAmount(val)}
                            className={`py-1.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                              tipAmount === val
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                            }`}
                          >
                            {val === 0 ? 'None' : `₹${val}`}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Payment Method Summary (COD Only) */}
                    <div className="bg-white rounded-2xl p-3 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                          <Banknote className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-extrabold text-gray-900">Cash on Delivery (COD)</div>
                          <div className="text-[10px] text-gray-500">
                            Pay cash &amp; verify 4-digit OTP at doorstep handover
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full shrink-0">
                        Active
                      </span>
                    </div>

                    {/* Bill Summary */}
                    <div className="p-3.5 bg-white rounded-2xl border border-gray-200 text-xs space-y-2 shadow-xs">
                      <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                        <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Bill Summary</span>
                        </span>
                        {quoteLoading ? (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                            Calculating route...
                          </span>
                        ) : deliveryQuote ? (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            {formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`}
                            {deliveryQuote.duration_mins ? ` • ~${deliveryQuote.duration_mins} mins` : ''}
                          </span>
                        ) : null}
                      </div>

                      {deliveryQuote && (
                        <div className="flex justify-between items-center text-[11px] text-gray-500">
                          <span>Warehouse to Pin Distance:</span>
                          <span className="font-bold text-gray-800">
                            {formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`} ({deliveryQuote.distance_source === 'osrm' ? 'Road' : 'Estimated'})
                          </span>
                        </div>
                      )}

                      {cartTotalSavings > 0 && (
                        <>
                          <div className="flex justify-between text-gray-500 text-[11px]">
                            <span>Regular Items Total:</span>
                            <span className="line-through">₹{regularCartSubtotal}</span>
                          </div>
                          <div className="flex justify-between text-emerald-700 font-bold text-[11px]">
                            <span>Bulk Quantity Savings:</span>
                            <span>-₹{cartTotalSavings}</span>
                          </div>
                        </>
                      )}

                      <div className="flex justify-between text-gray-600">
                        <span>Items Subtotal {cartQuoteLoading ? '(updating...)' : ''}:</span>
                        <span className="font-semibold text-gray-900">₹{cartSubtotal}</span>
                      </div>

                      <div className="flex justify-between items-start text-gray-600 gap-2">
                        <div>
                          <div>Delivery Charge:</div>
                          {deliveryQuote?.matched_slab_label && (
                            <div className="text-[10px] text-gray-400">{deliveryQuote.matched_slab_label}</div>
                          )}
                        </div>
                        <span className="shrink-0">
                          {!hasUserMovedPin ? (
                            <span className="text-amber-700 font-semibold">Select pin</span>
                          ) : quoteLoading ? (
                            <span className="text-gray-400 font-medium">Calculating...</span>
                          ) : deliveryQuote && !deliveryQuote.deliverable ? (
                            <span className="text-red-600 font-bold">Unavailable</span>
                          ) : (
                            <span className="text-gray-900 font-semibold">₹{deliveryCharge}</span>
                          )}
                        </span>
                      </div>

                      {handlingFee > 0 && (
                        <div className="flex justify-between text-gray-600">
                          <span>Handling &amp; Packing Fee:</span>
                          <span className="font-semibold text-gray-900">₹{handlingFee}</span>
                        </div>
                      )}

                      {tipAmount > 0 && (
                        <div className="flex justify-between text-amber-800 font-semibold">
                          <span>Delivery Boy Tip:</span>
                          <span>₹{tipAmount}</span>
                        </div>
                      )}

                      <div className="flex justify-between font-black text-gray-900 text-sm pt-2 border-t border-gray-100">
                        <span>Final COD Amount:</span>
                        <span className="text-emerald-700 text-base">₹{totalAmount}</span>
                      </div>

                      <div className="text-[10px] text-gray-400 font-medium pt-0.5">
                        • Calculated securely on server • Pay cash upon delivery
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {cart.length > 0 && (
              <div className="border-t border-gray-200 p-4 bg-white space-y-2.5 shrink-0">
                {hasCartPricingError && (
                  <div className="text-xs text-red-700 bg-red-50 p-2.5 rounded-xl border border-red-200 flex items-start gap-2 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{cartValidationErrors[0] || 'Please fix item stock or quantity limits in cart.'}</span>
                  </div>
                )}

                {belowMinOrder && (
                  <div className="text-xs text-amber-900 bg-amber-50 p-2.5 rounded-xl border border-amber-200 flex items-start gap-2 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>Minimum order is ₹{minOrderAmount}. Add ₹{Math.round((minOrderAmount - cartSubtotal) * 100) / 100} more.</span>
                  </div>
                )}

                {!hasUserMovedPin && (
                  <div className="text-xs text-amber-900 bg-amber-50 p-2.5 rounded-xl border border-amber-200 flex items-start gap-2 font-semibold">
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Please select your delivery location pin above before placing your order.
                    </span>
                  </div>
                )}

                {deliveryQuote && !deliveryQuote.deliverable && (
                  <div className="text-xs text-red-700 bg-red-50 p-2.5 rounded-xl border border-red-200 flex items-start gap-2 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>
                      {deliveryQuote.reason ||
                        `Your pinned location (${formatDistanceShort(deliveryQuote.distance_km) || `${deliveryQuote.distance_km} km`}) is outside S Kirana's ${deliveryQuote.max_delivery_distance_km} km delivery zone.`}
                    </span>
                  </div>
                )}

                {quoteError && (
                  <div className="text-xs text-amber-800 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                    {quoteError}
                  </div>
                )}

                {checkoutError && (
                  <div className="text-xs text-red-600 bg-red-50 p-2.5 rounded-xl border border-red-200">
                    {checkoutError}
                  </div>
                )}

                <button
                  onClick={handleCheckoutSubmit}
                  disabled={
                    checkoutSubmitting ||
                    cartQuoteLoading ||
                    hasCartPricingError ||
                    belowMinOrder ||
                    !hasUserMovedPin ||
                    quoteLoading ||
                    !deliveryQuote ||
                    !deliveryQuote.deliverable
                  }
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span>
                    {checkoutSubmitting
                      ? 'Placing Order...'
                      : belowMinOrder
                      ? `Min Order ₹${minOrderAmount} Required`
                      : hasCartPricingError
                      ? 'Fix Quantity / Stock Errors'
                      : !hasUserMovedPin
                      ? 'Select Delivery Location to Order'
                      : cartQuoteLoading || quoteLoading
                      ? 'Calculating Prices & Delivery...'
                      : deliveryQuote && !deliveryQuote.deliverable
                      ? 'Outside Delivery Zone'
                      : !deliveryQuote
                      ? 'Verify Delivery Location to Order'
                      : `Place COD Order (₹${totalAmount})`}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MY ORDERS DRAWER */}
      {/* ======================================================== */}
      {isOrdersOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between bg-emerald-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {selectedOrderDetail ? (
                  <button
                    type="button"
                    onClick={() => setSelectedOrderDetail(null)}
                    className="p-1 -ml-1 rounded-lg text-emerald-800 hover:bg-emerald-100 cursor-pointer flex items-center gap-1 text-xs font-extrabold"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                ) : (
                  <Package className="w-5 h-5 text-emerald-700 shrink-0" />
                )}
                <h3 className="font-extrabold text-gray-900 text-base truncate">
                  {selectedOrderDetail ? `Order ${selectedOrderDetail.order_number}` : 'My Orders & Live Status'}
                </h3>
              </div>
              <button onClick={onCloseOrders} className="text-gray-500 hover:text-gray-700 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {selectedOrderDetail ? (
                (() => {
                  const detail = orders.find(o => o.id === selectedOrderDetail.id) || selectedOrderDetail;
                  const meta = getCustomerOrderStatusMeta(detail);
                  const rejected = isOrderRejected(detail);
                  const isCancelled = detail.status === 'cancelled';
                  const canCancelDetail = ['placed', 'confirmed', 'packed'].includes(detail.status);
                  const progressSteps = [
                    { step: 1, label: 'Placed' },
                    { step: 2, label: 'Confirmed' },
                    { step: 3, label: 'Packed' },
                    { step: 4, label: 'Dispatched' },
                    { step: 5, label: 'Delivered' }
                  ];
                  const isPaid = detail.payment_status === 'paid' || detail.status === 'delivered' || detail.cod_collected;

                  return (
                    <div className="space-y-4 text-xs">
                      {detailOrderLoading && (
                        <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Refreshing latest order updates...</span>
                        </div>
                      )}

                      <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3.5 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-black text-gray-900 text-sm">{detail.order_number}</div>
                            <div className="text-[11px] text-gray-500">
                              Placed on{' '}
                              {new Date(detail.created_at).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </div>
                          </div>
                          <span className={`text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                        </div>

                        <p className="text-[11px] font-semibold text-gray-700 bg-white border border-gray-100 rounded-xl px-3 py-2">
                          {meta.hint}
                        </p>

                        {!isCancelled ? (
                          <div className="grid grid-cols-5 gap-1 pt-1">
                            {progressSteps.map(s => {
                              const done = meta.step >= s.step;
                              const current = meta.step === s.step;
                              return (
                                <div key={s.step} className="text-center space-y-1">
                                  <div
                                    className={`h-1.5 rounded-full transition ${
                                      done ? 'bg-emerald-600' : 'bg-gray-200'
                                    }`}
                                  />
                                  <div
                                    className={`text-[9px] font-bold leading-tight ${
                                      current ? 'text-emerald-800' : done ? 'text-gray-700' : 'text-gray-400'
                                    }`}
                                  >
                                    {s.label}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="bg-red-50 border border-red-200 rounded-xl p-2.5 text-[11px] text-red-900 space-y-1">
                            <div className="font-extrabold">
                              {rejected ? 'Order Cancelled by Store' : 'Order Cancelled'}
                            </div>
                            {detail.rejection_reason && (
                              <div>
                                <span className="font-bold">Reason:</span> {detail.rejection_reason}
                              </div>
                            )}
                            <div className="text-red-700">Reserved items have been returned to S Kirana stock.</div>
                          </div>
                        )}
                      </div>

                      {/* 4-Digit Delivery OTP Card */}
                      {detail.status === 'dispatched' && detail.delivery_otp && (
                        <div className="bg-emerald-700 text-white rounded-2xl p-3.5 shadow-sm space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold uppercase tracking-wider text-emerald-100 flex items-center gap-1">
                              <Key className="w-3.5 h-3.5" />
                              <span>Delivery OTP</span>
                            </span>
                            <span className="text-[9px] bg-white/20 px-2 py-0.5 rounded-full font-semibold">
                              Share upon delivery
                            </span>
                          </div>
                          <div className="text-2xl font-black tracking-widest text-center py-1.5 bg-emerald-800/60 rounded-xl">
                            {detail.delivery_otp}
                          </div>
                          <p className="text-[10px] text-emerald-100 text-center">
                            Share this 4-digit OTP with your Delivery Boy only after checking your items.
                          </p>
                        </div>
                      )}

                      {/* Assigned Delivery Boy Info */}
                      {detail.rider_name && (
                        <div className="bg-white border border-gray-200 rounded-2xl p-3.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="text-[10px] font-bold uppercase text-gray-400">Assigned Delivery Boy</div>
                            <div className="font-extrabold text-gray-900 text-xs mt-0.5">{detail.rider_name}</div>
                          </div>
                          {detail.rider_phone && (
                            <a
                              href={`tel:${detail.rider_phone}`}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl font-bold text-xs"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>{detail.rider_phone}</span>
                            </a>
                          )}
                        </div>
                      )}

                      {/* Delivery Details */}
                      <div className="bg-white border border-gray-200 rounded-2xl p-3.5 space-y-2">
                        <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                          <span className="bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded-md">
                            S Kirana Delivery
                          </span>
                          <span className="bg-gray-100 text-gray-700 px-2 py-0.5 rounded-md">
                            {detail.time_slot || 'Express Delivery'}
                          </span>
                        </div>
                        <div className="pt-1.5 border-t border-gray-100 text-[11px] text-gray-600 space-y-0.5">
                          <div>
                            <span className="font-bold text-gray-800">Delivery Address:</span> {detail.delivery_address}
                            {detail.landmark ? `, ${detail.landmark}` : ''}
                          </div>
                          {typeof detail.distance_km === 'number' && (
                            <div className="text-emerald-800 font-semibold">
                              Road Distance: {formatDistanceShort(detail.distance_km) || `${detail.distance_km} km`}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Ordered Items */}
                      <div className="bg-white border border-gray-200 rounded-2xl p-3.5 space-y-2">
                        <div className="font-extrabold text-gray-900 flex items-center justify-between">
                          <span>Items ({detail.items?.length || 0})</span>
                          <span className="text-[10px] text-gray-500 font-semibold">Saved historical prices</span>
                        </div>
                        {detail.items && detail.items.length > 0 ? (
                          <div className="divide-y divide-gray-100">
                            {detail.items.map((oi, oIdx) => (
                              <div key={oi.id || `det-oi-${oIdx}`} className="py-2 flex items-center justify-between gap-2 text-[11px]">
                                <div className="min-w-0">
                                  <div className="font-bold text-gray-900 truncate">{oi.product_name}</div>
                                  <div className="text-gray-500">
                                    {oi.quantity} {oi.product_type === 'loose' ? 'kg' : oi.unit || 'unit'} × ₹{oi.price}
                                  </div>
                                  {oi.applied_slab_label && (
                                    <span className="inline-block mt-0.5 text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                                      {oi.applied_slab_label}
                                    </span>
                                  )}
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-extrabold text-gray-900">₹{oi.total}</div>
                                  {Number(oi.savings || 0) > 0 && (
                                    <div className="text-[9px] text-emerald-700 font-bold">Saved ₹{oi.savings}</div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-gray-400">Item breakdown unavailable.</div>
                        )}
                      </div>

                      {/* Bill Breakdown */}
                      <div className="bg-white border border-gray-200 rounded-2xl p-3.5 space-y-1.5">
                        <div className="font-extrabold text-gray-900 pb-1 border-b border-gray-100 flex items-center justify-between">
                          <span>Payment &amp; Bill Summary</span>
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                              isCancelled
                                ? 'bg-red-100 text-red-700'
                                : isPaid
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isCancelled ? 'Cancelled' : isPaid ? 'Paid' : 'Pending'}
                          </span>
                        </div>
                        <div className="flex justify-between text-[11px] text-gray-600">
                          <span>Payment Method:</span>
                          <span className="font-bold text-gray-900">Cash on Delivery (COD)</span>
                        </div>
                        <div className="flex justify-between text-[11px] text-gray-600">
                          <span>Items Subtotal:</span>
                          <span className="font-semibold text-gray-900">₹{detail.subtotal}</span>
                        </div>
                        <div className="flex justify-between text-[11px] text-gray-600">
                          <span>Delivery Charge:</span>
                          <span className="font-semibold text-gray-900">
                            {Number(detail.delivery_fee || 0) === 0 ? 'FREE' : `₹${detail.delivery_fee}`}
                          </span>
                        </div>
                        {Number(detail.handling_fee || 0) > 0 && (
                          <div className="flex justify-between text-[11px] text-gray-600">
                            <span>Handling Fee:</span>
                            <span className="font-semibold text-gray-900">₹{detail.handling_fee}</span>
                          </div>
                        )}
                        {Number(detail.tip_amount || 0) > 0 && (
                          <div className="flex justify-between text-[11px] text-amber-800 font-semibold">
                            <span>Delivery Boy Tip:</span>
                            <span>₹{detail.tip_amount}</span>
                          </div>
                        )}
                        {Number(detail.total_savings || 0) > 0 && (
                          <div className="flex justify-between text-[11px] text-emerald-700 font-bold">
                            <span>Bulk Slab Savings:</span>
                            <span>-₹{detail.total_savings}</span>
                          </div>
                        )}
                        <div className="flex justify-between font-black text-gray-900 text-sm pt-2 border-t border-gray-100">
                          <span>Final COD Total:</span>
                          <span className="text-emerald-700">₹{detail.total_amount}</span>
                        </div>
                      </div>

                      {canCancelDetail && (
                        <button
                          type="button"
                          disabled={cancellingOrderId === detail.id}
                          onClick={() => setCancelConfirmOrderId(detail.id)}
                          className="w-full py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl font-extrabold text-xs cursor-pointer"
                        >
                          {cancellingOrderId === detail.id ? 'Cancelling Order...' : 'Cancel Order'}
                        </button>
                      )}
                    </div>
                  );
                })()
              ) : ordersLoading ? (
                <div className="p-8 text-center text-gray-400 text-xs">Loading orders...</div>
              ) : orders.length === 0 ? (
                <div className="p-12 text-center text-gray-400 text-xs space-y-2">
                  <Package className="w-12 h-12 text-gray-300 mx-auto" />
                  <p className="font-bold text-gray-900">No Orders Placed Yet</p>
                  <p>When you place an order, you can track its live status and 4-digit Delivery OTP here.</p>
                </div>
              ) : (
                <>
                  {(() => {
                    const filterCounts = {
                      all: orders.length,
                      active: orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length,
                      completed: orders.filter(o => o.status === 'delivered').length,
                      cancelled: orders.filter(o => o.status === 'cancelled' && !isOrderRejected(o)).length,
                      rejected: orders.filter(o => isOrderRejected(o)).length
                    };
                    const filteredOrders = orders.filter(o => {
                      if (orderFilter === 'active') return !['delivered', 'cancelled'].includes(o.status);
                      if (orderFilter === 'completed') return o.status === 'delivered';
                      if (orderFilter === 'cancelled') return o.status === 'cancelled' && !isOrderRejected(o);
                      if (orderFilter === 'rejected') return isOrderRejected(o);
                      return true;
                    });

                    return (
                      <>
                        <div className="flex flex-wrap gap-1.5 pb-1">
                          {(
                            [
                              { id: 'all', label: 'All' },
                              { id: 'active', label: 'Active' },
                              { id: 'completed', label: 'Delivered' },
                              { id: 'cancelled', label: 'Cancelled' },
                              { id: 'rejected', label: 'Rejected' }
                            ] as const
                          ).map(tab => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setOrderFilter(tab.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                orderFilter === tab.id
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                              }`}
                            >
                              {tab.label} ({filterCounts[tab.id]})
                            </button>
                          ))}
                        </div>

                        {filteredOrders.length === 0 ? (
                          <div className="p-8 text-center text-gray-400 text-xs">No orders match this filter.</div>
                        ) : (
                          filteredOrders.map((order, idx) => {
                            const isDispatched = order.status === 'dispatched';
                            const isDelivered = order.status === 'delivered';
                            const canCancel = ['placed', 'confirmed', 'packed'].includes(order.status);
                            const meta = getCustomerOrderStatusMeta(order);

                            return (
                              <div
                                key={order.id || `order-${order.order_number || idx}`}
                                className={`p-4 rounded-2xl border space-y-3 shadow-xs ${
                                  isDispatched
                                    ? 'border-amber-300 bg-amber-50/20 ring-2 ring-amber-100'
                                    : isDelivered
                                    ? 'border-emerald-200 bg-emerald-50/20'
                                    : order.status === 'cancelled'
                                    ? 'border-red-200 bg-red-50/10'
                                    : 'border-gray-200'
                                }`}
                              >
                                <div className="flex justify-between items-start text-xs gap-2">
                                  <div>
                                    <div className="font-extrabold text-gray-900">{order.order_number}</div>
                                    <div className="text-[10px] text-gray-400">
                                      {new Date(order.created_at).toLocaleString([], {
                                        month: 'short',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit'
                                      })}
                                    </div>
                                  </div>

                                  <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${meta.badgeClass}`}>
                                    {meta.label}
                                  </span>
                                </div>

                                <div className="text-[11px] text-gray-600 font-medium">{meta.hint}</div>

                                <div className="text-[11px] text-gray-600 bg-white p-2.5 rounded-xl border border-gray-100 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-gray-100">
                                    <span className="bg-emerald-50 text-emerald-800 font-bold px-2 py-0.5 rounded-md text-[10px]">
                                      Home Delivery
                                    </span>
                                    <span className="bg-gray-100 text-gray-700 font-bold px-2 py-0.5 rounded-md text-[10px]">
                                      COD
                                    </span>
                                    {order.rider_name && (
                                      <span className="bg-blue-50 text-blue-800 font-bold px-2 py-0.5 rounded-md text-[10px]">
                                        Rider: {order.rider_name}
                                      </span>
                                    )}
                                  </div>
                                  <div>
                                    <span className="font-bold">Delivery Slot: </span>
                                    <span>{order.time_slot || 'Express Delivery'}</span>
                                  </div>
                                  {typeof order.distance_km === 'number' && (
                                    <div className="flex items-center justify-between text-[10px] text-emerald-800 font-semibold pt-0.5 border-t border-gray-100">
                                      <span>📍 Distance: {formatDistanceShort(order.distance_km) || `${order.distance_km} km`}</span>
                                      <span>Delivery Fee: {Number(order.delivery_fee) === 0 ? 'FREE' : `₹${order.delivery_fee}`}</span>
                                    </div>
                                  )}
                                  {order.rejection_reason && (
                                    <div className="text-[10px] text-red-700 font-bold pt-0.5 border-t border-gray-100">
                                      Reason: {order.rejection_reason}
                                    </div>
                                  )}
                                </div>

                                {/* 4-Digit Delivery OTP Card */}
                                {isDispatched && order.delivery_otp && (
                                  <div className="bg-emerald-700 text-white rounded-2xl p-3.5 shadow-sm space-y-1">
                                    <div className="flex items-center justify-between text-[11px]">
                                      <span className="font-bold uppercase tracking-wider text-emerald-100">
                                        4-Digit Delivery OTP
                                      </span>
                                      <span className="text-[9px] bg-white/20 px-2 py-0.5 rounded-full font-semibold">
                                        Tell Delivery Boy
                                      </span>
                                    </div>
                                    <div className="text-2xl font-black tracking-widest text-center py-1.5 bg-emerald-800/60 rounded-xl">
                                      {order.delivery_otp}
                                    </div>
                                  </div>
                                )}

                                {order.items && order.items.length > 0 && (
                                  <div className="bg-white p-2.5 rounded-xl border border-gray-100 space-y-1 text-[11px]">
                                    {order.items.map((oi, oIdx) => (
                                      <div key={oi.id || `oi-${oIdx}`} className="flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                          <span className="font-bold text-gray-800">{oi.product_name}</span>
                                          <span className="text-gray-500 ml-1">
                                            ({oi.quantity}{oi.product_type === 'loose' ? ' kg' : ' u'} × ₹{oi.price})
                                          </span>
                                          {oi.applied_slab_label && (
                                            <span className="ml-1 text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded font-bold">
                                              {oi.applied_slab_label}
                                            </span>
                                          )}
                                        </div>
                                        <div className="font-bold text-gray-900 shrink-0">
                                          ₹{oi.total}
                                          {Number(oi.savings || 0) > 0 && (
                                            <span className="ml-1 text-[9px] text-emerald-700 font-bold">
                                              (Saved ₹{oi.savings})
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-xs gap-2">
                                  <div>
                                    <span className="text-gray-500">Total: </span>
                                    <span className="font-black text-gray-900 text-sm">₹{order.total_amount}</span>
                                    {Number(order.total_savings || 0) > 0 && (
                                      <span className="block text-[10px] text-emerald-700 font-bold">
                                        Bulk Slab Savings: ₹{order.total_savings}
                                      </span>
                                    )}
                                    {Number(order.tip_amount) > 0 && (
                                      <span className="block text-[10px] text-amber-700 font-semibold">
                                        (Includes ₹{order.tip_amount} Delivery Boy tip)
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenOrderDetail(order)}
                                      className="text-emerald-700 hover:text-emerald-800 font-bold px-2.5 py-1 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-xs cursor-pointer flex items-center gap-1"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>Details</span>
                                    </button>

                                    {canCancel && (
                                      <button
                                        type="button"
                                        disabled={cancellingOrderId === order.id}
                                        onClick={() => setCancelConfirmOrderId(order.id)}
                                        className="text-red-600 hover:text-red-700 font-semibold px-2 py-1 rounded-lg border border-red-200 hover:bg-red-50 text-xs cursor-pointer"
                                      >
                                        {cancellingOrderId === order.id ? 'Cancelling...' : 'Cancel'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </>
                    );
                  })()}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* FAVORITE PRODUCTS DRAWER */}
      {/* ======================================================== */}
      {isFavoritesOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between bg-emerald-50">
              <div className="flex items-center gap-2">
                <Heart className="w-5 h-5 text-red-500 fill-red-500" />
                <h3 className="font-extrabold text-gray-900 text-base">Favorite Products</h3>
                <span className="bg-red-100 text-red-800 text-xs font-bold px-2 py-0.5 rounded-full">
                  {favorites.length}
                </span>
              </div>
              <button onClick={onCloseFavorites} className="text-gray-500 hover:text-gray-700 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 divide-y divide-gray-100">
              {favorites.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 text-gray-400 text-xs">
                  <Heart className="w-12 h-12 text-gray-300 mx-auto" />
                  <p className="font-bold text-gray-900 text-sm">No Favorite Products Marked</p>
                  <p>Tap the heart icon on any grocery or fresh produce item to save it here.</p>
                </div>
              ) : (
                favorites.map((fav, idx) => {
                  const favType = normalizeProductType(fav.product_type, fav.unit);
                  const favMinQty = Math.max(Number(fav.min_order_qty) || 1, favType === 'loose' ? 0.1 : 1);
                  const isFavUnavailable = fav.is_active === false || Number(fav.stock) <= 0;
                  const isFavInsufficientStock = !isFavUnavailable && favMinQty > Number(fav.stock);
                  const isFavDisabled = isFavUnavailable || isFavInsufficientStock;
                  const favImgKey = `prod-${fav.id}-${fav.image_url || ''}`;
                  return (
                    <div key={fav.id || `fav-${idx}`} className="py-3 flex items-center gap-3 text-xs">
                      {fav.image_url && !brokenImages[favImgKey] ? (
                        <img
                          src={fav.image_url}
                          alt={fav.name}
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenImages(prev => ({ ...prev, [favImgKey]: true }))}
                          className="w-12 h-12 object-cover rounded-xl border border-gray-200 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-gray-100 border border-gray-200 shrink-0 flex items-center justify-center text-gray-400">
                          <Package className="w-5 h-5" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-gray-900 truncate">{fav.name}</div>
                        <div className="text-gray-500 text-[11px]">
                          {fav.brand ? `${fav.brand} • ` : ''}{fav.unit}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="font-black text-emerald-800">₹{fav.price}</span>
                          {isFavUnavailable && (
                            <span className="text-[10px] font-bold text-red-600 bg-red-50 px-1.5 py-0.5 rounded">
                              Unavailable
                            </span>
                          )}
                          {isFavInsufficientStock && (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                              Min {favMinQty} exceeds stock ({fav.stock})
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        disabled={isFavDisabled}
                        onClick={() => {
                          if (isFavDisabled) return;
                          onAddToCart(fav, favMinQty);
                        }}
                        className={`px-3 py-1.5 rounded-xl font-bold text-xs shadow-xs transition flex items-center gap-1 shrink-0 ${
                          isFavDisabled
                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                        }`}
                      >
                        {!isFavDisabled && <Plus className="w-3.5 h-3.5" />}
                        <span>{isFavUnavailable || isFavInsufficientStock ? 'Unavailable' : 'Add'}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* CANCEL ORDER CONFIRMATION MODAL */}
      {/* ======================================================== */}
      {cancelConfirmOrderId !== null && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-gray-100 space-y-3">
            <h3 className="font-extrabold text-gray-900 text-base">Cancel this order?</h3>
            <p className="text-xs text-gray-600 leading-relaxed">
              All reserved grocery items will be returned to S Kirana stock immediately.
            </p>

            <div className="space-y-2">
              <div className="text-[11px] font-bold text-gray-700">Reason for cancellation:</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Ordered by mistake',
                  'Need to change items',
                  'Delivery address changed',
                  'Delivery taking too long'
                ].map(chip => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setCancelReasonInput(chip)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                      cancelReasonInput === chip
                        ? 'bg-red-50 border-red-300 text-red-700'
                        : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={cancelReasonInput}
                onChange={e => setCancelReasonInput(e.target.value)}
                placeholder="Optional cancellation note..."
                className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl text-xs"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setCancelConfirmOrderId(null);
                  setCancelReasonInput('Cancelled by customer');
                }}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold cursor-pointer"
              >
                Keep Order
              </button>
              <button
                type="button"
                onClick={() => executeCancelOrder(cancelConfirmOrderId)}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-extrabold cursor-pointer"
              >
                Yes, Cancel Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* AREA / DELIVERY LOCATION MODAL */}
      {/* ======================================================== */}
      {isLocationModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-gray-100 space-y-3 my-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="w-5 h-5 text-emerald-600" />
                <h3 className="font-extrabold text-gray-900 text-base">Select Your Delivery Pin</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsLocationModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-gray-600 leading-relaxed">
              Pin your delivery address to check road distance and delivery fees from our S Kirana warehouse. Search your city, locality, landmark, or 6-digit PIN below.
            </p>
            {hasUserMovedPin && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 text-[11px] text-emerald-950 flex flex-wrap items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <span className="font-bold">Selected: {areaLabel}</span>
                  {(selectedAreaMeta.district || selectedAreaMeta.state || selectedAreaMeta.pincode) && (
                    <span className="text-emerald-800 ml-1">
                      ({[selectedAreaMeta.district, selectedAreaMeta.state, selectedAreaMeta.pincode].filter(Boolean).join(', ')})
                    </span>
                  )}
                </div>
              </div>
            )}
            <OsmMapPicker
              lat={hasUserMovedPin && customerLat !== 0 ? customerLat : warehouseCenterLat}
              lng={hasUserMovedPin && customerLng !== 0 ? customerLng : warehouseCenterLng}
              warehouseLat={deliverySettings?.warehouse_lat}
              warehouseLng={deliverySettings?.warehouse_lng}
              warehouseLabel="S Kirana Store"
              pinColor="emerald"
              pinLabel="Delivery Pin"
              heightClass="h-56"
              isLocationConfirmed={hasUserMovedPin}
              onChange={(newLat, newLng, displayAddress, meta) => {
                setHasUserMovedPin(true);
                setCustomerLat(newLat);
                setCustomerLng(newLng);
                setLocationStatus(meta?.source === 'gps' ? 'gps_detected' : 'manual');
                setLocationNotice(null);

                if (meta?.reversePending) {
                  setReverseLookupPending(true);
                  setReverseGeocodeFailed(false);
                  return;
                }
                setReverseLookupPending(false);
                applyResolvedLocationToForm(displayAddress, meta, { lat: newLat, lng: newLng });
              }}
            />

            {hasUserMovedPin && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-2.5 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-gray-800">Auto-Filled Address Details (Editable)</span>
                  {reverseLookupPending && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Fetching...
                    </span>
                  )}
                </div>
                {reverseGeocodeFailed ? (
                  <p className="text-[10px] text-amber-800 font-semibold">
                    Coordinates saved ({customerLat.toFixed(4)}, {customerLng.toFixed(4)}). Automatic street lookup failed — enter your details below:
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={addrHouseNumber}
                    onChange={e => updateStructuredField('house_number', e.target.value)}
                    placeholder="House / Flat No."
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={addrPincode}
                    onChange={e => updateStructuredField('pincode', e.target.value)}
                    placeholder="PIN Code"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px] font-mono"
                  />
                  <input
                    type="text"
                    value={addrStreet}
                    onChange={e => updateStructuredField('street', e.target.value)}
                    placeholder="Building / Street"
                    className="col-span-2 p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={addrLocality}
                    onChange={e => updateStructuredField('locality', e.target.value)}
                    placeholder="Area / Locality"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={landmark}
                    onChange={e => updateStructuredField('landmark', e.target.value)}
                    placeholder="Landmark (optional)"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={addrCity}
                    onChange={e => updateStructuredField('city', e.target.value)}
                    placeholder="Village / City"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={addrDistrict}
                    onChange={e => updateStructuredField('district', e.target.value)}
                    placeholder="District"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={addrState}
                    onChange={e => updateStructuredField('state', e.target.value)}
                    placeholder="State"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                  <input
                    type="text"
                    value={addrCountry}
                    onChange={e => updateStructuredField('country', e.target.value)}
                    placeholder="Country"
                    className="p-1.5 bg-white border border-gray-200 rounded-lg text-[11px]"
                  />
                </div>
              </div>
            )}

            <div className="flex gap-2">
              {hasUserMovedPin && (
                <button
                  type="button"
                  onClick={() => {
                    setHasUserMovedPin(false);
                    setCustomerLat(0);
                    setCustomerLng(0);
                    setAreaLabel('Set Delivery Location');
                    setSelectedAreaMeta({});
                    setAddrHouseNumber('');
                    setAddrStreet('');
                    setAddrLocality('');
                    setAddrCity('');
                    setAddrDistrict('');
                    setAddrState('');
                    setAddrPincode('');
                    setAddrCountry('');
                    setDeliveryAddress('');
                    setLandmark('');
                    setReverseGeocodeFailed(false);
                    setLocationStatus('default');
                    setLocationNotice(null);
                    setIsLocationModalOpen(false);
                  }}
                  className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Clear Pin
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsLocationModalOpen(false)}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-xs cursor-pointer"
              >
                Confirm Location
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useState, useEffect } from 'react';
import {
  Package,
  Plus,
  Edit2,
  Trash2,
  Phone,
  Search,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  LogOut,
  ShoppingBag,
  Key,
  Boxes,
  Calendar,
  X,
  Star,
  Settings,
  Bell,
  Navigation,
  Users,
  FolderKanban,
  MessageSquare,
  LayoutDashboard,
  Eye,
  History,
  Activity,
  Truck,
  Banknote,
  Building2,
  ClipboardList,
  MapPin,
  Image as ImageIcon,
  Upload,
  Tag
} from 'lucide-react';
import {
  AdminStats,
  Order,
  Product,
  ProductPriceSlab,
  Category,
  User,
  Complaint,
  ComplaintStatus,
  PlatformSettings,
  AuditLogEntry,
  InventoryLogEntry,
  Supplier,
  PurchaseOrder,
  RiderUser,
  CodPendingRider,
  DeliverySettings,
  DeliverySlab,
  DeliverySlot
} from '../types.ts';
import { api } from '../services/api.ts';
import { matchesProductSearch } from '../shared/productSearch.ts';
import { compressImageFileToDataUrl } from '../utils/imageUpload.ts';
import { OsmMapPicker } from './OsmMapPicker.tsx';

interface AdminDashboardProps {
  currentUser?: User | null;
  onLogout?: () => void;
  onSwitchToCustomerView?: () => void;
}

type AdminTab =
  | 'overview'
  | 'orders'
  | 'products'
  | 'inventory'
  | 'suppliers'
  | 'riders'
  | 'cod'
  | 'delivery'
  | 'categories'
  | 'customers'
  | 'reviews'
  | 'complaints'
  | 'settings'
  | 'audit';

interface AdminImageAsset {
  id: string;
  store_id: number;
  hash: string;
  image_url: string;
  byte_length: number;
  created_at: string;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  onLogout,
  onSwitchToCustomerView,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [adminCategories, setAdminCategories] = useState<Category[]>([]);
  const [adminCustomers, setAdminCustomers] = useState<
    (User & { order_count: number; total_spent: number; masked_phone?: string; masked_address?: string | null })[]
  >([]);
  const [riders, setRiders] = useState<RiderUser[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [codPending, setCodPending] = useState<CodPendingRider[]>([]);
  const [adminImages, setAdminImages] = useState<AdminImageAsset[]>([]);
  const [deliverySlots, setDeliverySlots] = useState<DeliverySlot[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [inventoryLogs, setInventoryLogs] = useState<InventoryLogEntry[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const [passwordResetRequests, setPasswordResetRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    platform_name: 'S Kirana',
    support_phone: '9699925206',
    support_email: 'contactfindmyproduct@gmail.com',
    city: 'All India',
    service_available: true,
    maintenance_message: 'S Kirana is temporarily paused for scheduled maintenance. Please check back shortly.'
  });
  const [savingPlatformSettings, setSavingPlatformSettings] = useState<boolean>(false);

  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings>({
    default_delivery_fee: 25,
    handling_fee: 0,
    min_order_amount: 99,
    free_delivery_threshold: 499,
    max_delivery_distance_km: 15,
    delivery_pricing_mode: 'slabs',
    per_km_rate: 8,
    base_delivery_fee: 15,
    warehouse_lat: 20.483,
    warehouse_lng: 77.49,
    warehouse_address: 'S Kirana Central Warehouse',
    delivery_slabs: [
      { min_km: 0, max_km: 3, fee: 15, label: '0 - 3 km (Local)' },
      { min_km: 3, max_km: 7, fee: 25, label: '3 - 7 km (Town)' },
      { min_km: 7, max_km: 15, fee: 40, label: '7 - 15 km (Extended)' }
    ],
    delivery_areas: []
  });
  const [deliveryAreasText, setDeliveryAreasText] = useState<string>('');
  const [savingDeliverySettings, setSavingDeliverySettings] = useState<boolean>(false);

  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Filters & Search
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState<string>('');
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);
  const [orderRiderSelect, setOrderRiderSelect] = useState<Record<number, string>>({});
  const [orderFeeOverride, setOrderFeeOverride] = useState<Record<number, string>>({});

  const [productSearch, setProductSearch] = useState<string>('');
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>('all');
  const [productAvailabilityFilter, setProductAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>('all');
  const [moderatingProductId, setModeratingProductId] = useState<number | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Product Add/Edit Modal
  const [productModalOpen, setProductModalOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [productForm, setProductForm] = useState<{
    name: string;
    brand: string;
    category_id: string;
    unit: string;
    mrp: string;
    price: string;
    purchase_cost: string;
    supplier_id: string;
    stock: string;
    product_type: 'packaged' | 'loose';
    min_order_qty: string;
    max_order_qty: string;
    image_url: string;
    description: string;
    is_active: boolean;
    pricing_slabs: ProductPriceSlab[];
  }>({
    name: '',
    brand: '',
    category_id: '',
    unit: '1 kg',
    mrp: '',
    price: '',
    purchase_cost: '',
    supplier_id: '',
    stock: '50',
    product_type: 'packaged',
    min_order_qty: '1',
    max_order_qty: '',
    image_url: '',
    description: '',
    is_active: true,
    pricing_slabs: []
  });
  const [savingProduct, setSavingProduct] = useState<boolean>(false);
  const [uploadingProductImg, setUploadingProductImg] = useState<boolean>(false);
  const [showImageLibrary, setShowImageLibrary] = useState<boolean>(false);

  // Inventory Quick Stock Adjust
  const [stockAdjustMap, setStockAdjustMap] = useState<Record<number, string>>({});

  // Supplier & Purchase Order Forms
  const [supplierForm, setSupplierForm] = useState({
    name: '',
    contact_person: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    gst_number: ''
  });
  const [savingSupplier, setSavingSupplier] = useState<boolean>(false);
  const [poModalOpen, setPoModalOpen] = useState<boolean>(false);
  const [poSupplierId, setPoSupplierId] = useState<string>('');
  const [poNotes, setPoNotes] = useState<string>('');
  const [poItems, setPoItems] = useState<Array<{ product_id: string; quantity: string; cost_price: string }>>([
    { product_id: '', quantity: '10', cost_price: '' }
  ]);
  const [savingPo, setSavingPo] = useState<boolean>(false);

  // Delivery Boy (Rider) Modals
  const [riderModalOpen, setRiderModalOpen] = useState<boolean>(false);
  const [riderForm, setRiderForm] = useState({ name: '', phone: '', password: '', address: '' });
  const [savingRider, setSavingRider] = useState<boolean>(false);
  const [resetRiderTarget, setResetRiderTarget] = useState<RiderUser | null>(null);
  const [resetRiderPass, setResetRiderPass] = useState<string>('');
  const [codNotesByRider, setCodNotesByRider] = useState<Record<number, string>>({});

  // Delivery Slots Form
  const [slotForm, setSlotForm] = useState({ name: '', time_window: '', max_orders_per_slot: '25', display_order: '1' });
  const [savingSlot, setSavingSlot] = useState<boolean>(false);

  // Category Modal
  const [categoryModalOpen, setCategoryModalOpen] = useState<boolean>(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState({ name: '', description: '', display_order: '0', is_active: true });

  // Customers, Complaints, Resets, Audit
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [customerDetailModal, setCustomerDetailModal] = useState<{
    customer: User & { masked_phone?: string; masked_address?: string | null };
    orders: Order[];
    complaints: Complaint[];
  } | null>(null);
  const [loadingCustomerDetail, setLoadingCustomerDetail] = useState<boolean>(false);
  const [complaintFilter, setComplaintFilter] = useState<'all' | ComplaintStatus>('all');
  const [complaintNotesById, setComplaintNotesById] = useState<Record<number, string>>({});
  const [resetPassByReqId, setResetPassByReqId] = useState<Record<number, string>>({});
  const [resettingReqId, setResettingReqId] = useState<number | null>(null);
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('all');

  const loadAdminData = async () => {
    setLoading(true);
    try {
      const [
        statsData,
        ordersData,
        prodsData,
        catsData,
        adminCatsData,
        customersData,
        ridersData,
        suppliersData,
        posData,
        codData,
        imagesData,
        delivSettingsData,
        slotsData,
        reviewsData,
        invLogsData,
        complaintsData,
        platformConfigData,
        resetReqsData,
        auditData,
        notifsData
      ] = await Promise.all([
        api.getAdminStats(),
        api.getOrders(),
        api.getAdminProducts(),
        api.getCategories().catch(() => []),
        api.getAdminCategories().catch(() => []),
        api.getAdminCustomers().catch(() => []),
        api.getAdminRiders().catch(() => []),
        api.getSuppliers().catch(() => []),
        api.getPurchaseOrders().catch(() => []),
        api.getAdminCodPending().catch(() => []),
        api.getAdminImages().catch(() => []),
        api.getAdminDeliverySettings().catch(() => null),
        api.getAdminDeliverySlots().catch(() => []),
        api.getAdminReviews().catch(() => []),
        api.getAdminInventoryLogs().catch(() => []),
        api.getAdminComplaints().catch(() => []),
        api.getAdminPlatformSettings().catch(() => null),
        api.getPasswordResetRequests().catch(() => []),
        api.getAdminAuditLogs(150).catch(() => []),
        api.getNotifications().catch(() => [])
      ]);

      setStats(statsData);
      setOrders(Array.isArray(ordersData) ? ordersData : []);
      setProducts(Array.isArray(prodsData) ? prodsData : []);
      setAdminCategories(Array.isArray(adminCatsData) && adminCatsData.length > 0 ? adminCatsData : catsData);
      setAdminCustomers(Array.isArray(customersData) ? customersData : []);
      setRiders(Array.isArray(ridersData) ? ridersData : []);
      setSuppliers(Array.isArray(suppliersData) ? suppliersData : []);
      setPurchaseOrders(Array.isArray(posData) ? posData : []);
      setCodPending(Array.isArray(codData) ? codData : []);
      setAdminImages(Array.isArray(imagesData) ? imagesData : []);
      setDeliverySlots(Array.isArray(slotsData) ? slotsData : []);
      setReviews(Array.isArray(reviewsData) ? reviewsData : []);
      setInventoryLogs(Array.isArray(invLogsData) ? invLogsData : []);
      setAuditLogs(Array.isArray(auditData) ? auditData : []);
      setNotifications(Array.isArray(notifsData) ? notifsData : []);
      setPasswordResetRequests(Array.isArray(resetReqsData) ? resetReqsData : []);

      if (delivSettingsData) {
        setDeliverySettings(delivSettingsData);
        setDeliveryAreasText(Array.isArray(delivSettingsData.delivery_areas) ? delivSettingsData.delivery_areas.join(', ') : '');
      }
      if (platformConfigData) {
        setPlatformSettings(platformConfigData);
      }
      if (Array.isArray(complaintsData)) {
        setComplaints(complaintsData);
        const notesInit: Record<number, string> = {};
        complaintsData.forEach(c => {
          notesInit[c.id] = c.admin_notes || '';
        });
        setComplaintNotesById(notesInit);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to load dashboard data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  const handleMarkNotifRead = async (id: number) => {
    try {
      await api.markNotificationRead(id);
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // ignore
    }
  };

  const handleMarkAllNotifsRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    } catch {
      // ignore
    }
  };

  // Order Actions
  const handleStepOrderStatus = async (
    orderId: number,
    status: 'confirmed' | 'packed' | 'dispatched' | 'cancelled'
  ) => {
    try {
      await api.updateOrderStatus(orderId, status);
      showToast(`Order marked ${status}.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to update order status', 'error');
    }
  };

  const handleAssignRider = async (orderId: number) => {
    const riderId = Number(orderRiderSelect[orderId]);
    if (!riderId) {
      showToast('Select a Delivery Boy first.', 'error');
      return;
    }
    try {
      await api.assignOrderRider(orderId, riderId);
      showToast('Delivery Boy assigned to order.');
      await loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to assign Delivery Boy', 'error');
    }
  };

  const handleDispatchWithOtp = async (order: Order) => {
    const selectedRiderId = Number(orderRiderSelect[order.id] || order.rider_id || 0);
    if (!selectedRiderId) {
      showToast('Please select or assign a Delivery Boy before dispatching with OTP.', 'error');
      return;
    }
    try {
      const res = await api.dispatchOrderOtp(order.id, selectedRiderId);
      showToast(res.message || 'Order dispatched! 4-digit OTP sent to customer.');
      await loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to dispatch order', 'error');
    }
  };

  const handleOverrideDeliveryFee = async (orderId: number) => {
    const raw = orderFeeOverride[orderId];
    const fee = Number(raw);
    if (!Number.isFinite(fee) || fee < 0) {
      showToast('Enter a valid non-negative delivery fee.', 'error');
      return;
    }
    try {
      await api.overrideOrderDeliveryFee(orderId, fee);
      showToast(`Delivery fee updated to ₹${fee}.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to update delivery fee', 'error');
    }
  };

  const handleCancelOrder = (orderId: number) => {
    setConfirmDialog({
      title: 'Cancel Order & Restore Inventory',
      message: 'Cancel this order? All reserved grocery items will immediately be returned to S Kirana stock.',
      onConfirm: async () => {
        try {
          await api.cancelOrder(orderId, 'Cancelled by administrator');
          showToast('Order cancelled and reserved stock restored.');
          loadAdminData();
        } catch (err: any) {
          showToast(err.message || 'Failed to cancel order', 'error');
        }
      }
    });
  };

  // Product CRUD & Image Library
  const openCreateProductModal = () => {
    setEditingProduct(null);
    setProductForm({
      name: '',
      brand: '',
      category_id: adminCategories[0]?.id ? String(adminCategories[0].id) : '',
      unit: '1 kg',
      mrp: '',
      price: '',
      purchase_cost: '',
      supplier_id: suppliers[0]?.id ? String(suppliers[0].id) : '',
      stock: '50',
      product_type: 'packaged',
      min_order_qty: '1',
      max_order_qty: '',
      image_url: '',
      description: '',
      is_active: true,
      pricing_slabs: []
    });
    setShowImageLibrary(false);
    setProductModalOpen(true);
  };

  const openEditProductModal = (prod: Product) => {
    setEditingProduct(prod);
    setProductForm({
      name: prod.name || '',
      brand: prod.brand || '',
      category_id: prod.category_id ? String(prod.category_id) : '',
      unit: prod.unit || '1 kg',
      mrp: String(prod.mrp ?? ''),
      price: String(prod.price ?? ''),
      purchase_cost: prod.purchase_cost !== null && prod.purchase_cost !== undefined ? String(prod.purchase_cost) : '',
      supplier_id: prod.supplier_id ? String(prod.supplier_id) : '',
      stock: String(prod.stock ?? '0'),
      product_type: prod.product_type === 'loose' ? 'loose' : 'packaged',
      min_order_qty: String(prod.min_order_qty ?? '1'),
      max_order_qty: prod.max_order_qty ? String(prod.max_order_qty) : '',
      image_url: prod.image_url || '',
      description: prod.description || '',
      is_active: prod.is_active !== false,
      pricing_slabs: Array.isArray(prod.pricing_slabs) ? prod.pricing_slabs : []
    });
    setShowImageLibrary(false);
    setProductModalOpen(true);
  };

  const handleProductFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProductImg(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      const res = await api.uploadAdminImage(dataUrl);
      setProductForm(prev => ({ ...prev, image_url: res.image_url }));
      showToast(res.deduplicated ? 'Matched existing image in library.' : 'Product image uploaded.');
      const refreshed = await api.getAdminImages().catch(() => []);
      setAdminImages(Array.isArray(refreshed) ? refreshed : []);
    } catch (err: any) {
      showToast(err?.message || 'Failed to process product image.', 'error');
    } finally {
      setUploadingProductImg(false);
      e.target.value = '';
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.name.trim() || !productForm.category_id) {
      showToast('Product name and category are required.', 'error');
      return;
    }
    const price = Number(productForm.price);
    const mrp = Number(productForm.mrp || productForm.price);
    if (!Number.isFinite(price) || price <= 0) {
      showToast('Selling price must be greater than 0.', 'error');
      return;
    }

    const stockVal = Number(productForm.stock || 0);
    if (!Number.isFinite(stockVal) || stockVal < 0) {
      showToast('Stock quantity cannot be negative.', 'error');
      return;
    }

    setSavingProduct(true);
    try {
      const payload: Partial<Product> = {
        name: productForm.name.trim(),
        brand: productForm.brand.trim() || null,
        category_id: Number(productForm.category_id),
        unit: productForm.unit.trim() || '1 kg',
        price,
        mrp: mrp >= price ? mrp : price,
        purchase_cost: productForm.purchase_cost.trim() ? Number(productForm.purchase_cost) : null,
        supplier_id: productForm.supplier_id ? Number(productForm.supplier_id) : null,
        stock: stockVal,
        product_type: productForm.product_type,
        min_order_qty: Number(productForm.min_order_qty || 1),
        max_order_qty: productForm.max_order_qty.trim() ? Number(productForm.max_order_qty) : null,
        image_url: productForm.image_url.trim() || undefined,
        description: productForm.description.trim() || undefined,
        is_active: stockVal > 0 ? productForm.is_active : false,
        pricing_slabs: productForm.pricing_slabs.filter(s => Number(s.min_qty) > 0 && Number(s.price_per_unit) > 0)
      };

      if (editingProduct) {
        await api.updateAdminProduct(editingProduct.id, payload);
        showToast(`Updated "${payload.name}".`);
      } else {
        await api.createAdminProduct(payload);
        showToast(`Added "${payload.name}" to S Kirana catalog.`);
      }
      setProductModalOpen(false);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save product.', 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  // Inventory Quick Stock Save
  const handleQuickStockSave = async (prod: Product) => {
    const raw = stockAdjustMap[prod.id];
    const nextStock = Number(raw);
    if (!Number.isFinite(nextStock) || nextStock < 0) {
      showToast('Enter a valid non-negative stock quantity.', 'error');
      return;
    }
    try {
      await api.updateAdminProductStock(prod.id, nextStock, undefined, 'Admin stock adjustment');
      showToast(`Stock for "${prod.name}" updated to ${nextStock}.`);
      setStockAdjustMap(prev => {
        const next = { ...prev };
        delete next[prod.id];
        return next;
      });
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update stock.', 'error');
    }
  };

  // Suppliers & Purchase Orders
  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierForm.name.trim() || !supplierForm.phone.trim()) return;
    setSavingSupplier(true);
    try {
      await api.createSupplier({
        name: supplierForm.name.trim(),
        phone: supplierForm.phone.trim(),
        contact_person: supplierForm.contact_person.trim() || undefined,
        email: supplierForm.email.trim() || undefined,
        address: supplierForm.address.trim() || undefined,
        city: supplierForm.city.trim() || undefined,
        gst_number: supplierForm.gst_number.trim() || undefined
      });
      showToast(`Supplier "${supplierForm.name}" added.`);
      setSupplierForm({ name: '', contact_person: '', phone: '', email: '', address: '', city: '', gst_number: '' });
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to add supplier.', 'error');
    } finally {
      setSavingSupplier(false);
    }
  };

  const handleCreatePurchaseOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const supplierId = Number(poSupplierId);
    if (!supplierId) {
      showToast('Select a supplier first.', 'error');
      return;
    }
    const itemsPayload = poItems
      .map(row => {
        const p = products.find(pr => pr.id === Number(row.product_id));
        if (!p) return null;
        return {
          product_id: p.id,
          product_name: p.name,
          quantity: Number(row.quantity || 0),
          cost_price: Number(row.cost_price || p.purchase_cost || p.price)
        };
      })
      .filter((x): x is { product_id: number; product_name: string; quantity: number; cost_price: number } => Boolean(x && x.quantity > 0 && x.cost_price > 0));

    if (itemsPayload.length === 0) {
      showToast('Add at least one valid product & quantity.', 'error');
      return;
    }
    setSavingPo(true);
    try {
      await api.createPurchaseOrder({
        supplier_id: supplierId,
        items: itemsPayload,
        notes: poNotes.trim() || undefined
      });
      showToast('Purchase Order created.');
      setPoModalOpen(false);
      setPoNotes('');
      setPoItems([{ product_id: '', quantity: '10', cost_price: '' }]);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to create Purchase Order.', 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handleReceivePo = async (po: PurchaseOrder) => {
    try {
      const res = await api.receivePurchaseOrder(po.id);
      showToast(res.message || `PO ${po.po_number} received & stock updated.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to receive Purchase Order.', 'error');
    }
  };

  // Delivery Boys (Riders)
  const handleCreateRider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRider(true);
    try {
      await api.createAdminRider({
        name: riderForm.name.trim(),
        phone: riderForm.phone.trim(),
        password: riderForm.password,
        address: riderForm.address.trim() || undefined
      });
      showToast(`Delivery Boy "${riderForm.name}" created.`);
      setRiderModalOpen(false);
      setRiderForm({ name: '', phone: '', password: '', address: '' });
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to create Delivery Boy account.', 'error');
    } finally {
      setSavingRider(false);
    }
  };

  const handleToggleRiderActive = async (rider: RiderUser) => {
    try {
      await api.updateAdminRider(rider.id, { is_active: !rider.is_active });
      showToast(`${rider.name} ${!rider.is_active ? 'activated' : 'deactivated'}.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update Delivery Boy status.', 'error');
    }
  };

  const handleResetRiderPassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetRiderTarget) return;
    if (resetRiderPass.trim().length < 6) {
      showToast('Password must be at least 6 characters.', 'error');
      return;
    }
    try {
      await api.resetRiderPassword(resetRiderTarget.id, resetRiderPass.trim());
      showToast(`Password reset for ${resetRiderTarget.name}.`);
      setResetRiderTarget(null);
      setResetRiderPass('');
    } catch (err: any) {
      showToast(err?.message || 'Failed to reset rider password.', 'error');
    }
  };

  const handleReconcileRiderCod = async (riderId: number) => {
    try {
      const notes = (codNotesByRider[riderId] || '').trim();
      const res = await api.reconcileAdminCod(riderId, notes || undefined);
      showToast(res.message || 'COD cash reconciled successfully.');
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to reconcile COD cash.', 'error');
    }
  };

  // Delivery Settings & Slots
  const handleSaveDeliverySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDeliverySettings(true);
    try {
      const areas = deliveryAreasText
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const res = await api.updateAdminDeliverySettings({
        ...deliverySettings,
        delivery_areas: areas
      });
      if (res?.settings) {
        setDeliverySettings(res.settings);
      }
      showToast(res?.message || 'Dark-store delivery settings saved.');
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save delivery settings.', 'error');
    } finally {
      setSavingDeliverySettings(false);
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slotForm.name.trim() || !slotForm.time_window.trim()) return;
    setSavingSlot(true);
    try {
      await api.createAdminDeliverySlot({
        name: slotForm.name.trim(),
        time_window: slotForm.time_window.trim(),
        max_orders_per_slot: Number(slotForm.max_orders_per_slot || 25),
        display_order: Number(slotForm.display_order || deliverySlots.length + 1)
      });
      showToast('Delivery slot added.');
      setSlotForm({ name: '', time_window: '', max_orders_per_slot: '25', display_order: String(deliverySlots.length + 2) });
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to create delivery slot.', 'error');
    } finally {
      setSavingSlot(false);
    }
  };

  const handleToggleSlotActive = async (slot: DeliverySlot) => {
    try {
      await api.updateAdminDeliverySlot(slot.id, { is_active: !slot.is_active });
      showToast(`Slot "${slot.name}" ${!slot.is_active ? 'activated' : 'paused'}.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update slot.', 'error');
    }
  };

  const handleDeleteSlot = async (slot: DeliverySlot) => {
    try {
      await api.deleteAdminDeliverySlot(slot.id);
      showToast(`Slot "${slot.name}" removed.`);
      await loadAdminData();
    } catch (err: any) {
      showToast(err?.message || 'Failed to remove slot.', 'error');
    }
  };

  // Categories CRUD
  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryForm.name.trim()) return;
    try {
      if (editingCategory) {
        await api.updateAdminCategory(editingCategory.id, {
          name: categoryForm.name.trim(),
          description: categoryForm.description.trim(),
          display_order: Number(categoryForm.display_order || 0),
          is_active: categoryForm.is_active
        });
        showToast('Category updated.');
      } else {
        await api.createAdminCategory({
          name: categoryForm.name.trim(),
          description: categoryForm.description.trim(),
          display_order: Number(categoryForm.display_order || 0)
        });
        showToast('Category created.');
      }
      setCategoryModalOpen(false);
      setEditingCategory(null);
      setCategoryForm({ name: '', description: '', display_order: '0', is_active: true });
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to save category', 'error');
    }
  };

  const handleDeleteCategory = (cat: Category) => {
    setConfirmDialog({
      title: 'Delete Category',
      message: `Remove category "${cat.name}"?`,
      onConfirm: async () => {
        try {
          await api.deleteAdminCategory(cat.id);
          showToast('Category removed.');
          loadAdminData();
        } catch (err: any) {
          showToast(err.message || 'Failed to delete category', 'error');
        }
      }
    });
  };

  const handleToggleCategoryActive = async (cat: Category) => {
    const nextActive = cat.is_active === false;
    try {
      await api.updateAdminCategory(cat.id, { is_active: nextActive });
      showToast(`Category "${cat.name}" ${nextActive ? 'activated' : 'deactivated'}.`);
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to update category status', 'error');
    }
  };

  // Customers, Reviews, Complaints, Settings, Resets
  const handleToggleCustomerActive = async (customer: User) => {
    const nextActive = customer.is_active === false;
    try {
      await api.toggleCustomerStatus(customer.id, nextActive);
      showToast(`Customer ${customer.name} ${nextActive ? 'activated' : 'suspended'}.`);
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to update customer status', 'error');
    }
  };

  const handleOpenCustomerHistory = async (customerId: number) => {
    setLoadingCustomerDetail(true);
    try {
      const detail = await api.getAdminCustomerOrders(customerId);
      setCustomerDetailModal(detail);
    } catch (err: any) {
      showToast(err.message || 'Failed to load customer order history', 'error');
    } finally {
      setLoadingCustomerDetail(false);
    }
  };

  const handleModerateReview = async (id: number, status: 'approved' | 'rejected') => {
    try {
      await api.moderateReview(id, status);
      showToast(`Review ${status}.`);
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to moderate review', 'error');
    }
  };

  const handleDeleteReview = async (id: number) => {
    try {
      await api.deleteReview(id);
      showToast('Review deleted.');
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to delete review', 'error');
    }
  };

  const handleUpdateComplaint = async (complaint: Complaint, status: ComplaintStatus) => {
    try {
      await api.updateAdminComplaint(complaint.id, status, (complaintNotesById[complaint.id] || '').trim());
      showToast(`Ticket #${complaint.id} marked ${status.replace('_', ' ')}.`);
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to update complaint', 'error');
    }
  };

  const handleSavePlatformSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlatformSettings(true);
    try {
      const res = await api.updateAdminPlatformSettings(platformSettings);
      if (res?.settings) {
        setPlatformSettings(res.settings);
      }
      showToast(res?.message || 'S Kirana settings saved.');
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to save settings', 'error');
    } finally {
      setSavingPlatformSettings(false);
    }
  };

  const handleResolvePasswordReset = async (reqItem: any) => {
    const nextPassword = (resetPassByReqId[reqItem.id] || '').trim();
    if (nextPassword.length < 6) {
      showToast('New password must be at least 6 characters long.', 'error');
      return;
    }
    setResettingReqId(reqItem.id);
    try {
      const res = await api.adminResetUserPassword(reqItem.phone, nextPassword, reqItem.id);
      showToast(res.message || 'User password reset successfully.');
      setResetPassByReqId(prev => {
        const next = { ...prev };
        delete next[reqItem.id];
        return next;
      });
      loadAdminData();
    } catch (err: any) {
      showToast(err.message || 'Failed to reset user password', 'error');
    } finally {
      setResettingReqId(null);
    }
  };

  const filteredOrders = orders.filter(o => {
    if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
    if (orderSearch.trim()) {
      const q = orderSearch.toLowerCase();
      return (
        (o.order_number || '').toLowerCase().includes(q) ||
        (o.customer_name || '').toLowerCase().includes(q) ||
        (o.customer_phone || '').includes(q) ||
        (o.delivery_address || '').toLowerCase().includes(q) ||
        (o.rider_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pendingOrdersCount = orders.filter(o => ['placed', 'confirmed', 'packed'].includes(o.status)).length;
  const openComplaintsCount = complaints.filter(c => c.status === 'open' || c.status === 'in_review').length;
  const totalUnreconciledCash = codPending.reduce((s, r) => s + Number(r.total_cash_pending || 0), 0);

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col font-sans w-full max-w-full overflow-x-clip text-gray-900 pb-16">
      {toastMessage && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2 transition ${
            toastMessage.type === 'error' ? 'bg-red-600 text-white' : 'bg-emerald-700 text-white'
          }`}
        >
          {toastMessage.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {confirmDialog && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-gray-100">
            <h3 className="font-bold text-gray-900 text-base">{confirmDialog.title}</h3>
            <p className="text-xs text-gray-600 leading-relaxed">{confirmDialog.message}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold text-xs hover:bg-gray-200 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  confirmDialog.onConfirm();
                  setConfirmDialog(null);
                }}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs shadow-md transition cursor-pointer"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* ADMIN HEADER BAR */}
      {/* ======================================================== */}
      <header className="bg-purple-900 text-white sticky top-0 z-40 shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="bg-purple-800 p-2 sm:p-2.5 rounded-2xl border border-purple-600/50 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-6 h-6 text-purple-200" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg font-black tracking-tight text-white truncate">
                    S Kirana <span className="text-purple-300">Admin Console</span>
                  </h1>
                  <span className="bg-purple-800 text-purple-200 text-[10px] font-bold px-2 py-0.5 rounded-full border border-purple-700">
                    Dark Store
                  </span>
                </div>
                <p className="text-[11px] text-purple-200 truncate">
                  Inventory, Dispatch &amp; COD Operations • Admin: {currentUser?.phone || '9699925206'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="relative">
                <button
                  onClick={() => setShowNotifications(!showNotifications)}
                  title="Store Notifications"
                  className="relative p-2 bg-purple-800 hover:bg-purple-700 text-purple-100 rounded-xl transition cursor-pointer border border-purple-700"
                >
                  <Bell className="w-4 h-4" />
                  {notifications.filter(n => !n.is_read).length > 0 && (
                    <span className="absolute -top-1 -right-1 bg-amber-500 text-gray-900 text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center animate-pulse">
                      {notifications.filter(n => !n.is_read).length}
                    </span>
                  )}
                </button>

                {showNotifications && (
                  <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full mt-2 w-auto sm:w-96 max-w-[calc(100vw-1.5rem)] bg-white text-gray-900 rounded-2xl shadow-2xl border border-gray-100 py-2 z-50">
                    <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                      <span className="font-bold text-xs text-gray-900">Admin Alerts ({notifications.length})</span>
                      {notifications.filter(n => !n.is_read).length > 0 && (
                        <button
                          onClick={handleMarkAllNotifsRead}
                          className="text-[10px] font-bold text-purple-700 hover:text-purple-900 cursor-pointer"
                        >
                          Mark all as read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 text-xs">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-gray-400 text-xs">No notifications yet.</div>
                      ) : (
                        notifications.map((n, idx) => (
                          <div
                            key={`notif-${n.id ?? idx}-${idx}`}
                            onClick={() => handleMarkNotifRead(n.id)}
                            className={`p-3 hover:bg-purple-50/50 transition cursor-pointer ${
                              !n.is_read ? 'bg-purple-50/60 font-semibold' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-bold text-gray-900 text-xs">{n.title}</span>
                              {!n.is_read && <span className="w-2 h-2 rounded-full bg-purple-600 shrink-0 mt-1"></span>}
                            </div>
                            <p className="text-gray-600 mt-0.5 leading-relaxed text-[11px] font-normal">{n.message}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {onSwitchToCustomerView && (
                <button
                  onClick={onSwitchToCustomerView}
                  className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 bg-purple-800 hover:bg-purple-700 text-purple-100 rounded-xl text-xs font-semibold transition border border-purple-700 cursor-pointer"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-emerald-300" />
                  <span className="hidden sm:inline">Storefront</span>
                </button>
              )}

              <button
                onClick={loadAdminData}
                disabled={loading}
                className="bg-purple-800 hover:bg-purple-700 text-purple-100 p-2 sm:px-3 sm:py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-purple-700"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>

              {onLogout && (
                <button
                  onClick={onLogout}
                  className="bg-purple-950 hover:bg-black text-purple-200 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border border-purple-800"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="relative bg-purple-950/80 border-t border-purple-800/60 overflow-hidden">
          <div className="max-w-7xl mx-auto">
            <nav className="flex space-x-1.5 sm:space-x-2 py-2 px-3 sm:px-6 lg:px-8 text-xs font-semibold whitespace-nowrap overflow-x-auto touch-pan-x scrollbar-none pr-8">
              {[
                { id: 'overview' as AdminTab, label: 'Overview', icon: LayoutDashboard },
                { id: 'orders' as AdminTab, label: 'Orders', icon: Package, badge: pendingOrdersCount },
                { id: 'products' as AdminTab, label: 'Products', icon: ShoppingBag, count: products.length },
                { id: 'inventory' as AdminTab, label: 'Inventory', icon: Boxes, badge: stats?.lowStockItems?.length || 0 },
                { id: 'suppliers' as AdminTab, label: 'Suppliers & PO', icon: Building2 },
                { id: 'riders' as AdminTab, label: 'Delivery Boys', icon: Truck, count: riders.length },
                { id: 'cod' as AdminTab, label: 'COD Cash', icon: Banknote, badge: codPending.length },
                { id: 'delivery' as AdminTab, label: 'Delivery & Slots', icon: MapPin },
                { id: 'categories' as AdminTab, label: 'Categories', icon: FolderKanban },
                { id: 'customers' as AdminTab, label: 'Customers', icon: Users, count: adminCustomers.length },
                { id: 'reviews' as AdminTab, label: 'Reviews', icon: Star },
                { id: 'complaints' as AdminTab, label: 'Complaints', icon: MessageSquare, badge: openComplaintsCount },
                { id: 'settings' as AdminTab, label: 'Settings', icon: Settings },
                { id: 'audit' as AdminTab, label: 'Audit Logs', icon: Activity }
              ].map(tab => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-1.5 sm:py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
                      active ? 'bg-purple-600 text-white font-black shadow-xs' : 'text-purple-200 hover:bg-purple-900/60'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                    {tab.badge && tab.badge > 0 ? (
                      <span className="bg-amber-500 text-gray-900 text-[10px] font-black px-1.5 py-0.2 rounded-full">
                        {tab.badge}
                      </span>
                    ) : tab.count !== undefined ? (
                      <span className="text-[10px] bg-purple-800 text-purple-200 px-1.5 py-0.2 rounded-full font-bold">
                        {tab.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3 py-4 sm:p-6 lg:p-8 flex-1 space-y-5 min-w-0">
        {/* ======================================================== */}
        {/* TAB: OVERVIEW */}
        {/* ======================================================== */}
        {activeTab === 'overview' && (
          <div className="space-y-5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-gray-900">S Kirana Dark-Store Overview</h2>
                <p className="text-xs text-gray-500">Live revenue, orders, stock alerts, Delivery Boys &amp; COD cash status</p>
              </div>
              <div
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                  platformSettings.service_available
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${platformSettings.service_available ? 'bg-emerald-600' : 'bg-red-600'}`} />
                <span>{platformSettings.service_available ? 'Store Accepting Orders' : 'Maintenance Mode Paused'}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {[
                { label: 'Total Revenue', value: `₹${stats?.orders?.total_revenue ?? 0}`, sub: `Today: ₹${stats?.orders?.today_revenue ?? 0}`, color: 'text-emerald-700', tab: 'orders' as AdminTab },
                { label: 'Unreconciled COD', value: `₹${stats?.orders?.unreconciled_cash ?? totalUnreconciledCash}`, sub: `${codPending.length} riders holding cash`, color: 'text-amber-700', tab: 'cod' as AdminTab },
                { label: 'Pending Dispatch', value: pendingOrdersCount, sub: `${orders.filter(o => o.status === 'dispatched').length} out for delivery`, color: 'text-blue-700', tab: 'orders' as AdminTab },
                { label: 'Total Orders', value: stats?.orders?.total_orders ?? orders.length, sub: `${stats?.orders?.delivered_count ?? 0} delivered`, color: 'text-purple-900', tab: 'orders' as AdminTab },
                { label: 'Catalog SKUs', value: products.length, sub: `${products.filter(p => p.is_active !== false && Number(p.stock) > 0).length} in stock`, color: 'text-indigo-900', tab: 'products' as AdminTab },
                { label: 'Low Stock Alerts', value: stats?.lowStockItems?.length ?? 0, sub: `${stats?.inventory?.out_of_stock ?? 0} out of stock`, color: 'text-red-600', tab: 'inventory' as AdminTab },
                { label: 'Delivery Boys', value: riders.filter(r => r.is_active).length, sub: `${riders.length} total accounts`, color: 'text-emerald-800', tab: 'riders' as AdminTab },
                { label: 'Suppliers & Customers', value: `${suppliers.length} / ${adminCustomers.length}`, sub: `${openComplaintsCount} open complaints`, color: 'text-gray-900', tab: 'suppliers' as AdminTab }
              ].map(m => (
                <button
                  key={m.label}
                  type="button"
                  onClick={() => setActiveTab(m.tab)}
                  className="bg-white p-3.5 rounded-2xl border border-gray-200 shadow-xs text-left hover:border-purple-300 transition cursor-pointer min-w-0"
                >
                  <div className="text-[10px] sm:text-[11px] font-bold text-gray-500 uppercase truncate">{m.label}</div>
                  <div className={`text-xl sm:text-2xl font-black mt-1 ${m.color}`}>{m.value}</div>
                  <div className="text-[10px] text-gray-400 truncate mt-0.5">{m.sub}</div>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Low Stock Quick Card */}
              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-gray-900 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                    <span>Low Stock Alerts ({stats?.lowStockItems?.length ?? 0})</span>
                  </h3>
                  <button onClick={() => setActiveTab('inventory')} className="text-xs font-bold text-purple-700 hover:underline cursor-pointer">
                    Manage Inventory →
                  </button>
                </div>
                {!stats?.lowStockItems || stats.lowStockItems.length === 0 ? (
                  <div className="p-4 bg-gray-50 rounded-xl text-xs text-gray-500 text-center">All products are well stocked.</div>
                ) : (
                  <div className="space-y-2">
                    {stats.lowStockItems.slice(0, 5).map((item, idx) => (
                      <div key={`low-${item.id ?? idx}-${idx}`} className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center justify-between text-xs">
                        <div>
                          <div className="font-bold text-gray-900">{item.name}</div>
                          <div className="text-[11px] text-gray-500">{item.unit}</div>
                        </div>
                        <span className="font-black text-red-700 bg-red-50 px-2 py-0.5 rounded-lg">{item.stock} left</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Open Complaints Quick Card */}
              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-gray-900 flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-purple-700" />
                    <span>Open Support Tickets ({openComplaintsCount})</span>
                  </h3>
                  <button onClick={() => setActiveTab('complaints')} className="text-xs font-bold text-purple-700 hover:underline cursor-pointer">
                    View All →
                  </button>
                </div>
                {openComplaintsCount === 0 ? (
                  <div className="p-4 bg-gray-50 rounded-xl text-xs text-gray-500 text-center">All reported tickets resolved.</div>
                ) : (
                  <div className="space-y-2">
                    {complaints
                      .filter(c => c.status === 'open' || c.status === 'in_review')
                      .slice(0, 5)
                      .map((c, idx) => (
                        <div key={`open-comp-${c.id ?? idx}-${idx}`} className="p-2.5 bg-gray-50 border border-gray-200 rounded-xl flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-gray-900 truncate">{c.subject}</div>
                            <div className="text-[11px] text-gray-500 truncate">{c.reporter_name} • {c.reporter_role}</div>
                          </div>
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-900 rounded-full text-[10px] font-bold uppercase shrink-0">
                            {c.status.replace('_', ' ')}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: ORDERS & DISPATCH */}
        {/* ======================================================== */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            <div className="bg-white p-3 rounded-2xl border border-gray-200 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5 text-xs">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={e => setOrderSearch(e.target.value)}
                  placeholder="Search order #, customer, phone, address, or rider..."
                  className="w-full pl-9 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-hidden focus:bg-white focus:border-purple-600"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x scrollbar-none">
                {['all', 'placed', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled'].map(status => (
                  <button
                    key={status}
                    onClick={() => setOrderStatusFilter(status)}
                    className={`px-2.5 py-1.5 rounded-xl font-bold capitalize cursor-pointer shrink-0 ${
                      orderStatusFilter === status ? 'bg-purple-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-gray-200 text-gray-500 text-xs">
                No matching orders found.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((order, idx) => {
                  const isFinal = order.status === 'delivered' || order.status === 'cancelled';
                  const activeRiders = riders.filter(r => r.is_active);
                  const currentRiderVal = orderRiderSelect[order.id] ?? (order.rider_id ? String(order.rider_id) : '');

                  return (
                    <div key={`order-${order.id ?? order.order_number ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-sm text-gray-900">#{order.order_number}</span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              order.status === 'delivered'
                                ? 'bg-emerald-100 text-emerald-800'
                                : order.status === 'dispatched'
                                ? 'bg-blue-100 text-blue-800'
                                : order.status === 'cancelled'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {order.status}
                          </span>
                          <span className="bg-purple-50 text-purple-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            {order.time_slot || 'Immediate'}
                          </span>
                        </div>
                        <span className="text-[11px] text-gray-500">
                          {new Date(order.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-gray-50 p-3 rounded-xl">
                        <div>
                          <div className="text-[10px] font-bold uppercase text-gray-400">Customer</div>
                          <div className="font-bold text-gray-900 mt-0.5">{order.customer_name}</div>
                          <div className="text-purple-700 font-semibold font-mono">{order.customer_phone}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase text-gray-400">Delivery Address</div>
                          <div className="text-gray-800 mt-0.5 font-medium">{order.delivery_address}</div>
                          {order.landmark && <div className="text-[11px] text-gray-500">Landmark: {order.landmark}</div>}
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase text-gray-400">COD Total &amp; Rider</div>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="font-black text-base text-emerald-800">₹{order.total_amount}</span>
                            {typeof order.distance_km === 'number' && (
                              <span className="bg-purple-100 text-purple-900 text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                <Navigation className="w-2.5 h-2.5" />
                                <span>{Number(order.distance_km).toFixed(2)} km</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-500">
                            Items ₹{order.subtotal} • Fee ₹{order.delivery_fee}
                            {Number(order.handling_fee || 0) > 0 ? ` • Handling ₹${order.handling_fee}` : ''}
                            {Number(order.tip_amount || 0) > 0 ? ` • Tip ₹${order.tip_amount}` : ''}
                          </div>
                          {order.rider_name && (
                            <div className="text-[11px] font-bold text-emerald-800 mt-0.5">
                              Rider: {order.rider_name} ({order.rider_phone})
                            </div>
                          )}
                        </div>
                      </div>

                      {order.items && order.items.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {order.items.map((it, itIdx) => (
                            <span key={`oitem-${order.id ?? 'o'}-${it.id ?? it.product_id ?? itIdx}-${itIdx}`} className="bg-white border border-gray-200 px-2.5 py-1 rounded-lg text-[11px]">
                              {it.product_name} × <strong>{it.quantity}</strong> = ₹{it.total}
                            </span>
                          ))}
                        </div>
                      )}

                      {!isFinal && (
                        <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={currentRiderVal}
                              onChange={e => setOrderRiderSelect(prev => ({ ...prev, [order.id]: e.target.value }))}
                              className="bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                            >
                              <option value="">-- Select Delivery Boy --</option>
                              {activeRiders.map((r, rIdx) => (
                                <option key={`rider-opt-${r.id ?? rIdx}-${rIdx}`} value={String(r.id)}>
                                  {r.name} ({r.phone})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleAssignRider(order.id)}
                              className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold cursor-pointer"
                            >
                              Assign Rider
                            </button>

                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="0"
                                placeholder={`Fee ₹${order.delivery_fee}`}
                                value={orderFeeOverride[order.id] ?? ''}
                                onChange={e => setOrderFeeOverride(prev => ({ ...prev, [order.id]: e.target.value }))}
                                className="w-24 px-2 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => handleOverrideDeliveryFee(order.id)}
                                className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold cursor-pointer"
                              >
                                Set Fee
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {order.status === 'placed' && (
                              <button
                                type="button"
                                onClick={() => handleStepOrderStatus(order.id, 'confirmed')}
                                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold cursor-pointer"
                              >
                                Confirm Order
                              </button>
                            )}
                            {(order.status === 'placed' || order.status === 'confirmed') && (
                              <button
                                type="button"
                                onClick={() => handleStepOrderStatus(order.id, 'packed')}
                                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold cursor-pointer"
                              >
                                Mark Packed
                              </button>
                            )}
                            {['placed', 'confirmed', 'packed'].includes(order.status) && (
                              <button
                                type="button"
                                onClick={() => handleDispatchWithOtp(order)}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold flex items-center gap-1 cursor-pointer"
                              >
                                <Key className="w-3.5 h-3.5" />
                                <span>Dispatch with OTP</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedOrderDetail(order)}
                              className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Details</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(order.id)}
                              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-xl font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: PRODUCTS CATALOG CRUD */}
        {/* ======================================================== */}
        {activeTab === 'products' && (
          <div className="space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-gray-900">S Kirana Product Catalog ({products.length})</h2>
                <p className="text-xs text-gray-500">Add, edit, set wholesale purchase costs &amp; bulk price slabs, and manage product images</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openCreateProductModal}
                  className="bg-purple-700 hover:bg-purple-800 text-white font-bold px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Product</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  placeholder="Search product name, brand, or category..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs outline-hidden focus:border-purple-600"
                />
              </div>
              <select
                value={productCategoryFilter}
                onChange={e => setProductCategoryFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold"
              >
                <option value="all">All Categories</option>
                {adminCategories.map((c, idx) => (
                  <option key={`cat-filter-${c.id ?? idx}-${idx}`} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1.5">
                {(['all', 'available', 'unavailable'] as const).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setProductAvailabilityFilter(f)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold capitalize cursor-pointer ${
                      productAvailabilityFilter === f
                        ? 'bg-purple-700 text-white'
                        : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const filteredAdminProducts = products.filter(prod => {
                const isAvail = prod.is_active !== false && Number(prod.stock) > 0;
                if (productAvailabilityFilter === 'available' && !isAvail) return false;
                if (productAvailabilityFilter === 'unavailable' && isAvail) return false;
                if (productCategoryFilter !== 'all' && String(prod.category_id) !== productCategoryFilter) return false;
                if (productSearch.trim()) {
                  return matchesProductSearch(prod, productSearch, { includeStoreName: false });
                }
                return true;
              });

              if (filteredAdminProducts.length === 0) {
                return (
                  <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-gray-400 text-xs">
                    No matching products found.
                  </div>
                );
              }

              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredAdminProducts.map((prod, idx) => {
                    const isAvail = prod.is_active !== false && Number(prod.stock) > 0;
                    const busy = moderatingProductId === prod.id;
                    const imgCacheKey = `prod-${prod.id}-${prod.image_url || ''}`;
                    const marginAmt =
                      prod.purchase_cost !== null && prod.purchase_cost !== undefined
                        ? Math.round((Number(prod.price) - Number(prod.purchase_cost)) * 100) / 100
                        : null;

                    return (
                      <div key={`prod-${prod.id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-3.5 flex gap-3 shadow-xs min-w-0">
                        <div className="w-16 h-16 rounded-xl bg-gray-100 border border-gray-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {prod.image_url && !brokenImages[imgCacheKey] ? (
                            <img
                              src={prod.image_url}
                              alt={prod.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                              onError={() => setBrokenImages(prev => ({ ...prev, [imgCacheKey]: true }))}
                            />
                          ) : (
                            <Package className="w-6 h-6 text-gray-400" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-extrabold text-xs sm:text-sm text-gray-900 truncate">{prod.name}</div>
                              <div className="text-[11px] text-gray-500 truncate">
                                {prod.brand ? `${prod.brand} • ` : ''}{prod.category_name || 'Grocery'} • {prod.unit}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${
                                isAvail ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                              }`}
                            >
                              {isAvail ? 'In Stock' : prod.is_active === false ? 'Disabled' : 'Out of Stock'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-black text-gray-900">₹{prod.price}</span>
                            {Number(prod.mrp) > Number(prod.price) && (
                              <span className="text-[11px] text-gray-400 line-through">₹{prod.mrp}</span>
                            )}
                            <span className="text-[11px] font-semibold text-gray-600">Stock: {prod.stock}</span>
                            {marginAmt !== null && (
                              <span className="text-[10px] font-bold bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded">
                                Cost ₹{prod.purchase_cost} • Margin ₹{marginAmt}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => openEditProductModal(prod)}
                              className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                const nextStatus = prod.is_active === false;
                                setModeratingProductId(prod.id);
                                try {
                                  await api.adminUpdateProductStatus(prod.id, nextStatus);
                                  showToast(nextStatus ? `${prod.name} enabled.` : `${prod.name} disabled.`);
                                  await loadAdminData();
                                } catch (err: any) {
                                  showToast(err?.message || 'Failed to update product status.', 'error');
                                } finally {
                                  setModeratingProductId(null);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                                prod.is_active === false
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {prod.is_active === false ? 'Enable' : 'Disable'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirmDialog({
                                  title: 'Delete Product?',
                                  message: `Remove "${prod.name}" from catalog?`,
                                  onConfirm: async () => {
                                    setModeratingProductId(prod.id);
                                    try {
                                      await api.adminDeleteProduct(prod.id);
                                      showToast(`${prod.name} removed.`);
                                      await loadAdminData();
                                    } catch (err: any) {
                                      showToast(err?.message || 'Failed to delete product.', 'error');
                                    } finally {
                                      setModeratingProductId(null);
                                    }
                                  }
                                })
                              }
                              className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: INVENTORY & STOCK LOGS */}
        {/* ======================================================== */}
        {activeTab === 'inventory' && (
          <div className="space-y-5">
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
              <h3 className="font-extrabold text-sm text-gray-900">Quick Stock Adjustment</h3>
              <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto text-xs">
                {products.map((p, idx) => (
                  <div key={`inv-prod-${p.id ?? idx}-${idx}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-gray-900">{p.name}</div>
                      <div className="text-[11px] text-gray-500">
                        {p.unit} • Current Stock: <strong className={Number(p.stock) <= 10 ? 'text-red-600' : 'text-emerald-700'}>{p.stock}</strong>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        placeholder={String(p.stock)}
                        value={stockAdjustMap[p.id] ?? ''}
                        onChange={e => setStockAdjustMap(prev => ({ ...prev, [p.id]: e.target.value }))}
                        className="w-24 px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleQuickStockSave(p)}
                        className="px-3 py-1.5 bg-purple-700 hover:bg-purple-800 text-white rounded-xl font-bold text-xs cursor-pointer"
                      >
                        Update
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
              <h3 className="font-extrabold text-sm text-gray-900">Inventory Movement Logs</h3>
              <div className="divide-y divide-gray-100 text-xs max-h-96 overflow-y-auto">
                {inventoryLogs.length === 0 ? (
                  <div className="py-6 text-center text-gray-400 text-xs">No stock movement logs recorded yet.</div>
                ) : (
                  inventoryLogs.map((log, idx) => (
                    <div key={`inv-log-${log.id ?? idx}-${idx}`} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-gray-900">{log.product_name}</span>
                        <span className="text-gray-500 text-[11px] ml-2">({log.notes || log.change_type})</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className={`font-black text-xs ${log.quantity_change > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                          {log.quantity_change > 0 ? `+${log.quantity_change}` : log.quantity_change}
                        </span>
                        <span className="text-[11px] text-gray-500 font-semibold">After: {log.stock_after}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: SUPPLIERS & PURCHASE ORDERS */}
        {/* ======================================================== */}
        {activeTab === 'suppliers' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Suppliers Column */}
            <div className="space-y-4">
              <form onSubmit={handleCreateSupplier} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3 text-xs">
                <h3 className="font-extrabold text-sm text-gray-900">Add Wholesale Supplier</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Supplier / Wholesaler Name"
                    value={supplierForm.name}
                    onChange={e => setSupplierForm({ ...supplierForm, name: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="tel"
                    required
                    placeholder="Mobile Number"
                    value={supplierForm.phone}
                    onChange={e => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="text"
                    placeholder="Contact Person"
                    value={supplierForm.contact_person}
                    onChange={e => setSupplierForm({ ...supplierForm, contact_person: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="text"
                    placeholder="City / Market"
                    value={supplierForm.city}
                    onChange={e => setSupplierForm({ ...supplierForm, city: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Address / GSTIN (Optional)"
                  value={supplierForm.address}
                  onChange={e => setSupplierForm({ ...supplierForm, address: e.target.value })}
                  className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                />
                <button
                  type="submit"
                  disabled={savingSupplier}
                  className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingSupplier ? 'Adding...' : 'Add Supplier'}
                </button>
              </form>

              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-2.5">
                <h3 className="font-extrabold text-sm text-gray-900">Suppliers ({suppliers.length})</h3>
                {suppliers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-gray-400">No suppliers registered yet.</div>
                ) : (
                  <div className="divide-y divide-gray-100 text-xs">
                    {suppliers.map((s, idx) => (
                      <div key={`sup-${s.id ?? idx}-${idx}`} className="py-2.5 space-y-0.5">
                        <div className="font-extrabold text-gray-900">{s.name}</div>
                        <div className="text-[11px] text-gray-600">
                          {s.contact_person ? `${s.contact_person} • ` : ''}{s.phone} {s.city ? `• ${s.city}` : ''}
                        </div>
                        {s.address && <div className="text-[11px] text-gray-400">{s.address}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Purchase Orders Column */}
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-extrabold text-sm text-gray-900">Purchase Orders ({purchaseOrders.length})</h3>
                    <p className="text-[11px] text-gray-500">Receiving a PO automatically increments product stock</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPoSupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
                      setPoModalOpen(true);
                    }}
                    className="px-3 py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer"
                  >
                    <ClipboardList className="w-4 h-4" />
                    <span>New PO</span>
                  </button>
                </div>

                {purchaseOrders.length === 0 ? (
                  <div className="p-6 text-center text-xs text-gray-400">No purchase orders created yet.</div>
                ) : (
                  <div className="divide-y divide-gray-100 text-xs">
                    {purchaseOrders.map((po, idx) => (
                      <div key={`po-${po.id ?? idx}-${idx}`} className="py-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-black text-gray-900">{po.po_number}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                po.status === 'received' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {po.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-gray-600 mt-0.5">
                            {po.supplier_name} • Total: <strong>₹{po.total_amount}</strong>
                          </div>
                          {po.notes && <div className="text-[10px] text-gray-400">{po.notes}</div>}
                        </div>
                        {po.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleReceivePo(po)}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs cursor-pointer"
                          >
                            Receive Stock
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: DELIVERY BOYS (RIDERS) */}
        {/* ======================================================== */}
        {activeTab === 'riders' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-gray-900">Delivery Boys ({riders.length})</h2>
                <p className="text-xs text-gray-500">Manage S Kirana delivery riders, active status, cash in hand, and passwords</p>
              </div>
              <button
                type="button"
                onClick={() => setRiderModalOpen(true)}
                className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Delivery Boy</span>
              </button>
            </div>

            {riders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-xs text-gray-400">
                No Delivery Boys registered yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {riders.map((rider, idx) => (
                  <div key={`rider-${rider.id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-sm text-gray-900">{rider.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              rider.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {rider.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <div className="text-purple-700 font-semibold font-mono flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          <span>{rider.phone}</span>
                        </div>
                        {rider.address && <div className="text-[11px] text-gray-500 mt-0.5">{rider.address}</div>}
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-gray-400 uppercase font-bold">Cash in Hand</div>
                        <div className="text-base font-black text-amber-800">₹{rider.cash_in_hand ?? 0}</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
                      <span className="text-[11px] text-gray-600 font-semibold">
                        Active: <strong>{rider.active_deliveries}</strong> • Delivered: <strong>{rider.delivered_count ?? 0}</strong>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResetRiderTarget(rider);
                            setResetRiderPass('');
                          }}
                          className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-lg font-bold text-[11px] cursor-pointer"
                        >
                          Reset Password
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleRiderActive(rider)}
                          className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                            rider.is_active
                              ? 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          {rider.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: COD RECONCILIATION */}
        {/* ======================================================== */}
        {activeTab === 'cod' && (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-extrabold text-gray-900">COD Cash Reconciliation</h2>
              <p className="text-xs text-gray-500">Collect and settle Cash on Delivery held by Delivery Boys</p>
            </div>

            {codPending.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-xs text-gray-400">
                All COD cash collected by Delivery Boys has been reconciled!
              </div>
            ) : (
              <div className="space-y-3">
                {codPending.map((item, idx) => (
                  <div key={`cod-${item.rider_id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-amber-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-extrabold text-sm text-gray-900">{item.rider_name}</div>
                      <div className="text-purple-700 font-mono font-semibold">{item.rider_phone}</div>
                      <div className="text-[11px] text-gray-600 mt-1">
                        Unreconciled Delivered Orders: <strong>{item.unreconciled_order_count}</strong>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-lg text-amber-900 bg-amber-50 px-3 py-1 rounded-xl border border-amber-200">
                        ₹{item.total_cash_pending}
                      </span>
                      <input
                        type="text"
                        placeholder="Handover receipt note (optional)"
                        value={codNotesByRider[item.rider_id] ?? ''}
                        onChange={e => setCodNotesByRider(prev => ({ ...prev, [item.rider_id]: e.target.value }))}
                        className="p-2 bg-gray-50 border border-gray-200 rounded-xl text-xs w-48"
                      />
                      <button
                        type="button"
                        onClick={() => handleReconcileRiderCod(item.rider_id)}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl cursor-pointer"
                      >
                        Reconcile Cash
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: DARK-STORE DELIVERY SETTINGS & SLOTS */}
        {/* ======================================================== */}
        {activeTab === 'delivery' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveDeliverySettings} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-4 text-xs">
              <div>
                <h3 className="font-extrabold text-sm text-gray-900">Dark-Store Location &amp; Delivery Fees</h3>
                <p className="text-[11px] text-gray-500">Pin S Kirana’s dark store and configure slabs, per-km rate, free threshold &amp; radius</p>
              </div>

              <div className="space-y-2">
                <label className="block text-[10px] font-bold text-gray-600">Warehouse Address</label>
                <input
                  type="text"
                  value={deliverySettings.warehouse_address}
                  onChange={e => setDeliverySettings({ ...deliverySettings, warehouse_address: e.target.value })}
                  className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                />
                <OsmMapPicker
                  lat={deliverySettings.warehouse_lat || 20.483}
                  lng={deliverySettings.warehouse_lng || 77.49}
                  pinColor="purple"
                  pinLabel="S Kirana Warehouse"
                  heightClass="h-44"
                  isLocationConfirmed={true}
                  onChange={(newLat, newLng, displayAddress) => {
                    setDeliverySettings(prev => ({
                      ...prev,
                      warehouse_lat: newLat,
                      warehouse_lng: newLng,
                      ...(displayAddress ? { warehouse_address: displayAddress.split(',').slice(0, 4).join(', ') } : {})
                    }));
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Pricing Mode</label>
                  <select
                    value={deliverySettings.delivery_pricing_mode}
                    onChange={e =>
                      setDeliverySettings({
                        ...deliverySettings,
                        delivery_pricing_mode: e.target.value as 'slabs' | 'per_km'
                      })
                    }
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  >
                    <option value="slabs">Distance Slabs</option>
                    <option value="per_km">Per-KM Rate</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Min Order (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={deliverySettings.min_order_amount}
                    onChange={e => setDeliverySettings({ ...deliverySettings, min_order_amount: Number(e.target.value) })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Free Delivery ≥ (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={deliverySettings.free_delivery_threshold}
                    onChange={e => setDeliverySettings({ ...deliverySettings, free_delivery_threshold: Number(e.target.value) })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Max Distance (km)</label>
                  <input
                    type="number"
                    min="1"
                    value={deliverySettings.max_delivery_distance_km}
                    onChange={e => setDeliverySettings({ ...deliverySettings, max_delivery_distance_km: Number(e.target.value) })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Handling Fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={deliverySettings.handling_fee}
                    onChange={e => setDeliverySettings({ ...deliverySettings, handling_fee: Number(e.target.value) })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Default Fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={deliverySettings.default_delivery_fee}
                    onChange={e => setDeliverySettings({ ...deliverySettings, default_delivery_fee: Number(e.target.value) })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                {deliverySettings.delivery_pricing_mode === 'per_km' && (
                  <>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-600 mb-1">Base Fee (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={deliverySettings.base_delivery_fee}
                        onChange={e => setDeliverySettings({ ...deliverySettings, base_delivery_fee: Number(e.target.value) })}
                        className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-600 mb-1">Per-KM Rate (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={deliverySettings.per_km_rate}
                        onChange={e => setDeliverySettings({ ...deliverySettings, per_km_rate: Number(e.target.value) })}
                        className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                      />
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 mb-1">Serviceable Areas (comma-separated)</label>
                <input
                  type="text"
                  value={deliveryAreasText}
                  onChange={e => setDeliveryAreasText(e.target.value)}
                  placeholder="e.g. Main Market, Civil Lines, Station Road"
                  className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                />
              </div>

              {deliverySettings.delivery_pricing_mode === 'slabs' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-900">Distance Fee Slabs</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDeliverySettings(prev => ({
                          ...prev,
                          delivery_slabs: [...prev.delivery_slabs, { min_km: 0, max_km: 5, fee: 20, label: 'New Slab' }]
                        }))
                      }
                      className="text-[11px] font-bold text-purple-700 hover:underline cursor-pointer"
                    >
                      + Add Slab
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {deliverySettings.delivery_slabs.map((sl, idx) => (
                      <div key={`slab-${idx}-${sl.min_km}-${sl.max_km}`} className="grid grid-cols-12 gap-1.5 items-center">
                        <input
                          type="number"
                          step="0.5"
                          placeholder="Min km"
                          value={sl.min_km}
                          onChange={e => {
                            const next = [...deliverySettings.delivery_slabs];
                            next[idx] = { ...next[idx], min_km: Number(e.target.value) };
                            setDeliverySettings({ ...deliverySettings, delivery_slabs: next });
                          }}
                          className="col-span-2 p-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                        />
                        <input
                          type="number"
                          step="0.5"
                          placeholder="Max km"
                          value={sl.max_km}
                          onChange={e => {
                            const next = [...deliverySettings.delivery_slabs];
                            next[idx] = { ...next[idx], max_km: Number(e.target.value) };
                            setDeliverySettings({ ...deliverySettings, delivery_slabs: next });
                          }}
                          className="col-span-2 p-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                        />
                        <input
                          type="number"
                          placeholder="Fee"
                          value={sl.fee}
                          onChange={e => {
                            const next = [...deliverySettings.delivery_slabs];
                            next[idx] = { ...next[idx], fee: Number(e.target.value) };
                            setDeliverySettings({ ...deliverySettings, delivery_slabs: next });
                          }}
                          className="col-span-2 p-1.5 bg-gray-50 border border-gray-200 rounded-lg font-bold"
                        />
                        <input
                          type="text"
                          placeholder="Label"
                          value={sl.label}
                          onChange={e => {
                            const next = [...deliverySettings.delivery_slabs];
                            next[idx] = { ...next[idx], label: e.target.value };
                            setDeliverySettings({ ...deliverySettings, delivery_slabs: next });
                          }}
                          className="col-span-5 p-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = deliverySettings.delivery_slabs.filter((_, i) => i !== idx);
                            setDeliverySettings({ ...deliverySettings, delivery_slabs: next });
                          }}
                          className="col-span-1 text-red-500 hover:text-red-700 p-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={savingDeliverySettings}
                className="w-full py-2.5 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
              >
                {savingDeliverySettings ? 'Saving Delivery Settings...' : 'Save Delivery Settings'}
              </button>
            </form>

            {/* Delivery Slots Column */}
            <div className="space-y-4">
              <form onSubmit={handleCreateSlot} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-3 text-xs">
                <h3 className="font-extrabold text-sm text-gray-900 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-purple-700" />
                  <span>Add Scheduled Delivery Slot</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Slot Name (e.g. Morning Slot)"
                    value={slotForm.name}
                    onChange={e => setSlotForm({ ...slotForm, name: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Time Window (e.g. 09:00 AM - 12:00 PM)"
                    value={slotForm.time_window}
                    onChange={e => setSlotForm({ ...slotForm, time_window: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="number"
                    min="1"
                    placeholder="Max Orders / Slot"
                    value={slotForm.max_orders_per_slot}
                    onChange={e => setSlotForm({ ...slotForm, max_orders_per_slot: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                  <input
                    type="number"
                    min="1"
                    placeholder="Display Order"
                    value={slotForm.display_order}
                    onChange={e => setSlotForm({ ...slotForm, display_order: e.target.value })}
                    className="p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingSlot}
                  className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingSlot ? 'Adding...' : 'Add Delivery Slot'}
                </button>
              </form>

              <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-2.5 text-xs">
                <h3 className="font-extrabold text-sm text-gray-900">Active &amp; Scheduled Slots ({deliverySlots.length})</h3>
                {deliverySlots.length === 0 ? (
                  <div className="p-6 text-center text-gray-400">No delivery slots configured.</div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {deliverySlots.map((slot, idx) => (
                      <div key={`slot-${slot.id ?? idx}-${idx}`} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-gray-900">{slot.name}</div>
                          <div className="text-[11px] text-gray-500">
                            {slot.time_window} • Max {slot.max_orders_per_slot} orders
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleSlotActive(slot)}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                              slot.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-700'
                            }`}
                          >
                            {slot.is_active ? 'Active' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSlot(slot)}
                            className="p-1.5 text-gray-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: CATEGORIES */}
        {/* ======================================================== */}
        {activeTab === 'categories' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-gray-900">Grocery Categories ({adminCategories.length})</h2>
                <p className="text-xs text-gray-500">Create, edit, reorder, activate/deactivate, or delete unused categories</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingCategory(null);
                  setCategoryForm({ name: '', description: '', display_order: String(adminCategories.length + 1), is_active: true });
                  setCategoryModalOpen(true);
                }}
                className="bg-purple-700 hover:bg-purple-800 text-white font-bold px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Category</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {adminCategories.map((cat, idx) => (
                <div key={`cat-card-${cat.id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-sm text-gray-900 truncate">{cat.name}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          cat.is_active === false ? 'bg-gray-200 text-gray-700' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {cat.is_active === false ? 'Inactive' : 'Active'}
                      </span>
                    </div>
                    {cat.description && <p className="text-[11px] text-gray-500 line-clamp-2">{cat.description}</p>}
                    <div className="text-[10px] text-gray-400">Slug: {cat.slug} • Order: {cat.display_order}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleCategoryActive(cat)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        cat.is_active === false ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {cat.is_active === false ? 'Activate' : 'Deactivate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCategory(cat);
                        setCategoryForm({
                          name: cat.name,
                          description: cat.description || '',
                          display_order: String(cat.display_order || 0),
                          is_active: cat.is_active !== false
                        });
                        setCategoryModalOpen(true);
                      }}
                      className="p-1.5 text-gray-500 hover:text-purple-700 rounded-lg cursor-pointer"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(cat)}
                      className="p-1.5 text-gray-400 hover:text-red-600 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: CUSTOMERS */}
        {/* ======================================================== */}
        {activeTab === 'customers' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h2 className="text-base font-extrabold text-gray-900">Customers ({adminCustomers.length})</h2>
                <p className="text-xs text-gray-500">Order history inspection and customer account controls</p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={e => setCustomerSearch(e.target.value)}
                  placeholder="Search customer name or phone..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs outline-hidden"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              {adminCustomers
                .filter(c => {
                  if (!customerSearch.trim()) return true;
                  const q = customerSearch.toLowerCase();
                  return (
                    (c.name || '').toLowerCase().includes(q) ||
                    (c.phone || '').includes(q) ||
                    (c.masked_phone || '').includes(q)
                  );
                })
                .map((c, idx) => (
                  <div key={`cust-${c.id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm text-gray-900">{c.name || 'Customer'}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.is_active !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                          {c.is_active !== false ? 'Active' : 'Suspended'}
                        </span>
                      </div>
                      <div className="text-purple-700 font-semibold font-mono">{c.masked_phone || c.phone}</div>
                      {(c.masked_address || c.address) && <div className="text-[11px] text-gray-500 truncate">{c.masked_address || c.address}</div>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="bg-gray-50 px-2.5 py-1.5 rounded-xl border border-gray-100">
                        Orders: <strong>{c.order_count}</strong> • Spent: <strong className="text-emerald-700">₹{c.total_spent}</strong>
                      </div>
                      <button
                        type="button"
                        disabled={loadingCustomerDetail}
                        onClick={() => handleOpenCustomerHistory(c.id)}
                        className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>History</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleCustomerActive(c)}
                        className={`px-3 py-1.5 rounded-xl font-bold cursor-pointer ${
                          c.is_active !== false ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {c.is_active !== false ? 'Suspend' : 'Activate'}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: REVIEWS MODERATION */}
        {/* ======================================================== */}
        {activeTab === 'reviews' && (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs divide-y divide-gray-100">
            {reviews.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-xs">No customer product reviews submitted yet.</div>
            ) : (
              reviews.map((rev, idx) => (
                <div key={`rev-${rev.id ?? idx}-${idx}`} className="p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-gray-900">{rev.product_name}</span>
                      <span className="text-amber-500">{'★'.repeat(rev.rating)}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${rev.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                        {rev.status}
                      </span>
                    </div>
                    <p className="text-gray-700 italic">"{rev.review_text}"</p>
                    <div className="text-[10px] text-gray-400">By {rev.customer_name}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {rev.status !== 'approved' && (
                      <button onClick={() => handleModerateReview(rev.id, 'approved')} className="px-3 py-1 bg-emerald-600 text-white rounded-lg font-bold cursor-pointer">
                        Approve
                      </button>
                    )}
                    {rev.status !== 'rejected' && (
                      <button onClick={() => handleModerateReview(rev.id, 'rejected')} className="px-3 py-1 bg-gray-200 text-gray-800 rounded-lg font-bold cursor-pointer">
                        Reject
                      </button>
                    )}
                    <button onClick={() => handleDeleteReview(rev.id)} className="text-gray-400 hover:text-red-600 p-1.5 cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: COMPLAINTS */}
        {/* ======================================================== */}
        {activeTab === 'complaints' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-gray-900">Reported Problems &amp; Complaints ({complaints.length})</h2>
              <div className="flex items-center gap-1.5">
                {(['all', 'open', 'in_review', 'resolved', 'rejected'] as const).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setComplaintFilter(f)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize cursor-pointer ${
                      complaintFilter === f ? 'bg-purple-700 text-white' : 'bg-white border border-gray-200 text-gray-700'
                    }`}
                  >
                    {f.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {complaints.filter(c => complaintFilter === 'all' || c.status === complaintFilter).length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-gray-400 text-xs">
                No complaints matching this filter.
              </div>
            ) : (
              <div className="space-y-3">
                {complaints
                  .filter(c => complaintFilter === 'all' || c.status === complaintFilter)
                  .map((c, idx) => (
                    <div key={`comp-${c.id ?? idx}-${idx}`} className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-sm text-gray-900">{c.subject}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900">
                            {c.status.replace('_', ' ')}
                          </span>
                        </div>
                        <span className="text-[11px] text-gray-400">{new Date(c.created_at).toLocaleString('en-IN')}</span>
                      </div>
                      <p className="text-gray-700 bg-gray-50 p-2.5 rounded-xl border border-gray-100">{c.description}</p>
                      <div className="text-[11px] text-gray-500">
                        Reported by <strong>{c.reporter_name}</strong> ({c.reporter_role} • {c.reporter_phone})
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={complaintNotesById[c.id] ?? ''}
                          onChange={e => setComplaintNotesById(prev => ({ ...prev, [c.id]: e.target.value }))}
                          placeholder="Add admin resolution note..."
                          className="flex-1 p-2 bg-gray-50 border border-gray-200 rounded-xl text-xs"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          {c.status === 'open' && (
                            <button onClick={() => handleUpdateComplaint(c, 'in_review')} className="px-3 py-2 bg-blue-600 text-white rounded-xl font-bold cursor-pointer">
                              In Review
                            </button>
                          )}
                          {c.status !== 'resolved' && (
                            <button onClick={() => handleUpdateComplaint(c, 'resolved')} className="px-3 py-2 bg-emerald-600 text-white rounded-xl font-bold cursor-pointer">
                              Resolve
                            </button>
                          )}
                          {c.status !== 'rejected' && c.status !== 'resolved' && (
                            <button onClick={() => handleUpdateComplaint(c, 'rejected')} className="px-3 py-2 bg-red-50 text-red-700 border border-red-200 rounded-xl font-bold cursor-pointer">
                              Reject
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: SETTINGS & PASSWORD RESETS */}
        {/* ======================================================== */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <form onSubmit={handleSavePlatformSettings} className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs space-y-4 text-xs">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-gray-900">S Kirana Store Settings &amp; Availability</h3>
                  <p className="text-[11px] text-gray-500">Manage storefront name, support contact details, and maintenance status</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Store Name</label>
                  <input
                    type="text"
                    value={platformSettings.platform_name}
                    onChange={e => setPlatformSettings({ ...platformSettings, platform_name: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Service City / Region</label>
                  <input
                    type="text"
                    value={platformSettings.city}
                    onChange={e => setPlatformSettings({ ...platformSettings, city: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Support Phone</label>
                  <input
                    type="text"
                    value={platformSettings.support_phone}
                    onChange={e => setPlatformSettings({ ...platformSettings, support_phone: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Support Email</label>
                  <input
                    type="email"
                    value={platformSettings.support_email}
                    onChange={e => setPlatformSettings({ ...platformSettings, support_email: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 bg-gray-50 rounded-xl border border-gray-200 cursor-pointer">
                <div>
                  <div className="font-bold text-gray-900">Storefront Accepting Orders</div>
                  <div className="text-[11px] text-gray-500">Turn off temporarily during stock counts or maintenance</div>
                </div>
                <input
                  type="checkbox"
                  checked={platformSettings.service_available}
                  onChange={e => setPlatformSettings({ ...platformSettings, service_available: e.target.checked })}
                  className="w-4 h-4 text-purple-700 rounded"
                />
              </label>

              {!platformSettings.service_available && (
                <div>
                  <label className="block text-[10px] font-bold text-red-700 mb-1">Maintenance Notice</label>
                  <input
                    type="text"
                    value={platformSettings.maintenance_message}
                    onChange={e => setPlatformSettings({ ...platformSettings, maintenance_message: e.target.value })}
                    className="w-full p-2 bg-red-50 border border-red-200 rounded-xl text-red-900"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={savingPlatformSettings}
                className="px-5 py-2.5 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
              >
                {savingPlatformSettings ? 'Saving...' : 'Save Store Settings'}
              </button>
            </form>

            {/* Password Reset Requests */}
            <div className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                    <Key className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-gray-900">User Password Reset Requests</h3>
                    <p className="text-[11px] text-gray-500">Issue a new temporary password for customers or Delivery Boys</p>
                  </div>
                </div>
              </div>

              {passwordResetRequests.length === 0 ? (
                <div className="p-6 text-center text-xs text-gray-400 bg-gray-50 rounded-2xl">
                  No password reset requests recorded.
                </div>
              ) : (
                <div className="divide-y divide-gray-100 text-xs">
                  {passwordResetRequests.map((reqItem, idx) => {
                    const isPending = reqItem.status === 'pending';
                    return (
                      <div key={`pwr-${reqItem.id ?? idx}-${idx}`} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-gray-900">{reqItem.name || 'Account User'}</span>
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-50 text-purple-800">
                              {reqItem.role || 'customer'}
                            </span>
                            <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${isPending ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>
                              {reqItem.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-gray-600 font-semibold">Mobile: {reqItem.phone}</div>
                        </div>
                        {isPending ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={resetPassByReqId[reqItem.id] || ''}
                              onChange={e => setResetPassByReqId(prev => ({ ...prev, [reqItem.id]: e.target.value }))}
                              placeholder="New password (min 6 chars)"
                              className="p-2 bg-gray-50 border border-gray-200 rounded-xl text-xs w-44"
                            />
                            <button
                              type="button"
                              disabled={resettingReqId === reqItem.id}
                              onClick={() => handleResolvePasswordReset(reqItem)}
                              className="px-3.5 py-2 bg-purple-700 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
                            >
                              {resettingReqId === reqItem.id ? 'Resetting...' : 'Reset'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">Resolved</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB: AUDIT LOGS */}
        {/* ======================================================== */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-gray-900">Admin Audit Logs ({auditLogs.length})</h2>
                <p className="text-xs text-gray-500">Track inventory adjustments, order dispatches, COD reconciliations &amp; admin edits</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={auditSearch}
                  onChange={e => setAuditSearch(e.target.value)}
                  placeholder="Search logs..."
                  className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs"
                />
                <select
                  value={auditActionFilter}
                  onChange={e => setAuditActionFilter(e.target.value)}
                  className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  <option value="all">All Actions</option>
                  {Array.from(new Set(auditLogs.map(a => a.action).filter(Boolean))).map((action, idx) => (
                    <option key={`act-${action}-${idx}`} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[680px]">
                <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-3">Action</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-3">Target</th>
                    <th className="py-3 px-4">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {auditLogs
                    .filter(log => {
                      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
                      if (auditSearch.trim()) {
                        const q = auditSearch.toLowerCase();
                        return (
                          (log.action || '').toLowerCase().includes(q) ||
                          (log.entity || '').toLowerCase().includes(q) ||
                          (log.details || '').toLowerCase().includes(q)
                        );
                      }
                      return true;
                    })
                    .map((log, idx) => (
                      <tr key={`audit-${log.id ?? idx}-${idx}`} className="hover:bg-gray-50/70">
                        <td className="py-2.5 px-4 text-[11px] text-gray-500 whitespace-nowrap">
                          {new Date(log.created_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 bg-purple-100 text-purple-900 rounded-md font-bold text-[10px]">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] font-semibold text-gray-700">{log.user_role || 'admin'}</td>
                        <td className="py-2.5 px-3 text-[11px] font-mono text-gray-700">
                          {log.entity}{log.entity_id ? `:${log.entity_id}` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-[11px] text-gray-700">{log.details}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {/* ======================================================== */}
      {/* MODAL: ADD / EDIT PRODUCT WITH WHOLESALE & SLABS */}
      {/* ======================================================== */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-gray-100 space-y-4 my-6 max-h-[92vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="font-extrabold text-gray-900 text-base">
                {editingProduct ? `Edit Product — ${editingProduct.name}` : 'Add New Product'}
              </h3>
              <button onClick={() => setProductModalOpen(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Product Name *</label>
                  <input
                    type="text"
                    required
                    value={productForm.name}
                    onChange={e => setProductForm({ ...productForm, name: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Brand</label>
                  <input
                    type="text"
                    value={productForm.brand}
                    onChange={e => setProductForm({ ...productForm, brand: e.target.value })}
                    placeholder="e.g. Aashirvaad / S Kirana Fresh"
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Category *</label>
                  <select
                    required
                    value={productForm.category_id}
                    onChange={e => setProductForm({ ...productForm, category_id: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  >
                    <option value="">-- Select Category --</option>
                    {adminCategories.map((c, idx) => (
                      <option key={`prod-cat-${c.id ?? idx}-${idx}`} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Supplier</label>
                  <select
                    value={productForm.supplier_id}
                    onChange={e => setProductForm({ ...productForm, supplier_id: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  >
                    <option value="">-- Optional Supplier --</option>
                    {suppliers.map((s, idx) => (
                      <option key={`prod-sup-${s.id ?? idx}-${idx}`} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Selling Price (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    required
                    value={productForm.price}
                    onChange={e => setProductForm({ ...productForm, price: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">MRP (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    value={productForm.mrp}
                    onChange={e => setProductForm({ ...productForm, mrp: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Wholesale Cost (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={productForm.purchase_cost}
                    onChange={e => setProductForm({ ...productForm, purchase_cost: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Stock Qty *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    required
                    value={productForm.stock}
                    onChange={e => setProductForm({ ...productForm, stock: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                  />
                </div>
              </div>

              {Number(productForm.price) > 0 && Number(productForm.purchase_cost) > 0 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5 text-[11px] font-bold text-emerald-900">
                  Live Margin: ₹{(Number(productForm.price) - Number(productForm.purchase_cost)).toFixed(2)} (
                  {(((Number(productForm.price) - Number(productForm.purchase_cost)) / Number(productForm.price)) * 100).toFixed(1)}%)
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Unit *</label>
                  <input
                    type="text"
                    required
                    value={productForm.unit}
                    onChange={e => setProductForm({ ...productForm, unit: e.target.value })}
                    placeholder="1 kg / 500 ml / 1 pack"
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Type</label>
                  <select
                    value={productForm.product_type}
                    onChange={e => setProductForm({ ...productForm, product_type: e.target.value as 'packaged' | 'loose' })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                  >
                    <option value="packaged">Packaged</option>
                    <option value="loose">Loose (kg/L)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Min Order Qty</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={productForm.min_order_qty}
                    onChange={e => setProductForm({ ...productForm, min_order_qty: e.target.value })}
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-gray-600 mb-1">Max Order Qty</label>
                  <input
                    type="number"
                    step="0.5"
                    value={productForm.max_order_qty}
                    onChange={e => setProductForm({ ...productForm, max_order_qty: e.target.value })}
                    placeholder="No limit"
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                  />
                </div>
              </div>

              {/* Image Upload & Admin Image Library */}
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-gray-900 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-purple-700" />
                    <span>Product Image</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="px-2.5 py-1 bg-purple-700 hover:bg-purple-800 text-white rounded-lg font-bold text-[11px] cursor-pointer inline-flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>{uploadingProductImg ? 'Uploading...' : 'Upload Photo'}</span>
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleProductFileUpload} />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowImageLibrary(!showImageLibrary)}
                      className="px-2.5 py-1 bg-white border border-gray-300 text-gray-800 rounded-lg font-bold text-[11px] cursor-pointer"
                    >
                      {showImageLibrary ? 'Hide Library' : `Image Library (${adminImages.length})`}
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={productForm.image_url}
                  onChange={e => setProductForm({ ...productForm, image_url: e.target.value })}
                  placeholder="Paste image URL or upload / pick from library above"
                  className="w-full p-2 bg-white border border-gray-200 rounded-xl text-xs"
                />
                {showImageLibrary && adminImages.length > 0 && (
                  <div className="grid grid-cols-5 sm:grid-cols-6 gap-2 max-h-36 overflow-y-auto pt-1">
                    {adminImages.map((img, idx) => (
                      <div key={`img-${img.id ?? idx}-${idx}`} className="relative group">
                        <button
                          type="button"
                          onClick={() => setProductForm(prev => ({ ...prev, image_url: img.image_url }))}
                          className={`w-full aspect-square rounded-lg overflow-hidden border-2 cursor-pointer ${
                            productForm.image_url === img.image_url ? 'border-purple-700' : 'border-gray-200'
                          }`}
                        >
                          <img src={img.image_url} alt="Library item" className="w-full h-full object-cover" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bulk Quantity Price Slabs */}
              <div className="bg-emerald-50/50 border border-emerald-200 rounded-2xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-gray-900 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Quantity Pricing Slabs (Optional)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProductForm(prev => ({
                        ...prev,
                        pricing_slabs: [...prev.pricing_slabs, { min_qty: 2, max_qty: null, price_per_unit: Number(prev.price || 0), label: '' }]
                      }))
                    }
                    className="text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer"
                  >
                    + Add Qty Slab
                  </button>
                </div>
                {productForm.pricing_slabs.map((slab, idx) => (
                  <div key={`pslab-${idx}-${slab.min_qty}`} className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      type="number"
                      step="0.5"
                      placeholder="Min"
                      value={slab.min_qty}
                      onChange={e => {
                        const next = [...productForm.pricing_slabs];
                        next[idx] = { ...next[idx], min_qty: Number(e.target.value) };
                        setProductForm({ ...productForm, pricing_slabs: next });
                      }}
                      className="col-span-2 p-1.5 bg-white border border-gray-200 rounded-lg"
                    />
                    <input
                      type="number"
                      step="0.5"
                      placeholder="Max (opt)"
                      value={slab.max_qty ?? ''}
                      onChange={e => {
                        const next = [...productForm.pricing_slabs];
                        next[idx] = { ...next[idx], max_qty: e.target.value ? Number(e.target.value) : null };
                        setProductForm({ ...productForm, pricing_slabs: next });
                      }}
                      className="col-span-3 p-1.5 bg-white border border-gray-200 rounded-lg"
                    />
                    <input
                      type="number"
                      step="0.01"
                      placeholder="₹/unit"
                      value={slab.price_per_unit}
                      onChange={e => {
                        const next = [...productForm.pricing_slabs];
                        next[idx] = { ...next[idx], price_per_unit: Number(e.target.value) };
                        setProductForm({ ...productForm, pricing_slabs: next });
                      }}
                      className="col-span-3 p-1.5 bg-white border border-gray-200 rounded-lg font-bold"
                    />
                    <input
                      type="text"
                      placeholder="Label"
                      value={slab.label || ''}
                      onChange={e => {
                        const next = [...productForm.pricing_slabs];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setProductForm({ ...productForm, pricing_slabs: next });
                      }}
                      className="col-span-3 p-1.5 bg-white border border-gray-200 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setProductForm(prev => ({
                          ...prev,
                          pricing_slabs: prev.pricing_slabs.filter((_, i) => i !== idx)
                        }))
                      }
                      className="col-span-1 text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={productForm.description}
                  onChange={e => setProductForm({ ...productForm, description: e.target.value })}
                  className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
                />
              </div>

              <label className={`flex items-center gap-2 font-bold ${Number(productForm.stock || 0) <= 0 ? 'text-gray-400 cursor-not-allowed' : 'text-gray-700 cursor-pointer'}`}>
                <input
                  type="checkbox"
                  disabled={Number(productForm.stock || 0) <= 0}
                  checked={Number(productForm.stock || 0) > 0 && productForm.is_active}
                  onChange={e => setProductForm({ ...productForm, is_active: e.target.checked })}
                  className="w-4 h-4 text-purple-700 rounded disabled:opacity-50"
                />
                <span>
                  Product Visible &amp; Active on Storefront
                  {Number(productForm.stock || 0) <= 0 ? ' (Requires stock > 0)' : ''}
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setProductModalOpen(false)} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {savingProduct ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CREATE PURCHASE ORDER */}
      {/* ======================================================== */}
      {poModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-gray-900 text-base">Create Purchase Order</h3>
              <button onClick={() => setPoModalOpen(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePurchaseOrder} className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-gray-600 mb-1">Supplier *</label>
                <select
                  required
                  value={poSupplierId}
                  onChange={e => setPoSupplierId(e.target.value)}
                  className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
                >
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map((s, idx) => (
                    <option key={`po-sup-${s.id ?? idx}-${idx}`} value={String(s.id)}>
                      {s.name} ({s.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-gray-800">Items</span>
                  <button
                    type="button"
                    onClick={() => setPoItems(prev => [...prev, { product_id: '', quantity: '10', cost_price: '' }])}
                    className="text-[11px] font-bold text-purple-700 hover:underline cursor-pointer"
                  >
                    + Add Line Item
                  </button>
                </div>
                {poItems.map((row, idx) => (
                  <div key={`po-item-${idx}-${row.product_id || 'new'}`} className="grid grid-cols-12 gap-1.5 items-center">
                    <select
                      value={row.product_id}
                      onChange={e => {
                        const prod = products.find(pr => pr.id === Number(e.target.value));
                        const next = [...poItems];
                        next[idx] = {
                          ...next[idx],
                          product_id: e.target.value,
                          cost_price: prod?.purchase_cost ? String(prod.purchase_cost) : String(prod?.price || '')
                        };
                        setPoItems(next);
                      }}
                      className="col-span-6 p-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                    >
                      <option value="">Select Product...</option>
                      {products.map((p, pIdx) => (
                        <option key={`po-prod-${p.id ?? pIdx}-${pIdx}`} value={String(p.id)}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="1"
                      placeholder="Qty"
                      value={row.quantity}
                      onChange={e => {
                        const next = [...poItems];
                        next[idx] = { ...next[idx], quantity: e.target.value };
                        setPoItems(next);
                      }}
                      className="col-span-2 p-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                    />
                    <input
                      type="number"
                      min="0.1"
                      step="0.01"
                      placeholder="Cost ₹"
                      value={row.cost_price}
                      onChange={e => {
                        const next = [...poItems];
                        next[idx] = { ...next[idx], cost_price: e.target.value };
                        setPoItems(next);
                      }}
                      className="col-span-3 p-1.5 bg-gray-50 border border-gray-200 rounded-lg font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setPoItems(prev => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <input
                type="text"
                placeholder="Notes (Optional)"
                value={poNotes}
                onChange={e => setPoNotes(e.target.value)}
                className="w-full p-2 bg-gray-50 border border-gray-200 rounded-xl"
              />

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPoModalOpen(false)} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={savingPo} className="px-5 py-2 bg-purple-700 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50">
                  {savingPo ? 'Saving...' : 'Create PO'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADD DELIVERY BOY & RESET RIDER PASSWORD */}
      {/* ======================================================== */}
      {riderModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-gray-900 text-base">Add Delivery Boy</h3>
              <button onClick={() => setRiderModalOpen(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateRider} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Full Name *"
                value={riderForm.name}
                onChange={e => setRiderForm({ ...riderForm, name: e.target.value })}
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <input
                type="tel"
                required
                placeholder="10-digit Mobile Number *"
                value={riderForm.phone}
                onChange={e => setRiderForm({ ...riderForm, phone: e.target.value })}
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Initial Password (min 6 chars) *"
                value={riderForm.password}
                onChange={e => setRiderForm({ ...riderForm, password: e.target.value })}
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <input
                type="text"
                placeholder="Area / Vehicle Note (Optional)"
                value={riderForm.address}
                onChange={e => setRiderForm({ ...riderForm, address: e.target.value })}
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRiderModalOpen(false)} className="px-4 py-2 bg-gray-100 rounded-xl font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={savingRider} className="px-5 py-2 bg-purple-700 text-white font-bold rounded-xl cursor-pointer">
                  {savingRider ? 'Creating...' : 'Create Rider'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetRiderTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <h3 className="font-extrabold text-gray-900 text-base">Reset Rider Password</h3>
            <p className="text-gray-600">
              Set a new password for <strong>{resetRiderTarget.name}</strong> ({resetRiderTarget.phone}).
            </p>
            <form onSubmit={handleResetRiderPassSubmit} className="space-y-3">
              <input
                type="text"
                required
                minLength={6}
                placeholder="New Password (min 6 chars)"
                value={resetRiderPass}
                onChange={e => setResetRiderPass(e.target.value)}
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setResetRiderTarget(null)} className="px-4 py-2 bg-gray-100 rounded-xl font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 bg-purple-700 text-white font-bold rounded-xl cursor-pointer">
                  Save Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADD / EDIT CATEGORY */}
      {/* ======================================================== */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-gray-900 text-base">{editingCategory ? 'Edit Category' : 'Add Grocery Category'}</h3>
              <button onClick={() => setCategoryModalOpen(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCategory} className="space-y-3">
              <input
                type="text"
                required
                value={categoryForm.name}
                onChange={e => setCategoryForm({ ...categoryForm, name: e.target.value })}
                placeholder="Category Name"
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl font-semibold"
              />
              <input
                type="text"
                value={categoryForm.description}
                onChange={e => setCategoryForm({ ...categoryForm, description: e.target.value })}
                placeholder="Description (Optional)"
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl"
              />
              <div className="grid grid-cols-2 gap-2 items-center">
                <input
                  type="number"
                  value={categoryForm.display_order}
                  onChange={e => setCategoryForm({ ...categoryForm, display_order: e.target.value })}
                  className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl font-bold"
                />
                {editingCategory && (
                  <label className="flex items-center gap-2 font-bold text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={categoryForm.is_active}
                      onChange={e => setCategoryForm({ ...categoryForm, is_active: e.target.checked })}
                      className="w-4 h-4 text-purple-700 rounded"
                    />
                    <span>Active</span>
                  </label>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCategoryModalOpen(false)} className="px-4 py-2 bg-gray-100 rounded-xl font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 bg-purple-700 text-white font-bold rounded-xl cursor-pointer">
                  Save Category
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CUSTOMER ORDER HISTORY */}
      {/* ======================================================== */}
      {customerDetailModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-gray-100 space-y-4 my-6 max-h-[92vh] overflow-y-auto text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <h3 className="font-black text-base text-gray-900">{customerDetailModal.customer.name}</h3>
                <div className="text-purple-700 font-semibold font-mono">
                  {customerDetailModal.customer.masked_phone || customerDetailModal.customer.phone}
                </div>
              </div>
              <button onClick={() => setCustomerDetailModal(null)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {customerDetailModal.orders.length === 0 ? (
                <div className="p-4 bg-gray-50 rounded-xl text-center text-gray-400">No orders placed yet.</div>
              ) : (
                customerDetailModal.orders.map((o, idx) => (
                  <div key={`cust-ord-${o.id ?? idx}-${idx}`} className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-black text-gray-900">#{o.order_number}</span>
                      <span className="ml-2 px-2 py-0.5 bg-white border border-gray-200 rounded-full text-[10px] font-bold uppercase">{o.status}</span>
                    </div>
                    <span className="font-black text-emerald-700">₹{o.total_amount}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ORDER DETAIL */}
      {/* ======================================================== */}
      {selectedOrderDetail && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-gray-100 space-y-4 my-6 max-h-[92vh] overflow-y-auto text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <h3 className="font-black text-base text-gray-900">Order #{selectedOrderDetail.order_number}</h3>
                <p className="text-[11px] text-gray-500">
                  Placed {new Date(selectedOrderDetail.created_at).toLocaleString('en-IN')}
                </p>
              </div>
              <button onClick={() => setSelectedOrderDetail(null)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50 p-3 rounded-2xl border border-gray-100">
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase text-gray-400">Customer &amp; Delivery</div>
                <div className="font-bold text-gray-900">{selectedOrderDetail.customer_name}</div>
                <div className="text-purple-700 font-semibold">{selectedOrderDetail.customer_phone}</div>
                <div className="text-gray-600">{selectedOrderDetail.delivery_address}</div>
                {selectedOrderDetail.landmark && <div className="text-gray-500">Landmark: {selectedOrderDetail.landmark}</div>}
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase text-gray-400">Billing &amp; Rider</div>
                <div>Payment: <strong>COD</strong> ({selectedOrderDetail.payment_status || 'pending'})</div>
                <div>Subtotal: ₹{selectedOrderDetail.subtotal} • Fee: ₹{selectedOrderDetail.delivery_fee}</div>
                {Number(selectedOrderDetail.handling_fee || 0) > 0 && <div>Handling: ₹{selectedOrderDetail.handling_fee}</div>}
                {Number(selectedOrderDetail.tip_amount || 0) > 0 && <div>Tip: ₹{selectedOrderDetail.tip_amount}</div>}
                <div className="font-black text-sm text-emerald-700 pt-1">Total: ₹{selectedOrderDetail.total_amount}</div>
              </div>
            </div>
            {selectedOrderDetail.items && selectedOrderDetail.items.length > 0 && (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-2xl overflow-hidden">
                {selectedOrderDetail.items.map((item, idx) => (
                  <div key={`ord-det-it-${item.id ?? item.product_id ?? idx}-${idx}`} className="p-2.5 flex items-center justify-between bg-white">
                    <div>
                      <div className="font-bold text-gray-900">{item.product_name}</div>
                      <div className="text-[10px] text-gray-500">{item.unit} × {item.quantity} @ ₹{item.price}</div>
                    </div>
                    <span className="font-bold text-gray-900">₹{item.total}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

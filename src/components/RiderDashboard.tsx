import React, { useEffect, useState } from 'react';
import {
  Truck,
  Phone,
  MapPin,
  Package,
  Banknote,
  CheckCircle2,
  XCircle,
  RefreshCw,
  LogOut,
  ShoppingBag,
  Key,
  AlertCircle,
  ExternalLink,
  Clock,
  Receipt
} from 'lucide-react';
import { Order, RiderSummary, User } from '../types.ts';
import { api } from '../services/api.ts';

interface RiderDashboardProps {
  currentUser?: User | null;
  onLogout?: () => void;
  onSwitchToCustomerView?: () => void;
}

type RiderTab = 'deliveries' | 'cod';

export const RiderDashboard: React.FC<RiderDashboardProps> = ({
  currentUser,
  onLogout,
  onSwitchToCustomerView,
}) => {
  const [activeTab, setActiveTab] = useState<RiderTab>('deliveries');
  const [orders, setOrders] = useState<Order[]>([]);
  const [codSummary, setCodSummary] = useState<RiderSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [deliveryFilter, setDeliveryFilter] = useState<'active' | 'completed'>('active');

  // 4-Digit OTP Verification Modal
  const [otpModalOrder, setOtpModalOrder] = useState<Order | null>(null);
  const [otpInput, setOtpInput] = useState<string>('');
  const [otpSubmitting, setOtpSubmitting] = useState<boolean>(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  // Report Failed Delivery Modal
  const [failModalOrder, setFailModalOrder] = useState<Order | null>(null);
  const [failReason, setFailReason] = useState<string>('Customer unreachable');
  const [failSubmitting, setFailSubmitting] = useState<boolean>(false);
  const [failError, setFailError] = useState<string | null>(null);

  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  const loadRiderData = async () => {
    setLoading(true);
    try {
      const [assignedRes, summaryRes] = await Promise.all([
        api.getRiderAssignedOrders(),
        api.getRiderCodSummary()
      ]);
      setOrders(Array.isArray(assignedRes) ? assignedRes : []);
      setCodSummary(summaryRes || null);
    } catch (err: any) {
      showToast(err?.message || 'Failed to load assigned deliveries.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRiderData();
  }, []);

  const activeOrders = orders.filter(o => !['delivered', 'cancelled'].includes(o.status));
  const completedOrders = orders.filter(o => ['delivered', 'cancelled'].includes(o.status));
  const displayedOrders = deliveryFilter === 'active' ? activeOrders : completedOrders;

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpModalOrder) return;
    const cleaned = otpInput.replace(/\D/g, '').slice(0, 4);
    if (cleaned.length !== 4) {
      setOtpError('Please enter the customer’s exact 4-digit Delivery OTP.');
      return;
    }
    setOtpSubmitting(true);
    setOtpError(null);
    try {
      const res = await api.riderVerifyOtpDeliver(otpModalOrder.id, cleaned);
      showToast(res.message || `Order #${otpModalOrder.order_number} delivered & COD recorded.`);
      setOtpModalOrder(null);
      setOtpInput('');
      await loadRiderData();
    } catch (err: any) {
      setOtpError(err?.message || 'Invalid OTP. Ask customer to check their S Kirana order screen.');
    } finally {
      setOtpSubmitting(false);
    }
  };

  const handleReportFailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!failModalOrder) return;
    if (!failReason.trim()) {
      setFailError('Please specify a reason for delivery failure.');
      return;
    }
    setFailSubmitting(true);
    setFailError(null);
    try {
      const res = await api.riderReportFailed(failModalOrder.id, failReason.trim());
      showToast(res.message || 'Delivery failure reported to Admin.');
      setFailModalOrder(null);
      setFailReason('Customer unreachable');
      await loadRiderData();
    } catch (err: any) {
      setFailError(err?.message || 'Failed to submit failure report.');
    } finally {
      setFailSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col font-sans text-gray-900 pb-16">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2 ${
            toast.type === 'error' ? 'bg-red-600 text-white' : 'bg-emerald-700 text-white'
          }`}
        >
          {toast.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Header */}
      <header className="bg-emerald-800 text-white sticky top-0 z-40 shadow-md">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="bg-emerald-700 p-2 rounded-2xl border border-emerald-500/40 shrink-0">
              <Truck className="w-6 h-6 text-emerald-100" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight truncate">
                  S Kirana <span className="text-emerald-200">Delivery Boy</span>
                </h1>
              </div>
              <p className="text-[11px] text-emerald-100 truncate">
                {currentUser?.name || 'Delivery Partner'} • {currentUser?.phone || ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onSwitchToCustomerView && (
              <button
                onClick={onSwitchToCustomerView}
                className="px-2.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-emerald-50 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-emerald-600 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Storefront</span>
              </button>
            )}
            <button
              onClick={loadRiderData}
              disabled={loading}
              className="px-2.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 border border-emerald-600 cursor-pointer"
              title="Refresh Assigned Deliveries"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {onLogout && (
              <button
                onClick={onLogout}
                className="px-2.5 py-2 bg-emerald-950 hover:bg-black text-emerald-100 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-emerald-700 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="bg-emerald-900/90 border-t border-emerald-700/60">
          <div className="max-w-5xl mx-auto px-4 flex gap-2 py-2 text-xs font-bold">
            <button
              type="button"
              onClick={() => setActiveTab('deliveries')}
              className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'deliveries'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-emerald-100 hover:bg-emerald-800/60'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>Assigned Deliveries ({activeOrders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('cod')}
              className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'cod'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-emerald-100 hover:bg-emerald-800/60'
              }`}
            >
              <Banknote className="w-4 h-4" />
              <span>COD Cash &amp; Handover</span>
              {Number(codSummary?.summary?.cash_in_hand || 0) > 0 && (
                <span className="bg-amber-400 text-gray-900 text-[10px] font-black px-1.5 py-0.2 rounded-full">
                  ₹{codSummary?.summary?.cash_in_hand}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 py-5 space-y-4">
        {/* Quick Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-gray-200 p-3.5 shadow-xs">
            <div className="text-[10px] font-bold uppercase text-gray-500">Active Deliveries</div>
            <div className="text-xl font-black text-emerald-800 mt-1">{activeOrders.length}</div>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-3.5 shadow-xs">
            <div className="text-[10px] font-bold uppercase text-gray-500">Delivered Orders</div>
            <div className="text-xl font-black text-gray-900 mt-1">{codSummary?.summary?.total_collected_orders ?? completedOrders.filter(o => o.status === 'delivered').length}</div>
          </div>
          <div className="bg-white rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 shadow-xs">
            <div className="text-[10px] font-bold uppercase text-amber-800">COD Cash in Hand</div>
            <div className="text-xl font-black text-amber-900 mt-1">₹{codSummary?.summary?.cash_in_hand ?? 0}</div>
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-3.5 shadow-xs">
            <div className="text-[10px] font-bold uppercase text-gray-500">Total Settled</div>
            <div className="text-xl font-black text-emerald-700 mt-1">₹{codSummary?.summary?.reconciled_amount ?? 0}</div>
          </div>
        </div>

        {/* TAB 1: ASSIGNED DELIVERIES */}
        {activeTab === 'deliveries' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDeliveryFilter('active')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    deliveryFilter === 'active'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white border border-gray-200 text-gray-700'
                  }`}
                >
                  Active ({activeOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDeliveryFilter('completed')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    deliveryFilter === 'completed'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white border border-gray-200 text-gray-700'
                  }`}
                >
                  History ({completedOrders.length})
                </button>
              </div>
            </div>

            {loading ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-xs text-gray-400">
                Loading your deliveries...
              </div>
            ) : displayedOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-2 text-gray-500">
                <Package className="w-10 h-10 mx-auto text-gray-300" />
                <div className="font-bold text-sm text-gray-900">
                  {deliveryFilter === 'active' ? 'No Active Deliveries Assigned' : 'No Delivery History Yet'}
                </div>
                <div className="text-xs">
                  {deliveryFilter === 'active'
                    ? 'When S Kirana Admin assigns and dispatches an order to you, it will appear right here.'
                    : 'Delivered and cancelled orders assigned to you will appear here.'}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {displayedOrders.map(order => {
                  const isDispatched = order.status === 'dispatched';
                  const isDelivered = order.status === 'delivered';
                  const isCancelled = order.status === 'cancelled';
                  const hasCoords =
                    typeof order.customer_lat === 'number' &&
                    typeof order.customer_lng === 'number' &&
                    order.customer_lat !== 0 &&
                    order.customer_lng !== 0;
                  const mapsHref = hasCoords
                    ? `https://www.google.com/maps/search/?api=1&query=${order.customer_lat},${order.customer_lng}`
                    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.delivery_address || '')}`;

                  return (
                    <div
                      key={order.id}
                      className={`bg-white rounded-2xl border p-4 shadow-xs space-y-3 ${
                        isDispatched ? 'border-emerald-300 ring-2 ring-emerald-50' : 'border-gray-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-sm text-gray-900">#{order.order_number}</span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              isDelivered
                                ? 'bg-emerald-100 text-emerald-800'
                                : isDispatched
                                ? 'bg-blue-100 text-blue-800'
                                : isCancelled
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {order.status}
                          </span>
                          {order.time_slot && (
                            <span className="text-[10px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{order.time_slot}</span>
                            </span>
                          )}
                        </div>
                        <div className="bg-amber-50 border border-amber-200 px-3 py-1 rounded-xl text-xs font-black text-amber-900">
                          {isDelivered ? 'Collected' : 'Collect COD'}: ₹{order.total_amount}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="bg-gray-50 p-3 rounded-xl space-y-1.5">
                          <div className="text-[10px] font-bold uppercase text-gray-400">Customer Contact</div>
                          <div className="font-extrabold text-gray-900 text-sm">{order.customer_name}</div>
                          {order.customer_phone && (
                            <a
                              href={`tel:${order.customer_phone}`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>Call {order.customer_phone}</span>
                            </a>
                          )}
                        </div>

                        <div className="bg-gray-50 p-3 rounded-xl space-y-1.5">
                          <div className="text-[10px] font-bold uppercase text-gray-400">Delivery Address</div>
                          <div className="font-semibold text-gray-800 leading-relaxed">{order.delivery_address}</div>
                          {order.landmark && (
                            <div className="text-[11px] text-gray-500">Landmark: {order.landmark}</div>
                          )}
                          <a
                            href={mapsHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-bold text-xs pt-0.5"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>Open Navigation Map</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>

                      {order.items && order.items.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-bold text-gray-700">Items to Handover ({order.items.length}):</div>
                          <div className="flex flex-wrap gap-1.5">
                            {order.items.map((item, idx) => (
                              <span
                                key={item.id ?? `${order.id}-item-${item.product_id}-${idx}`}
                                className="bg-white border border-gray-200 px-2.5 py-1 rounded-lg text-[11px] font-medium text-gray-800"
                              >
                                {item.product_name} × <strong>{item.quantity}</strong> ({item.unit})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {order.failure_reason && !isDelivered && (
                        <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-2.5 text-xs font-semibold">
                          Issue Note: {order.failure_reason}
                        </div>
                      )}

                      {isDispatched && (
                        <div className="pt-2 border-t border-gray-100 flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setOtpModalOrder(order);
                              setOtpInput('');
                              setOtpError(null);
                            }}
                            className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                          >
                            <Key className="w-4 h-4" />
                            <span>Verify 4-Digit OTP &amp; Mark Delivered</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFailModalOrder(order);
                              setFailReason('Customer unreachable');
                              setFailError(null);
                            }}
                            className="py-2.5 px-4 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>Report Failed Delivery</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: COD CASH & HANDOVER */}
        {activeTab === 'cod' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-extrabold text-sm text-gray-900">Unreconciled COD Orders</h2>
                  <p className="text-xs text-gray-500">Cash collected from delivered orders pending handover to Admin</p>
                </div>
                <span className="bg-amber-100 text-amber-900 font-black text-xs px-3 py-1 rounded-full">
                  ₹{codSummary?.summary?.cash_in_hand ?? 0} Pending
                </span>
              </div>

              {!codSummary || codSummary.pendingOrders.length === 0 ? (
                <div className="p-6 bg-gray-50 rounded-xl text-center text-xs text-gray-400">
                  No pending COD cash to reconcile. All collected cash is settled!
                </div>
              ) : (
                <div className="divide-y divide-gray-100 text-xs">
                  {codSummary.pendingOrders.map(po => (
                    <div key={po.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-gray-900">#{po.order_number} • {po.customer_name}</div>
                        <div className="text-[11px] text-gray-500">
                          Delivered {po.cod_collected_at ? new Date(po.cod_collected_at).toLocaleString('en-IN') : ''}
                        </div>
                      </div>
                      <span className="font-black text-amber-900 text-sm">₹{po.total_amount}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-emerald-700" />
                <h2 className="font-extrabold text-sm text-gray-900">Admin Cash Handover Receipts</h2>
              </div>

              {!codSummary?.reconciliations || codSummary.reconciliations.length === 0 ? (
                <div className="p-6 bg-gray-50 rounded-xl text-center text-xs text-gray-400">
                  No COD reconciliations recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-gray-100 text-xs">
                  {codSummary.reconciliations.map(rec => (
                    <div key={rec.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-gray-900">{rec.reconciliation_number}</div>
                        <div className="text-[11px] text-gray-500">
                          {rec.order_count} orders • {new Date(rec.created_at).toLocaleString('en-IN')}
                        </div>
                        {rec.notes && <div className="text-[11px] text-gray-600">{rec.notes}</div>}
                      </div>
                      <span className="font-black text-emerald-700 text-sm">₹{rec.total_amount}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* MODAL: VERIFY 4-DIGIT OTP & DELIVER */}
      {otpModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 space-y-4">
            <div className="space-y-1">
              <h3 className="font-extrabold text-gray-900 text-base">Verify 4-Digit Delivery OTP</h3>
              <p className="text-xs text-gray-600">
                Collect <strong>₹{otpModalOrder.total_amount} COD cash</strong> from <strong>{otpModalOrder.customer_name}</strong> and enter the 4-digit OTP shown on their screen.
              </p>
            </div>

            <form onSubmit={handleVerifyOtpSubmit} className="space-y-3 text-xs">
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                required
                autoFocus
                value={otpInput}
                onChange={e => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Enter 4-digit OTP"
                className="w-full py-3 px-4 text-center text-2xl font-black tracking-[0.4em] bg-gray-50 border border-gray-300 focus:border-emerald-600 rounded-2xl outline-hidden"
              />

              {otpError && (
                <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-xl font-semibold flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{otpError}</span>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOtpModalOrder(null)}
                  className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={otpSubmitting || otpInput.length !== 4}
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {otpSubmitting ? 'Verifying...' : 'Confirm Delivered'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: REPORT FAILED DELIVERY */}
      {failModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-100 space-y-4">
            <div className="space-y-1">
              <h3 className="font-extrabold text-gray-900 text-base">Report Delivery Issue</h3>
              <p className="text-xs text-gray-600">
                Order <strong>#{failModalOrder.order_number}</strong> • Select or describe why delivery could not be completed.
              </p>
            </div>

            <form onSubmit={handleReportFailSubmit} className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Customer unreachable',
                  'Phone switched off',
                  'Address not found',
                  'Customer refused COD'
                ].map(chip => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setFailReason(chip)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      failReason === chip
                        ? 'bg-red-50 border-red-300 text-red-700'
                        : 'bg-gray-50 border-gray-200 text-gray-700'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <textarea
                rows={2}
                required
                value={failReason}
                onChange={e => setFailReason(e.target.value)}
                placeholder="Additional details for Admin..."
                className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs"
              />
              {failError && (
                <div className="p-2 bg-red-50 border border-red-200 text-red-700 rounded-xl font-semibold">
                  {failError}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setFailModalOrder(null)}
                  className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={failSubmitting}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {failSubmitting ? 'Submitting...' : 'Submit Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

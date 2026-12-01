import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Barcode,
  CreditCard,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";

interface PosBatchResult {
  batch_id: number;
  medicine_id: number;
  medicine_name: string;
  brand_name: string;
  generic_name: string;
  strength: string;
  dosage_form: string;
  hsn_code?: string | null;
  barcode?: string | null;
  batch_number: string;
  expiry_date: string;
  quantity_available: number;
  selling_price: number;
  mrp: number;
  gst_percent: number;
  requires_prescription: boolean;
}

interface CartItem extends PosBatchResult {
  quantity: number;
  gst_override: number;
  discount_amount: number;
}

interface SaleDetail {
  id: number;
  invoice_number: string;
  customer_name: string;
  customer_phone?: string | null;
  subtotal: number;
  discount_percent: number;
  discount_amount: number;
  gst_amount: number;
  grand_total: number;
  payment_method: string;
  payment_reference?: string | null;
  amount_paid: number;
  change_given: number;
  status: string;
  created_at: string;
  pharmacy: {
    shop_name: string;
    address: string;
    city: string;
    phone: string;
    gstin: string;
    dl_number_1: string;
    invoice_footer: string;
  };
  items: Array<{
    id: number;
    medicine_id: number;
    medicine_name: string;
    strength: string;
    hsn_code?: string | null;
    batch_number: string;
    expiry_date: string;
    quantity: number;
    returned_quantity: number;
    unit_price: number;
    discount_amount: number;
    gst_percent: number;
    gst_amount: number;
    line_total: number;
  }>;
}

interface SaleListItem {
  id: number;
  invoice_number: string;
  customer_name: string;
  customer_phone?: string | null;
  grand_total: number;
  gst_amount: number;
  payment_method: string;
  status: string;
  created_at: string;
}

export default function PosPage() {
  const { hasPermission } = useAuth();
  const canReturn = hasPermission("pos.return");

  const [tab, setTab] = useState<"pos" | "history">("pos");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PosBatchResult[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [customerName, setCustomerName] = useState("Walk-in Customer");
  const [customerPhone, setCustomerPhone] = useState("");
  const [discountPercent, setDiscountPercent] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi" | "card">("cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [amountPaid, setAmountPaid] = useState<string>("");

  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [invoiceModal, setInvoiceModal] = useState<SaleDetail | null>(null);

  // History & Return state
  const [salesHistory, setSalesHistory] = useState<SaleListItem[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [returnSale, setReturnSale] = useState<SaleDetail | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({});
  const [returnReason, setReturnReason] = useState("");

  const searchBatches = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: PosBatchResult[] }>(
        `/sales/pos-search?q=${encodeURIComponent(query.trim())}`
      );
      setResults(res.items);
    } catch {
      setResults([]);
    }
  }, [query]);

  useEffect(() => {
    const t = setTimeout(() => void searchBatches(), 150);
    return () => clearTimeout(t);
  }, [searchBatches]);

  const loadHistory = useCallback(async () => {
    try {
      const qs = historySearch.trim()
        ? `?search=${encodeURIComponent(historySearch.trim())}`
        : "";
      const res = await apiFetch<{ items: SaleListItem[] }>(`/sales${qs}`);
      setSalesHistory(res.items);
    } catch {
      // Ignore
    }
  }, [historySearch]);

  useEffect(() => {
    if (tab === "history") void loadHistory();
  }, [tab, loadHistory]);

  const addToCart = (item: PosBatchResult) => {
    setBanner(null);
    setCart((prev) => {
      const existing = prev.find((c) => c.batch_id === item.batch_id);
      if (existing) {
        if (existing.quantity >= item.quantity_available) {
          setBanner({
            type: "error",
            text: `Maximum available stock (${item.quantity_available}) reached for ${item.medicine_name} (${item.batch_number}).`,
          });
          return prev;
        }
        return prev.map((c) =>
          c.batch_id === item.batch_id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          ...item,
          quantity: 1,
          gst_override: item.gst_percent,
          discount_amount: 0,
        },
      ];
    });
  };

  const handleBarcodeEnter = (e: FormEvent) => {
    e.preventDefault();
    if (results.length > 0 && query.trim()) {
      addToCart(results[0]);
      setQuery("");
    }
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let totalDiscount = 0;
    let totalGst = 0;
    for (const c of cart) {
      const gross = c.selling_price * c.quantity;
      const lineDisc = Math.min(c.discount_amount, gross);
      const afterLine = gross - lineDisc;
      const afterInv = afterLine * (1 - discountPercent / 100);
      const gst = afterInv * (c.gst_override / 100);
      subtotal += gross;
      totalDiscount += lineDisc + (afterLine - afterInv);
      totalGst += gst;
    }
    const grandTotal = Math.round((subtotal - totalDiscount + totalGst) * 100) / 100;
    const paidNum = amountPaid !== "" ? Number(amountPaid) : grandTotal;
    const change = Math.max(0, paidNum - grandTotal);
    return { subtotal, totalDiscount, totalGst, grandTotal, paidNum, change };
  }, [cart, discountPercent, amountPaid]);

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setSubmitting(true);
    setBanner(null);
    try {
      const created = await apiFetch<SaleDetail>("/sales", {
        method: "POST",
        body: JSON.stringify({
          customer_name: customerName || "Walk-in Customer",
          customer_phone: customerPhone || null,
          discount_percent: Number(discountPercent),
          payment_method: paymentMethod,
          payment_reference: paymentRef || null,
          amount_paid: totals.paidNum,
          items: cart.map((c) => ({
            batch_id: c.batch_id,
            quantity: c.quantity,
            discount_amount: c.discount_amount,
            gst_percent: c.gst_override,
          })),
        }),
      });
      setCart([]);
      setCustomerName("Walk-in Customer");
      setCustomerPhone("");
      setDiscountPercent(0);
      setPaymentRef("");
      setAmountPaid("");
      setInvoiceModal(created);
      await searchBatches();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Billing failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const openSaleDetail = async (id: number) => {
    try {
      const detail = await apiFetch<SaleDetail>(`/sales/${id}`);
      setInvoiceModal(detail);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load invoice",
      });
    }
  };

  const openReturnModal = async (id: number) => {
    try {
      const detail = await apiFetch<SaleDetail>(`/sales/${id}`);
      setReturnSale(detail);
      const init: Record<number, number> = {};
      for (const it of detail.items) {
        init[it.id] = 0;
      }
      setReturnQtys(init);
      setReturnReason("");
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load sale for return",
      });
    }
  };

  const handleProcessReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!returnSale) return;
    const items = Object.entries(returnQtys)
      .filter(([, qty]) => qty > 0)
      .map(([saleItemId, quantity]) => ({
        sale_item_id: Number(saleItemId),
        quantity,
      }));
    if (items.length === 0) return;

    try {
      await apiFetch<SaleDetail>(`/sales/${returnSale.id}/return`, {
        method: "POST",
        body: JSON.stringify({
          refund_method: "cash",
          reason: returnReason || null,
          items,
        }),
      });
      setBanner({
        type: "success",
        text: `Processed sales return for ${returnSale.invoice_number} and restored stock.`,
      });
      setReturnSale(null);
      await loadHistory();
      await searchBatches();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to process return",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Smart Billing & POS</h2>
          <p className="text-sm text-slate-500">
            FEFO batch billing with automatic stock & expiry enforcement.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-white p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setTab("pos")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "pos" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            POS Counter
          </button>
          <button
            type="button"
            onClick={() => setTab("history")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "history" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Sales History & Returns
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`no-print rounded-xl px-4 py-3 text-sm border ${
            banner.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-[#087F5B]"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {banner.text}
        </div>
      )}

      {tab === "pos" && (
        <div className="no-print grid xl:grid-cols-12 gap-6">
          {/* Medicine / Batch Picker */}
          <div className="xl:col-span-7 rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
            <form onSubmit={handleBarcodeEnter} className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search medicine, generic, batch #, or scan barcode (Press Enter to add)..."
                className="w-full pl-9 pr-9 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#087F5B]/20 focus:border-[#087F5B]"
              />
              <Barcode className="h-4 w-4 text-[#087F5B] absolute right-3 top-1/2 -translate-y-1/2" />
            </form>

            <div className="overflow-y-auto max-h-[540px] divide-y divide-slate-100">
              {results.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  No sellable non-expired batches found.
                </div>
              ) : (
                results.map((item) => (
                  <div
                    key={item.batch_id}
                    className="py-3 px-2 flex items-center justify-between gap-3 hover:bg-slate-50 rounded-xl"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0F172A] truncate">
                        {item.medicine_name} {item.strength}
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          ({item.dosage_form})
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Batch: <span className="font-mono font-medium">{item.batch_number}</span> •
                        Exp: {item.expiry_date} • Avail:{" "}
                        <strong className="text-[#087F5B]">{item.quantity_available}</strong>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-sm font-bold text-[#0F172A]">
                          ₹{item.selling_price.toFixed(2)}
                        </div>
                        <div className="text-[10px] text-slate-400">GST {item.gst_percent}%</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className="px-3 py-1.5 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-xs font-semibold"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Cart & Checkout */}
          <div className="xl:col-span-5 rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Billing Cart ({cart.length})
                </h3>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    Clear Cart
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Customer Name"
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
                <input
                  type="text"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="Phone (Optional)"
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>

              {cart.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                  Search or scan medicines on the left to add them to the bill.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                  {cart.map((c) => (
                    <div key={c.batch_id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#0F172A] truncate">
                          {c.medicine_name} {c.strength}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {c.batch_number} • ₹{c.selling_price.toFixed(2)} • GST {c.gst_override}%
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((it) =>
                                  it.batch_id === c.batch_id
                                    ? { ...it, quantity: it.quantity - 1 }
                                    : it
                                )
                                .filter((it) => it.quantity > 0)
                            )
                          }
                          className="p-1 rounded-lg border border-slate-200 hover:bg-slate-100"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-7 text-center text-xs font-bold">{c.quantity}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (c.quantity < c.quantity_available) {
                              setCart((prev) =>
                                prev.map((it) =>
                                  it.batch_id === c.batch_id
                                    ? { ...it, quantity: it.quantity + 1 }
                                    : it
                                )
                              );
                            }
                          }}
                          className="p-1 rounded-lg border border-slate-200 hover:bg-slate-100"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) => prev.filter((it) => it.batch_id !== c.batch_id))
                          }
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded-lg ml-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Totals & Payment */}
            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-slate-500 mb-1">Bill Discount %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as "cash" | "upi" | "card")
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Amount Paid ₹</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder={totals.grandTotal.toFixed(2)}
                    value={amountPaid}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Txn Reference</label>
                  <input
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="UPI / Card Ref"
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-[#F7F9FC] p-3.5 space-y-1 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>₹{totals.subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount</span>
                  <span>-₹{totals.totalDiscount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>GST</span>
                  <span>₹{totals.totalGst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-[#087F5B] pt-1 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span>₹{totals.grandTotal.toFixed(2)}</span>
                </div>
                {paymentMethod === "cash" && totals.change > 0 && (
                  <div className="flex justify-between text-xs font-semibold text-slate-700">
                    <span>Change to Return</span>
                    <span>₹{totals.change.toFixed(2)}</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={() => void handleCheckout()}
                className="w-full py-3 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <CreditCard className="h-4 w-4" />
                {submitting ? "Generating Bill..." : `Complete Sale • ₹${totals.grandTotal.toFixed(2)}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === "history" && (
        <div className="no-print rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
          <div className="relative max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search invoice #, customer, phone..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-2">Invoice #</th>
                  <th className="py-2.5 px-2">Date</th>
                  <th className="py-2.5 px-2">Customer</th>
                  <th className="py-2.5 px-2">Payment</th>
                  <th className="py-2.5 px-2 text-right">GST ₹</th>
                  <th className="py-2.5 px-2 text-right">Total ₹</th>
                  <th className="py-2.5 px-2">Status</th>
                  <th className="py-2.5 px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salesHistory.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 px-2 font-semibold">{s.invoice_number}</td>
                    <td className="py-2.5 px-2 text-xs text-slate-500">
                      {new Date(s.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2">
                      <div>{s.customer_name}</div>
                      {s.customer_phone && (
                        <div className="text-xs text-slate-400">{s.customer_phone}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 uppercase text-xs">{s.payment_method}</td>
                    <td className="py-2.5 px-2 text-right text-xs">₹{s.gst_amount.toFixed(2)}</td>
                    <td className="py-2.5 px-2 text-right font-semibold text-[#087F5B]">
                      ₹{s.grand_total.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-2">
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 capitalize">
                        {s.status.replace("_", " ")}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void openSaleDetail(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Invoice
                      </button>
                      {canReturn && s.status !== "returned" && (
                        <button
                          type="button"
                          onClick={() => void openReturnModal(s.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 text-amber-800 text-xs font-medium hover:bg-amber-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Return
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PRINTABLE TAX INVOICE MODAL */}
      {invoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="no-print flex items-center justify-between mb-4">
              <span className="text-xs font-bold text-[#087F5B] uppercase">Tax Invoice</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#087F5B] text-white text-xs font-semibold"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceModal(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex justify-between items-start border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-lg font-bold text-[#0F172A]">
                    {invoiceModal.pharmacy.shop_name}
                  </h3>
                  <p className="text-slate-600">
                    {invoiceModal.pharmacy.address} {invoiceModal.pharmacy.city}
                  </p>
                  <p className="text-slate-500">
                    Ph: {invoiceModal.pharmacy.phone || "—"} • GSTIN:{" "}
                    {invoiceModal.pharmacy.gstin || "—"} • DL:{" "}
                    {invoiceModal.pharmacy.dl_number_1 || "—"}
                  </p>
                </div>
                <div className="text-right">
                  <div className="font-bold text-sm">{invoiceModal.invoice_number}</div>
                  <div className="text-slate-500">
                    {new Date(invoiceModal.created_at).toLocaleString()}
                  </div>
                  <div className="mt-1">
                    Patient: <strong>{invoiceModal.customer_name}</strong>
                  </div>
                </div>
              </div>

              <table className="w-full text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-1.5">Medicine</th>
                    <th className="py-1.5">Batch / Exp</th>
                    <th className="py-1.5 text-right">Qty</th>
                    <th className="py-1.5 text-right">Rate</th>
                    <th className="py-1.5 text-right">GST</th>
                    <th className="py-1.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoiceModal.items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 font-medium">
                        {it.medicine_name} {it.strength}
                      </td>
                      <td className="py-2 font-mono text-[11px]">
                        {it.batch_number} ({it.expiry_date})
                      </td>
                      <td className="py-2 text-right">{it.quantity}</td>
                      <td className="py-2 text-right">₹{it.unit_price.toFixed(2)}</td>
                      <td className="py-2 text-right">{it.gst_percent}%</td>
                      <td className="py-2 text-right font-semibold">
                        ₹{it.line_total.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border-t border-slate-200 pt-3 flex justify-between items-end">
                <div className="text-slate-500">
                  <div>
                    Payment: <span className="uppercase font-semibold">{invoiceModal.payment_method}</span>
                  </div>
                  <div className="mt-1 italic">{invoiceModal.pharmacy.invoice_footer}</div>
                </div>
                <div className="text-right space-y-1">
                  <div>Subtotal: ₹{invoiceModal.subtotal.toFixed(2)}</div>
                  <div>Discount: -₹{invoiceModal.discount_amount.toFixed(2)}</div>
                  <div>GST: ₹{invoiceModal.gst_amount.toFixed(2)}</div>
                  <div className="text-base font-bold text-[#087F5B]">
                    Grand Total: ₹{invoiceModal.grand_total.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SALES RETURN MODAL */}
      {returnSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                Sales Return — {returnSale.invoice_number}
              </h3>
              <button
                type="button"
                onClick={() => setReturnSale(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleProcessReturn} className="space-y-4">
              <div className="divide-y divide-slate-100 text-xs">
                {returnSale.items.map((it) => {
                  const maxRet = it.quantity - it.returned_quantity;
                  return (
                    <div key={it.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">{it.medicine_name}</div>
                        <div className="text-slate-400">
                          Sold: {it.quantity} • Returned: {it.returned_quantity} • Returnable: {maxRet}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={maxRet}
                        value={returnQtys[it.id] ?? 0}
                        onChange={(e) =>
                          setReturnQtys({ ...returnQtys, [it.id]: Number(e.target.value) })
                        }
                        className="w-20 px-2 py-1 border border-slate-200 rounded-lg"
                      />
                    </div>
                  );
                })}
              </div>
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Reason for return..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturnSale(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#087F5B] text-white text-xs font-semibold"
                >
                  Confirm Return & Restore Stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Building,
  CreditCard,
  Edit3,
  FileText,
  Phone,
  Plus,
  Search,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";

interface SupplierItem {
  id: number;
  company_name: string;
  contact_person: string;
  phone: string;
  email?: string | null;
  address: string;
  gstin: string;
  dl_number?: string | null;
  opening_balance: number;
  outstanding_balance: number;
  is_active: boolean;
  purchase_count: number;
  total_purchased: number;
}

interface SupplierLedger {
  supplier: {
    id: number;
    company_name: string;
    gstin: string;
    outstanding_balance: number;
  };
  purchases: Array<{
    id: number;
    purchase_number: string;
    invoice_number: string;
    invoice_date: string;
    grand_total: number;
    paid_amount: number;
    payment_status: string;
  }>;
  payments: Array<{
    id: number;
    amount: number;
    payment_method: string;
    reference_number?: string | null;
    payment_date: string;
    notes?: string | null;
  }>;
}

export default function SuppliersPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("suppliers.manage");

  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierItem | null>(null);
  const [form, setForm] = useState({
    company_name: "",
    contact_person: "",
    phone: "",
    email: "",
    address: "",
    gstin: "",
    dl_number: "",
    opening_balance: 0,
  });

  const [paySupplier, setPaySupplier] = useState<SupplierItem | null>(null);
  const [payForm, setPayForm] = useState({
    amount: 0,
    payment_method: "bank",
    reference_number: "",
    notes: "",
  });

  const [ledger, setLedger] = useState<SupplierLedger | null>(null);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
      const list = await apiFetch<SupplierItem[]>(`/suppliers${qs}`);
      setSuppliers(list);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load suppliers",
      });
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => void loadSuppliers(), 150);
    return () => clearTimeout(t);
  }, [loadSuppliers]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      company_name: "",
      contact_person: "",
      phone: "",
      email: "",
      address: "",
      gstin: "",
      dl_number: "",
      opening_balance: 0,
    });
    setModalOpen(true);
  };

  const openEdit = (s: SupplierItem) => {
    setEditing(s);
    setForm({
      company_name: s.company_name,
      contact_person: s.contact_person,
      phone: s.phone,
      email: s.email ?? "",
      address: s.address,
      gstin: s.gstin,
      dl_number: s.dl_number ?? "",
      opening_balance: s.opening_balance,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      if (editing) {
        await apiFetch(`/suppliers/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify({
            company_name: form.company_name,
            contact_person: form.contact_person,
            phone: form.phone,
            email: form.email || null,
            address: form.address,
            gstin: form.gstin,
            dl_number: form.dl_number || null,
          }),
        });
        setBanner({ type: "success", text: `Updated supplier ${form.company_name}.` });
      } else {
        await apiFetch("/suppliers", {
          method: "POST",
          body: JSON.stringify({
            ...form,
            email: form.email || null,
            dl_number: form.dl_number || null,
            opening_balance: Number(form.opening_balance),
          }),
        });
        setBanner({ type: "success", text: `Added supplier ${form.company_name}.` });
      }
      setModalOpen(false);
      await loadSuppliers();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save supplier",
      });
    }
  };

  const handlePayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!paySupplier) return;
    setBanner(null);
    try {
      await apiFetch(`/suppliers/${paySupplier.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          amount: Number(payForm.amount),
          payment_method: payForm.payment_method,
          reference_number: payForm.reference_number || null,
          notes: payForm.notes || null,
        }),
      });
      setBanner({
        type: "success",
        text: `Recorded ₹${Number(payForm.amount).toFixed(2)} payment to ${paySupplier.company_name}.`,
      });
      setPaySupplier(null);
      await loadSuppliers();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to record payment",
      });
    }
  };

  const openLedger = async (id: number) => {
    try {
      const data = await apiFetch<SupplierLedger>(`/suppliers/${id}/ledger`);
      setLedger(data);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load ledger",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Supplier Management</h2>
          <p className="text-sm text-slate-500">
            Manage distributors, GSTIN details, purchase ledgers, and outstanding payments.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
          >
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
        )}
      </div>

      {banner && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border ${
            banner.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-[#087F5B]"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
        <div className="relative max-w-sm">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, contact, phone, GSTIN..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl"
          />
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-400">Loading suppliers...</div>
        ) : suppliers.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No suppliers found. Add your first pharmaceutical distributor.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-3 px-2 font-semibold">Company</th>
                  <th className="py-3 px-2 font-semibold">Contact</th>
                  <th className="py-3 px-2 font-semibold">GSTIN / DL</th>
                  <th className="py-3 px-2 font-semibold text-right">Purchases</th>
                  <th className="py-3 px-2 font-semibold text-right">Outstanding</th>
                  <th className="py-3 px-2 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-2">
                      <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <Building className="h-4 w-4 text-[#087F5B]" />
                        {s.company_name}
                      </div>
                      <div className="text-xs text-slate-400">{s.address || "—"}</div>
                    </td>
                    <td className="py-3 px-2 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{s.contact_person || "—"}</div>
                      <div className="inline-flex items-center gap-1 text-slate-500">
                        <Phone className="h-3 w-3" /> {s.phone || "—"}
                      </div>
                    </td>
                    <td className="py-3 px-2 text-xs font-mono text-slate-600">
                      <div>{s.gstin || "—"}</div>
                      {s.dl_number && <div className="text-slate-400">DL: {s.dl_number}</div>}
                    </td>
                    <td className="py-3 px-2 text-right text-xs">
                      <div className="font-semibold">₹{s.total_purchased.toFixed(2)}</div>
                      <div className="text-slate-400">{s.purchase_count} bills</div>
                    </td>
                    <td className="py-3 px-2 text-right">
                      <span
                        className={`font-bold text-xs px-2.5 py-1 rounded-full ${
                          s.outstanding_balance > 0
                            ? "bg-amber-50 text-amber-800"
                            : "bg-emerald-50 text-[#087F5B]"
                        }`}
                      >
                        ₹{s.outstanding_balance.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-3 px-2 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void openLedger(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Ledger
                      </button>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setPaySupplier(s);
                              setPayForm({
                                amount: s.outstanding_balance || 0,
                                payment_method: "bank",
                                reference_number: "",
                                notes: "",
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-[#087F5B] hover:bg-emerald-100 text-xs font-semibold"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(s)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ADD / EDIT SUPPLIER MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                {editing ? "Edit Supplier" : "Add New Supplier"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3.5">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.company_name}
                    onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={form.contact_person}
                    onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">GSTIN</label>
                  <input
                    type="text"
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Drug License #
                  </label>
                  <input
                    type="text"
                    value={form.dl_number}
                    onChange={(e) => setForm({ ...form, dl_number: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                {!editing && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Opening Balance ₹
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={form.opening_balance}
                      onChange={(e) =>
                        setForm({ ...form, opening_balance: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Address
                  </label>
                  <textarea
                    rows={2}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  {editing ? "Update Supplier" : "Save Supplier"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PAYMENT MODAL */}
      {paySupplier && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                Record Payment — {paySupplier.company_name}
              </h3>
              <button
                type="button"
                onClick={() => setPaySupplier(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Current Outstanding Balance:{" "}
              <strong>₹{paySupplier.outstanding_balance.toFixed(2)}</strong>
            </p>
            <form onSubmit={handlePayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Amount ₹ *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Method
                  </label>
                  <select
                    value={payForm.payment_method}
                    onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="bank">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Reference #
                  </label>
                  <input
                    type="text"
                    value={payForm.reference_number}
                    onChange={(e) =>
                      setPayForm({ ...payForm, reference_number: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={payForm.notes}
                  onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPaySupplier(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  Record Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUPPLIER LEDGER MODAL */}
      {ledger && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white border border-slate-200 shadow-xl p-6 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">
                  {ledger.supplier.company_name} — Account Ledger
                </h3>
                <p className="text-xs text-slate-500">
                  GSTIN: {ledger.supplier.gstin || "N/A"} • Balance: ₹
                  {ledger.supplier.outstanding_balance.toFixed(2)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLedger(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto space-y-5 flex-1">
              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">
                  Purchase Invoices ({ledger.purchases.length})
                </h4>
                <table className="w-full text-xs text-left border border-slate-100 rounded-xl overflow-hidden">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Purchase #</th>
                      <th className="py-2 px-3">Invoice #</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">Paid</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.purchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-3">{p.invoice_date}</td>
                        <td className="py-2 px-3 font-semibold">{p.purchase_number}</td>
                        <td className="py-2 px-3">{p.invoice_number}</td>
                        <td className="py-2 px-3 text-right">₹{p.grand_total.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">₹{p.paid_amount.toFixed(2)}</td>
                        <td className="py-2 px-3 capitalize">{p.payment_status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">
                  Payments Made ({ledger.payments.length})
                </h4>
                <table className="w-full text-xs text-left border border-slate-100 rounded-xl overflow-hidden">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Method</th>
                      <th className="py-2 px-3">Ref</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                      <th className="py-2 px-3">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.payments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="py-2 px-3">{pay.payment_date}</td>
                        <td className="py-2 px-3 uppercase">{pay.payment_method}</td>
                        <td className="py-2 px-3">{pay.reference_number || "—"}</td>
                        <td className="py-2 px-3 text-right font-semibold text-[#087F5B]">
                          ₹{pay.amount.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-slate-500">{pay.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

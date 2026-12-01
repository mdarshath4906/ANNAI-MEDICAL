import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertOctagon,
  CalendarClock,
  CheckCircle2,
  History,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";

interface ExpiryBatchItem {
  batch_id: number;
  medicine_id: number;
  medicine_name: string;
  brand_name: string;
  strength: string;
  dosage_form: string;
  batch_number: string;
  expiry_date: string;
  days_to_expiry: number;
  quantity_available: number;
  purchase_price: number;
  selling_price: number;
  stock_value: number;
  supplier_id?: number | null;
  supplier_name?: string | null;
  rack_location?: string | null;
  expiry_state: "expired" | "near_expiry" | "healthy";
}

interface ExpiryOverview {
  warning_days: number;
  expiry_alert_enabled: boolean;
  summary: {
    expired_count: number;
    expired_units: number;
    expired_value: number;
    near_expiry_count: number;
    near_expiry_units: number;
    near_expiry_value: number;
    healthy_count: number;
  };
  items: ExpiryBatchItem[];
}

interface ExpiryHistoryItem {
  id: number;
  medicine_name: string;
  batch_number: string;
  action_type: string;
  quantity: number;
  supplier_name?: string | null;
  credit_amount: number;
  notes?: string | null;
  action_date: string;
}

export default function ExpiryPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("expiry.manage");

  const [data, setData] = useState<ExpiryOverview | null>(null);
  const [history, setHistory] = useState<ExpiryHistoryItem[]>([]);
  const [tab, setTab] = useState<"alerts" | "history">("alerts");

  const [filterState, setFilterState] = useState<string>("all");
  const [warningDaysInput, setWarningDaysInput] = useState<number>(90);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Action modal
  const [actionItem, setActionItem] = useState<ExpiryBatchItem | null>(null);
  const [actionType, setActionType] = useState<"supplier_return" | "disposed">("supplier_return");
  const [actionQty, setActionQty] = useState(1);
  const [creditAmount, setCreditAmount] = useState(0);
  const [actionNotes, setActionNotes] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterState !== "all") params.set("filter_state", filterState);
      if (search.trim()) params.set("search", search.trim());
      const res = await apiFetch<ExpiryOverview>(`/expiry/overview?${params.toString()}`);
      setData(res);
      setWarningDaysInput(res.warning_days);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load expiry data",
      });
    } finally {
      setLoading(false);
    }
  }, [filterState, search]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: ExpiryHistoryItem[] }>("/expiry/history?limit=100");
      setHistory(res.items);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadData(), 150);
    return () => clearTimeout(t);
  }, [loadData]);

  useEffect(() => {
    if (tab === "history") void loadHistory();
  }, [tab, loadHistory]);

  const handleSaveWarningDays = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      await apiFetch("/expiry/settings", {
        method: "PUT",
        body: JSON.stringify({
          expiry_warning_days: Number(warningDaysInput),
          expiry_alert_enabled: true,
        }),
      });
      setBanner({
        type: "success",
        text: `Expiry warning window updated to ${warningDaysInput} days.`,
      });
      await loadData();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update warning days",
      });
    }
  };

  const handleActionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!actionItem) return;
    setBanner(null);
    try {
      await apiFetch(`/expiry/batches/${actionItem.batch_id}/action`, {
        method: "POST",
        body: JSON.stringify({
          action_type: actionType,
          quantity: Number(actionQty),
          supplier_id: actionItem.supplier_id ?? null,
          credit_amount: actionType === "supplier_return" ? Number(creditAmount) : 0,
          notes: actionNotes || null,
        }),
      });
      setBanner({
        type: "success",
        text: `Processed ${actionType.replace("_", " ")} for batch ${actionItem.batch_number}.`,
      });
      setActionItem(null);
      await loadData();
      if (tab === "history") await loadHistory();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to process expiry action",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Expiry Management</h2>
          <p className="text-sm text-slate-500">
            Batch-level expiry tracking. Expired batches are automatically blocked from POS billing.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-white p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setTab("alerts")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "alerts" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            Batch Alerts
          </button>
          <button
            type="button"
            onClick={() => setTab("history")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "history" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Expiry & Return History
          </button>
        </div>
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

      {/* Summary Cards */}
      {data && (
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-white border border-rose-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-rose-700">Expired Batches</span>
              <AlertOctagon className="h-4 w-4 text-rose-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#0F172A]">
              {data.summary.expired_count} batches ({data.summary.expired_units} units)
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Cost value: ₹{data.summary.expired_value.toFixed(2)} • Blocked from POS
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-amber-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-800">
                Near Expiry (≤ {data.warning_days} days)
              </span>
              <CalendarClock className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#0F172A]">
              {data.summary.near_expiry_count} batches ({data.summary.near_expiry_units} units)
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Cost value: ₹{data.summary.near_expiry_value.toFixed(2)}
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-emerald-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#087F5B]">Healthy Batches</span>
              <CheckCircle2 className="h-4 w-4 text-[#087F5B]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#0F172A]">
              {data.summary.healthy_count} batches
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Beyond {data.warning_days}-day warning threshold
            </div>
          </div>
        </div>
      )}

      {tab === "alerts" ? (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search medicine or batch..."
                  className="pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl w-60"
                />
              </div>
              <select
                value={filterState}
                onChange={(e) => setFilterState(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="all">Expired & Near Expiry</option>
                <option value="expired">Expired Only</option>
                <option value="near_expiry">Near Expiry Only</option>
                <option value="healthy">Healthy Stock</option>
              </select>
            </div>

            {canManage && (
              <form onSubmit={handleSaveWarningDays} className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-slate-400" />
                <span className="text-xs text-slate-600">Warn window (days):</span>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={warningDaysInput}
                  onChange={(e) => setWarningDaysInput(Number(e.target.value))}
                  className="w-20 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#087F5B] text-white text-xs font-semibold"
                >
                  Apply
                </button>
              </form>
            )}
          </div>

          {loading ? (
            <div className="py-10 text-center text-sm text-slate-400">Loading expiry batches...</div>
          ) : !data || data.items.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No batches match the selected expiry filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-2 font-semibold">Medicine</th>
                    <th className="py-3 px-2 font-semibold">Batch #</th>
                    <th className="py-3 px-2 font-semibold">Expiry Date</th>
                    <th className="py-3 px-2 font-semibold">Supplier</th>
                    <th className="py-3 px-2 font-semibold text-right">Qty</th>
                    <th className="py-3 px-2 font-semibold text-right">Stock Value</th>
                    <th className="py-3 px-2 font-semibold">Status</th>
                    {canManage && <th className="py-3 px-2 font-semibold text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((item) => (
                    <tr key={item.batch_id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-2">
                        <div className="font-semibold text-[#0F172A]">
                          {item.medicine_name} {item.strength}
                        </div>
                        <div className="text-xs text-slate-400">{item.dosage_form}</div>
                      </td>
                      <td className="py-3 px-2 font-mono text-xs">{item.batch_number}</td>
                      <td className="py-3 px-2 text-xs">
                        <div className="font-medium">{item.expiry_date}</div>
                        <div
                          className={
                            item.days_to_expiry < 0 ? "text-rose-600 font-semibold" : "text-slate-500"
                          }
                        >
                          {item.days_to_expiry < 0
                            ? `${Math.abs(item.days_to_expiry)} days overdue`
                            : `${item.days_to_expiry} days left`}
                        </div>
                      </td>
                      <td className="py-3 px-2 text-xs text-slate-600">
                        {item.supplier_name || "—"}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold">
                        {item.quantity_available}
                      </td>
                      <td className="py-3 px-2 text-right text-xs">
                        ₹{item.stock_value.toFixed(2)}
                      </td>
                      <td className="py-3 px-2">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                            item.expiry_state === "expired"
                              ? "bg-rose-100 text-rose-700"
                              : item.expiry_state === "near_expiry"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-[#087F5B]"
                          }`}
                        >
                          {item.expiry_state.replace("_", " ")}
                        </span>
                      </td>
                      {canManage && (
                        <td className="py-3 px-2 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setActionItem(item);
                              setActionType("supplier_return");
                              setActionQty(item.quantity_available);
                              setCreditAmount(
                                Number((item.quantity_available * item.purchase_price).toFixed(2))
                              );
                              setActionNotes("");
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Return
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActionItem(item);
                              setActionType("disposed");
                              setActionQty(item.quantity_available);
                              setCreditAmount(0);
                              setActionNotes("");
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Dispose
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 px-2">Date</th>
                <th className="py-2.5 px-2">Medicine</th>
                <th className="py-2.5 px-2">Batch #</th>
                <th className="py-2.5 px-2">Action</th>
                <th className="py-2.5 px-2 text-right">Qty</th>
                <th className="py-2.5 px-2">Supplier</th>
                <th className="py-2.5 px-2 text-right">Credit ₹</th>
                <th className="py-2.5 px-2">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    No expiry write-offs or supplier returns recorded yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-2 text-slate-500">{h.action_date}</td>
                    <td className="py-2.5 px-2 font-semibold text-[#0F172A]">{h.medicine_name}</td>
                    <td className="py-2.5 px-2 font-mono">{h.batch_number}</td>
                    <td className="py-2.5 px-2 capitalize">{h.action_type.replace("_", " ")}</td>
                    <td className="py-2.5 px-2 text-right font-semibold">{h.quantity}</td>
                    <td className="py-2.5 px-2">{h.supplier_name || "—"}</td>
                    <td className="py-2.5 px-2 text-right text-[#087F5B] font-semibold">
                      ₹{h.credit_amount.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-2 text-slate-500">{h.notes || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* RETURN / DISPOSE MODAL */}
      {actionItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                {actionType === "supplier_return" ? "Return to Supplier" : "Dispose Expired Stock"}
              </h3>
              <button
                type="button"
                onClick={() => setActionItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              {actionItem.medicine_name} — Batch <strong>{actionItem.batch_number}</strong> (Available:{" "}
              {actionItem.quantity_available})
            </p>
            <form onSubmit={handleActionSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Quantity *
                </label>
                <input
                  type="number"
                  min={1}
                  max={actionItem.quantity_available}
                  required
                  value={actionQty}
                  onChange={(e) => setActionQty(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              {actionType === "supplier_return" && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Supplier Credit Note Amount ₹
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={actionNotes}
                  onChange={(e) => setActionNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionItem(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  Confirm Action
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

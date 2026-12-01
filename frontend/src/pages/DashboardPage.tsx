import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CalendarClock,
  FileText,
  IndianRupee,
  Package,
  Plus,
  ShoppingCart,
  TrendingUp,
  Truck,
  Upload,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "../api/client";
import type { DashboardSummary } from "../types";

const formatINR = (val: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(val);

export default function DashboardPage() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiFetch<DashboardSummary>("/dashboard/summary")
      .then(setData)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Failed to load dashboard")
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl bg-white border border-slate-200/80" />
          ))}
        </div>
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="h-80 rounded-2xl bg-white border border-slate-200/80" />
          <div className="h-80 rounded-2xl bg-white border border-slate-200/80" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-rose-50 border border-rose-200 p-6 text-rose-700 text-sm">
        {error || "Unable to load dashboard data."}
      </div>
    );
  }

  const kpis = [
    {
      label: "Total Medicines",
      value: data.kpis.total_medicines.toLocaleString("en-IN"),
      sub: "Active catalog items",
      icon: Package,
      color: "text-[#087F5B] bg-emerald-50",
    },
    {
      label: "Total Stock Value",
      value: formatINR(data.kpis.total_stock_value),
      sub: "Non-expired purchase value",
      icon: IndianRupee,
      color: "text-[#14B8A6] bg-teal-50",
    },
    {
      label: "Today's Sales",
      value: formatINR(data.kpis.todays_sales),
      sub: `${data.kpis.todays_sales_count} bills today`,
      icon: TrendingUp,
      color: "text-emerald-700 bg-emerald-50",
    },
    {
      label: "Low Stock Medicines",
      value: data.kpis.low_stock_count.toString(),
      sub: "At or below min stock",
      icon: AlertTriangle,
      color: "text-amber-600 bg-amber-50",
    },
    {
      label: "Near Expiry Medicines",
      value: data.kpis.near_expiry_count.toString(),
      sub: `${data.kpis.expired_count} expired batches`,
      icon: CalendarClock,
      color: "text-rose-600 bg-rose-50",
    },
    {
      label: "Total Suppliers",
      value: data.kpis.total_suppliers.toString(),
      sub: `${data.kpis.pending_invoices_count} pending invoices`,
      icon: Truck,
      color: "text-slate-700 bg-slate-100",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Operations Overview</h2>
          <p className="text-sm text-slate-500">
            Live pharmacy metrics computed directly from inventory, batches, and billing records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/pos"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold shadow-xs transition-colors"
          >
            <ShoppingCart className="h-4 w-4" />
            New Bill / POS
          </Link>
          <Link
            to="/purchases"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-[#0F172A] border border-slate-200 text-sm font-semibold transition-colors"
          >
            <Upload className="h-4 w-4 text-[#087F5B]" />
            Scan Supplier Invoice
          </Link>
          <Link
            to="/inventory"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-[#0F172A] border border-slate-200 text-sm font-semibold transition-colors"
          >
            <Plus className="h-4 w-4 text-[#14B8A6]" />
            Add Medicine
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpis.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-2xs hover:shadow-sm transition-shadow"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{card.label}</span>
                <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${card.color}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-xl font-bold text-[#0F172A] truncate">
                {card.value}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">{card.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">Sales Overview</h3>
              <p className="text-xs text-slate-500">Daily billing total (Last 14 days)</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.sales_overview}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#087F5B" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#087F5B" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748B" }} />
                <YAxis tick={{ fontSize: 11, fill: "#64748B" }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Area
                  type="monotone"
                  dataKey="sales"
                  stroke="#087F5B"
                  strokeWidth={2}
                  fill="url(#salesFill)"
                  name="Sales"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">Monthly Revenue vs Purchases</h3>
              <p className="text-xs text-slate-500">Last 6 months cashflow comparison</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthly_revenue}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748B" }} />
                <YAxis tick={{ fontSize: 11, fill: "#64748B" }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="revenue" fill="#087F5B" radius={[6, 6, 0, 0]} name="Sales Revenue" />
                <Bar dataKey="purchases" fill="#14B8A6" radius={[6, 6, 0, 0]} name="Purchases" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Operational Lists */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* Low Stock */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Low-Stock Medicines</h3>
            <Link to="/inventory" className="text-xs font-semibold text-[#087F5B] hover:underline">
              View all
            </Link>
          </div>
          {data.low_stock_medicines.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No low-stock items.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.low_stock_medicines.map((m) => (
                <li key={m.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      {m.name} {m.strength}
                    </div>
                    <div className="text-slate-400">
                      Min: {m.min_stock_level} • {m.dosage_form}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-semibold">
                    {m.available_quantity} left
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Near Expiry */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Near-Expiry Batches</h3>
            <Link to="/expiry" className="text-xs font-semibold text-[#087F5B] hover:underline">
              View all
            </Link>
          </div>
          {data.near_expiry_medicines.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No near-expiry batches.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.near_expiry_medicines.map((b) => (
                <li key={b.batch_id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      {b.medicine_name} ({b.batch_number})
                    </div>
                    <div className="text-slate-400">
                      Exp: {b.expiry_date} • Qty: {b.quantity_available}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                    {b.days_remaining}d
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Recent Supplier Invoices */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Recent Supplier Invoices</h3>
            <Link to="/purchases" className="text-xs font-semibold text-[#087F5B] hover:underline">
              Manage
            </Link>
          </div>
          {data.recent_supplier_invoices.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No invoices uploaded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recent_supplier_invoices.map((inv) => (
                <li key={inv.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] truncate">
                        {inv.invoice_number || inv.original_filename}
                      </div>
                      <div className="text-slate-400">OCR: {inv.ocr_provider}</div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium capitalize shrink-0">
                    {inv.status.replace("_", " ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Recent Sales & Purchases */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Recent Sales</h3>
            <Link to="/pos" className="text-xs font-semibold text-[#087F5B] hover:underline">
              Go to POS
            </Link>
          </div>
          {data.recent_sales.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No sales recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-400 border-b border-slate-100">
                  <tr>
                    <th className="py-2 font-medium">Invoice</th>
                    <th className="py-2 font-medium">Customer</th>
                    <th className="py-2 font-medium">Payment</th>
                    <th className="py-2 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recent_sales.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 font-semibold text-[#0F172A]">{s.invoice_number}</td>
                      <td className="py-2.5 text-slate-600">{s.customer_name}</td>
                      <td className="py-2.5 uppercase text-slate-500">{s.payment_method}</td>
                      <td className="py-2.5 text-right font-semibold text-[#087F5B]">
                        {formatINR(s.grand_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Recent Purchases</h3>
            <Link to="/purchases" className="text-xs font-semibold text-[#087F5B] hover:underline">
              View history
            </Link>
          </div>
          {data.recent_purchases.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No purchases recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-400 border-b border-slate-100">
                  <tr>
                    <th className="py-2 font-medium">Purchase #</th>
                    <th className="py-2 font-medium">Supplier</th>
                    <th className="py-2 font-medium">Invoice</th>
                    <th className="py-2 font-medium text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recent_purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 font-semibold text-[#0F172A]">{p.purchase_number}</td>
                      <td className="py-2.5 text-slate-600">{p.supplier_name}</td>
                      <td className="py-2.5 text-slate-500">{p.invoice_number}</td>
                      <td className="py-2.5 text-right font-semibold text-[#0F172A]">
                        {formatINR(p.grand_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

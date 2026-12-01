import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpDown, Download, Printer, Search } from "lucide-react";
import { apiFetch, getStoredToken } from "../api/client";

const REPORT_TYPES = [
  { id: "daily_sales", label: "Daily Sales Report" },
  { id: "weekly_sales", label: "Weekly Sales Report" },
  { id: "monthly_sales", label: "Monthly Sales Report" },
  { id: "profit_loss", label: "Profit & Loss Report" },
  { id: "stock_valuation", label: "Stock Valuation Report" },
  { id: "low_stock", label: "Low-Stock Report" },
  { id: "expiry", label: "Expiry Report" },
  { id: "supplier_purchase", label: "Supplier Purchase Report" },
  { id: "purchase_history", label: "Purchase History Report" },
  { id: "gst_summary", label: "GST Summary Report" },
];

interface ReportResponse {
  title: string;
  columns: string[];
  rows: Array<Record<string, string | number>>;
  summary: Record<string, string | number>;
}

export default function ReportsPage() {
  const [reportType, setReportType] = useState("daily_sales");
  const [startDate, setStartDate] = useState(
    new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<string>("");
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        start_date: startDate,
        end_date: endDate,
      }).toString();
      const data = await apiFetch<ReportResponse>(`/reports/${reportType}?${qs}`);
      setReport(data);
      setSortCol("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [reportType, startDate, endDate]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const filteredRows = useMemo(() => {
    if (!report) return [];
    const term = search.trim().toLowerCase();
    let list = report.rows.filter((r) =>
      !term
        ? true
        : Object.values(r).some((v) => String(v).toLowerCase().includes(term))
    );
    if (sortCol) {
      list = [...list].sort((a, b) => {
        const av = a[sortCol];
        const bv = b[sortCol];
        if (typeof av === "number" && typeof bv === "number") {
          return sortAsc ? av - bv : bv - av;
        }
        return sortAsc
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av));
      });
    }
    return list;
  }, [report, search, sortCol, sortAsc]);

  const handleExportCsv = async () => {
    const token = getStoredToken();
    const qs = new URLSearchParams({
      start_date: startDate,
      end_date: endDate,
    }).toString();
    const resp = await fetch(`/api/v1/reports/${reportType}/export-csv?${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `annai_medical_${reportType}_${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Reports & Analytics</h2>
          <p className="text-sm text-slate-500">
            Financial, inventory, GST, supplier, and expiry reports with CSV export & print.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <Download className="h-4 w-4 text-[#087F5B]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-xs font-semibold"
          >
            <Printer className="h-4 w-4" />
            Print Report
          </button>
        </div>
      </div>

      {/* Report selector & filters */}
      <div className="no-print rounded-2xl bg-white border border-slate-200/80 p-4 shadow-2xs space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.id}
              type="button"
              onClick={() => setReportType(rt.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                reportType === rt.id
                  ? "bg-[#087F5B] text-white"
                  : "bg-[#F7F9FC] text-slate-600 hover:bg-slate-200/70"
              }`}
            >
              {rt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">From:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-xl"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">To:</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-xl"
            />
          </div>
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter rows..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {report && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">{report.title}</h3>
              <p className="text-xs text-slate-500">
                ANNAI MEDICAL • Period: {startDate} to {endDate}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {Object.entries(report.summary).map(([k, v]) => (
                <div
                  key={k}
                  className="px-3 py-1.5 rounded-xl bg-[#F7F9FC] border border-slate-200/70 text-xs"
                >
                  <span className="text-slate-500 capitalize">{k.replace(/_/g, " ")}: </span>
                  <strong className="text-[#087F5B]">{v}</strong>
                </div>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-10 text-center text-sm text-slate-400">Generating report...</div>
          ) : filteredRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No records found for this report criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    {report.columns.map((col) => (
                      <th key={col} className="py-2.5 px-2 font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            if (sortCol === col) setSortAsc((p) => !p);
                            else {
                              setSortCol(col);
                              setSortAsc(true);
                            }
                          }}
                          className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                        >
                          {col}
                          <ArrowUpDown className="h-3 w-3 opacity-50" />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      {report.columns.map((col) => (
                        <td key={col} className="py-2.5 px-2 text-slate-700">
                          {row[col]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

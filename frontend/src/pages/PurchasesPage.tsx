import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FilePlus2,
  FileText,
  History,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { apiFetch, getStoredToken } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Medicine } from "../types";

type PurchaseTab = "upload" | "pending" | "manual" | "history";

interface SupplierOption {
  id: number;
  company_name: string;
  gstin: string;
}

interface PurchaseHistoryItem {
  id: number;
  purchase_number: string;
  supplier_id: number;
  supplier_name: string;
  invoice_number: string;
  invoice_date: string;
  subtotal: number;
  discount_amount: number;
  gst_amount: number;
  grand_total: number;
  paid_amount: number;
  payment_status: string;
}

interface InvoiceSummary {
  id: number;
  supplier_id?: number | null;
  supplier_name?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  original_filename: string;
  mime_type: string;
  status: string;
  ocr_provider: string;
  ocr_confidence?: number | null;
  duplicate_flag: boolean;
  item_count: number;
  created_at: string;
}

interface PossibleMatch {
  medicine_id: number;
  name: string;
  strength: string;
  dosage_form: string;
  score: number;
  strength_conflict: boolean;
  form_conflict: boolean;
}

interface ExtractedItemRow {
  matched_medicine_id: number | null;
  match_status: "matched" | "unknown";
  possible_matches: PossibleMatch[];
  medicine_name: string;
  brand: string;
  strength: string;
  dosage_form: string;
  batch_number: string;
  hsn_code: string;
  quantity: number;
  free_quantity: number;
  rejected_quantity: number;
  returned_quantity: number;
  purchase_rate: number;
  mrp: number;
  selling_price: number;
  discount_percent: number;
  gst_percent: number;
  mfg_date: string | null;
  expiry_date: string;
  confidence?: number | null;
  missing_fields?: string[];
}

interface InvoiceDetail {
  id: number;
  supplier_id: number | null;
  invoice_number: string | null;
  invoice_date: string | null;
  po_number: string | null;
  original_filename: string;
  mime_type: string;
  status: string;
  ocr_provider: string;
  ocr_confidence: number | null;
  duplicate_flag: boolean;
  warnings: string[];
  invoice_data: {
    supplier_id?: number | null;
    supplier_name?: string | null;
    supplier_gstin?: string | null;
    invoice_number?: string | null;
    invoice_date?: string | null;
    po_number?: string | null;
    subtotal?: number | null;
    discount_amount?: number | null;
    gst_amount?: number | null;
    grand_total?: number | null;
  };
  items: ExtractedItemRow[];
  comparison: {
    extracted_grand_total: number;
    calculated_subtotal: number;
    calculated_discount: number;
    calculated_gst: number;
    calculated_grand_total: number;
    variance: number;
  };
}

interface ManualRow {
  medicine_id: number;
  batch_number: string;
  expiry_date: string;
  quantity: number;
  free_quantity: number;
  purchase_rate: number;
  mrp: number;
  selling_price: number;
  discount_percent: number;
  gst_percent: number;
}

export default function PurchasesPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("purchases.manage");
  const canUpload = hasPermission("invoices.upload");
  const canVerify = hasPermission("invoices.verify");

  const [tab, setTab] = useState<PurchaseTab>("upload");
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [history, setHistory] = useState<PurchaseHistoryItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [search, setSearch] = useState("");
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Verification detail state
  const [activeInvoice, setActiveInvoice] = useState<InvoiceDetail | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [verifySupplierId, setVerifySupplierId] = useState<number>(0);
  const [verifyInvoiceNo, setVerifyInvoiceNo] = useState("");
  const [verifyInvoiceDate, setVerifyInvoiceDate] = useState("");
  const [verifyPaidAmount, setVerifyPaidAmount] = useState(0);
  const [verifyItems, setVerifyItems] = useState<ExtractedItemRow[]>([]);
  const [confirming, setConfirming] = useState(false);

  // Quick-create medicine modal during invoice verification
  const [quickMedRowIdx, setQuickMedRowIdx] = useState<number | null>(null);
  const [quickMedForm, setQuickMedForm] = useState({
    name: "",
    brand_name: "",
    strength: "",
    dosage_form: "Tablet",
    hsn_code: "",
    default_gst_percent: 12,
  });

  // Manual purchase state
  const [supplierId, setSupplierId] = useState<number>(0);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [paidAmount, setPaidAmount] = useState(0);
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<ManualRow[]>([
    {
      medicine_id: 0,
      batch_number: "",
      expiry_date: "",
      quantity: 10,
      free_quantity: 0,
      purchase_rate: 0,
      mrp: 0,
      selling_price: 0,
      discount_percent: 0,
      gst_percent: 12,
    },
  ]);

  const loadBase = useCallback(async () => {
    try {
      const [supRes, medRes, histRes, invRes] = await Promise.all([
        apiFetch<SupplierOption[]>("/suppliers"),
        apiFetch<Medicine[]>("/inventory/medicines"),
        apiFetch<{ items: PurchaseHistoryItem[] }>(
          `/purchases/history${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ""}`
        ),
        apiFetch<{ items: InvoiceSummary[] }>("/invoices"),
      ]);
      setSuppliers(supRes);
      setMedicines(medRes);
      setHistory(histRes.items);
      setInvoices(invRes.items);
      if (supRes.length > 0 && supplierId === 0) setSupplierId(supRes[0].id);
      if (medRes.length > 0) {
        setRows((prev) =>
          prev.map((r) => (r.medicine_id === 0 ? { ...r, medicine_id: medRes[0].id } : r))
        );
      }
    } catch {
      // Ignore
    }
  }, [search, supplierId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [localPreviewUrl, previewBlobUrl]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setSelectedFile(file);
    setLocalPreviewUrl(URL.createObjectURL(file));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0] ?? null;
    handleFilePick(file);
  };

  const openVerificationScreen = async (invId: number) => {
    setBanner(null);
    try {
      const detail = await apiFetch<InvoiceDetail>(`/invoices/${invId}`);
      setActiveInvoice(detail);
      setVerifySupplierId(detail.supplier_id ?? detail.invoice_data?.supplier_id ?? suppliers[0]?.id ?? 0);
      setVerifyInvoiceNo(detail.invoice_number ?? detail.invoice_data?.invoice_number ?? "");
      setVerifyInvoiceDate(
        detail.invoice_date ?? detail.invoice_data?.invoice_date ?? new Date().toISOString().slice(0, 10)
      );
      setVerifyPaidAmount(0);
      setVerifyItems(detail.items);
      setTab("pending");

      // Fetch private file securely with JWT token
      const token = getStoredToken();
      const fileResp = await fetch(`/api/v1/invoices/${invId}/file`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (fileResp.ok) {
        const blob = await fileResp.blob();
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        setPreviewBlobUrl(URL.createObjectURL(blob));
      }
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load invoice verification",
      });
    }
  };

  const handleUploadAndExtract = async () => {
    if (!selectedFile) return;
    setUploading(true);
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      const uploaded = await apiFetch<InvoiceDetail>("/invoices/upload", {
        method: "POST",
        body: fd,
      });
      setSelectedFile(null);
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
        setLocalPreviewUrl(null);
      }
      await loadBase();
      await openVerificationScreen(uploaded.id);
      setBanner({
        type: "success",
        text: `Invoice uploaded (${uploaded.ocr_provider}). Review extracted fields carefully before confirming stock.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Invoice upload failed",
      });
    } finally {
      setUploading(false);
    }
  };

  const verifyCalc = useMemo(() => {
    let sub = 0;
    let disc = 0;
    let gst = 0;
    for (const it of verifyItems) {
      const billQty = Math.max(
        0,
        Number(it.quantity) - Number(it.rejected_quantity) - Number(it.returned_quantity)
      );
      const g = billQty * Number(it.purchase_rate);
      const d = g * (Number(it.discount_percent) / 100);
      const tx = Math.max(0, g - d) * (Number(it.gst_percent) / 100);
      sub += g;
      disc += d;
      gst += tx;
    }
    const grand = sub - disc + gst;
    const extGrand = Number(activeInvoice?.invoice_data?.grand_total || 0);
    return {
      subtotal: sub,
      discount: disc,
      gst,
      grandTotal: grand,
      extractedGrandTotal: extGrand,
      variance: extGrand > 0 ? grand - extGrand : 0,
    };
  }, [verifyItems, activeInvoice]);

  const handleSaveDraftReview = async () => {
    if (!activeInvoice) return;
    setBanner(null);
    try {
      const updated = await apiFetch<InvoiceDetail>(`/invoices/${activeInvoice.id}/review`, {
        method: "PUT",
        body: JSON.stringify({
          invoice: {
            ...activeInvoice.invoice_data,
            supplier_id: verifySupplierId || null,
            invoice_number: verifyInvoiceNo,
            invoice_date: verifyInvoiceDate,
          },
          items: verifyItems,
        }),
      });
      setActiveInvoice(updated);
      setBanner({ type: "success", text: "Draft verification edits saved." });
      await loadBase();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save draft",
      });
    }
  };

  const handleConfirmInvoice = async () => {
    if (!activeInvoice) return;
    setConfirming(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ purchase_number: string; grand_total: number }>(
        `/invoices/${activeInvoice.id}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            supplier_id: Number(verifySupplierId),
            invoice_number: verifyInvoiceNo,
            invoice_date: verifyInvoiceDate,
            paid_amount: Number(verifyPaidAmount),
            payment_method: "bank",
            invoice: {
              ...activeInvoice.invoice_data,
              supplier_id: Number(verifySupplierId),
              invoice_number: verifyInvoiceNo,
              invoice_date: verifyInvoiceDate,
            },
            items: verifyItems,
          }),
        }
      );
      setBanner({
        type: "success",
        text: `Purchase ${res.purchase_number} confirmed (₹${res.grand_total.toFixed(2)}). Inventory batches, expiry, and supplier balance updated atomically.`,
      });
      setActiveInvoice(null);
      await loadBase();
      setTab("history");
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to confirm purchase",
      });
    } finally {
      setConfirming(false);
    }
  };

  const handleRejectInvoice = async () => {
    if (!activeInvoice) return;
    try {
      await apiFetch(`/invoices/${activeInvoice.id}/reject`, { method: "POST" });
      setBanner({ type: "success", text: "Invoice marked as rejected. No stock was added." });
      setActiveInvoice(null);
      await loadBase();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to reject invoice",
      });
    }
  };

  const handleQuickCreateMedicine = async (e: FormEvent) => {
    e.preventDefault();
    if (quickMedRowIdx === null) return;
    try {
      const created = await apiFetch<Medicine>("/inventory/medicines", {
        method: "POST",
        body: JSON.stringify(quickMedForm),
      });
      await loadBase();
      setVerifyItems((prev) =>
        prev.map((row, i) =>
          i === quickMedRowIdx
            ? { ...row, matched_medicine_id: created.id, match_status: "matched" }
            : row
        )
      );
      setQuickMedRowIdx(null);
      setBanner({ type: "success", text: `Created and linked '${created.name} ${created.strength}'.` });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to create medicine",
      });
    }
  };

  const manualTotals = useMemo(() => {
    let sub = 0;
    let disc = 0;
    let gst = 0;
    for (const r of rows) {
      const g = r.quantity * r.purchase_rate;
      const d = g * (r.discount_percent / 100);
      const t = Math.max(0, g - d);
      const tx = t * (r.gst_percent / 100);
      sub += g;
      disc += d;
      gst += tx;
    }
    return { subtotal: sub, discount: disc, gst, grandTotal: sub - disc + gst };
  }, [rows]);

  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await apiFetch<{ purchase_number: string; grand_total: number }>(
        "/purchases/manual",
        {
          method: "POST",
          body: JSON.stringify({
            supplier_id: Number(supplierId),
            invoice_number: invoiceNumber,
            invoice_date: invoiceDate,
            paid_amount: Number(paidAmount),
            notes: notes || null,
            items: rows.map((r) => ({
              medicine_id: Number(r.medicine_id),
              batch_number: r.batch_number,
              expiry_date: r.expiry_date,
              quantity: Number(r.quantity),
              free_quantity: Number(r.free_quantity),
              purchase_rate: Number(r.purchase_rate),
              mrp: Number(r.mrp || r.selling_price),
              selling_price: Number(r.selling_price),
              discount_percent: Number(r.discount_percent),
              gst_percent: Number(r.gst_percent),
            })),
          }),
        }
      );
      setBanner({
        type: "success",
        text: `Recorded purchase ${res.purchase_number} (₹${res.grand_total.toFixed(2)}) and updated batch inventory.`,
      });
      setInvoiceNumber("");
      setPaidAmount(0);
      setNotes("");
      await loadBase();
      setTab("history");
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save purchase",
      });
    }
  };

  const pendingCount = invoices.filter((i) => i.status === "pending_verification").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">
            Purchase Management & AI Invoice Scanner
          </h2>
          <p className="text-sm text-slate-500">
            Scan supplier bills with mandatory human verification before adding stock.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-white p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setTab("upload")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "upload" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Supplier Invoice
          </button>
          <button
            type="button"
            onClick={() => setTab("pending")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "pending" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Pending Verification ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setTab("manual")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "manual" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Manual Purchase Entry
          </button>
          <button
            type="button"
            onClick={() => setTab("history")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === "history" ? "bg-[#087F5B] text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Purchase History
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

      {/* TAB 1: UPLOAD SUPPLIER INVOICE */}
      {tab === "upload" && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs space-y-5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
              <Sparkles className="h-4 w-4 text-[#087F5B]" />
              AI-Powered Invoice Upload
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className="border-2 border-dashed border-slate-300 hover:border-[#087F5B] rounded-2xl p-8 text-center bg-[#F7F9FC] transition-colors"
            >
              <Upload className="h-10 w-10 text-[#087F5B] mx-auto mb-3" />
              <p className="text-sm font-semibold text-[#0F172A]">
                Drag & drop supplier invoice here
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Supports PDF, JPG, and PNG (max 15 MB). Stock is never added automatically without review.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700">
                  <FileText className="h-4 w-4 text-[#087F5B]" />
                  Choose PDF / Image
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  />
                </label>

                <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700">
                  <Camera className="h-4 w-4 text-[#14B8A6]" />
                  Capture with Camera
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
            </div>

            {selectedFile && (
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#0F172A] truncate">
                    {selectedFile.name}
                  </div>
                  <div className="text-xs text-slate-500">
                    {(selectedFile.size / 1024).toFixed(1)} KB • {selectedFile.type}
                  </div>
                </div>
                {canUpload && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void handleUploadAndExtract()}
                    className="px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-xs font-semibold disabled:opacity-60 shrink-0"
                  >
                    {uploading ? "Extracting..." : "Upload & Extract"}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs flex flex-col">
            <h3 className="text-sm font-bold text-[#0F172A] mb-3">Invoice Preview</h3>
            {localPreviewUrl && selectedFile ? (
              selectedFile.type === "application/pdf" ? (
                <iframe
                  src={localPreviewUrl}
                  title="Invoice PDF Preview"
                  className="w-full h-96 rounded-xl border border-slate-200"
                />
              ) : (
                <img
                  src={localPreviewUrl}
                  alt="Invoice Preview"
                  className="w-full max-h-96 object-contain rounded-xl border border-slate-200 bg-slate-50"
                />
              )
            ) : (
              <div className="flex-1 min-h-72 rounded-xl bg-[#F7F9FC] border border-slate-200/80 flex items-center justify-center text-xs text-slate-400">
                Select an invoice file to preview it here.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PENDING INVOICE VERIFICATION */}
      {tab === "pending" && (
        <div className="space-y-6">
          {!activeInvoice ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs">
              <h3 className="text-sm font-bold text-[#0F172A] mb-3">
                Uploaded Invoices Queue
              </h3>
              {invoices.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  No supplier invoices uploaded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="py-2.5 px-2">File</th>
                        <th className="py-2.5 px-2">Supplier</th>
                        <th className="py-2.5 px-2">Invoice #</th>
                        <th className="py-2.5 px-2">OCR Engine</th>
                        <th className="py-2.5 px-2 text-center">Items</th>
                        <th className="py-2.5 px-2">Status</th>
                        <th className="py-2.5 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invoices.map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-2 font-medium text-[#0F172A]">
                            {inv.original_filename}
                            {inv.duplicate_flag && (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                DUPLICATE
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-xs text-slate-600">
                            {inv.supplier_name || "Unmatched"}
                          </td>
                          <td className="py-2.5 px-2 font-mono text-xs">
                            {inv.invoice_number || "—"}
                          </td>
                          <td className="py-2.5 px-2 text-xs text-slate-500">
                            {inv.ocr_provider}
                          </td>
                          <td className="py-2.5 px-2 text-center text-xs font-semibold">
                            {inv.item_count}
                          </td>
                          <td className="py-2.5 px-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                                inv.status === "confirmed"
                                  ? "bg-emerald-50 text-[#087F5B]"
                                  : inv.status === "rejected"
                                    ? "bg-rose-50 text-rose-700"
                                    : "bg-amber-50 text-amber-800"
                              }`}
                            >
                              {inv.status.replace("_", " ")}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <button
                              type="button"
                              onClick={() => void openVerificationScreen(inv.id)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#087F5B] text-white text-xs font-semibold"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              {inv.status === "pending_verification" ? "Verify" : "View"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            /* EDITABLE VERIFICATION SCREEN */
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setActiveInvoice(null)}
                  className="text-xs font-semibold text-slate-600 hover:text-[#0F172A]"
                >
                  ← Back to Invoice Queue
                </button>
                <div className="text-xs text-slate-500">
                  OCR Engine: <strong>{activeInvoice.ocr_provider}</strong> • Confidence:{" "}
                  <strong>
                    {activeInvoice.ocr_confidence !== null
                      ? `${Math.round(activeInvoice.ocr_confidence * 100)}%`
                      : "N/A"}
                  </strong>
                </div>
              </div>

              {(activeInvoice.duplicate_flag || activeInvoice.warnings.length > 0) && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-1 text-xs text-amber-900">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Verification Warnings
                  </div>
                  {activeInvoice.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}

              <div className="grid xl:grid-cols-12 gap-5">
                {/* Preview Pane */}
                <div className="xl:col-span-4 rounded-2xl bg-white border border-slate-200/80 p-4 shadow-2xs">
                  <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">
                    Original Invoice ({activeInvoice.original_filename})
                  </h4>
                  {previewBlobUrl ? (
                    activeInvoice.mime_type === "application/pdf" ? (
                      <iframe
                        src={previewBlobUrl}
                        title="Original Invoice PDF"
                        className="w-full h-[540px] rounded-xl border border-slate-200"
                      />
                    ) : (
                      <img
                        src={previewBlobUrl}
                        alt="Original Invoice"
                        className="w-full max-h-[540px] object-contain rounded-xl border border-slate-200 bg-slate-50"
                      />
                    )
                  ) : (
                    <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                      Loading preview...
                    </div>
                  )}
                </div>

                {/* Editable Review Form */}
                <div className="xl:col-span-8 rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
                  <div className="grid sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Supplier *
                      </label>
                      <select
                        value={verifySupplierId}
                        onChange={(e) => setVerifySupplierId(Number(e.target.value))}
                        className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                      >
                        <option value={0}>Select supplier...</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.company_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Invoice # *
                      </label>
                      <input
                        type="text"
                        value={verifyInvoiceNo}
                        onChange={(e) => setVerifyInvoiceNo(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Invoice Date *
                      </label>
                      <input
                        type="date"
                        value={verifyInvoiceDate}
                        onChange={(e) => setVerifyInvoiceDate(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Paid Now ₹
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={verifyPaidAmount}
                        onChange={(e) => setVerifyPaidAmount(Number(e.target.value))}
                        className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>

                  {/* Extracted Line Items Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] text-left">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2 px-1">Extracted Medicine</th>
                          <th className="py-2 px-1">Inventory Match</th>
                          <th className="py-2 px-1">Batch #</th>
                          <th className="py-2 px-1">Expiry</th>
                          <th className="py-2 px-1">Qty</th>
                          <th className="py-2 px-1">Free</th>
                          <th className="py-2 px-1">Rej/Ret</th>
                          <th className="py-2 px-1">Rate ₹</th>
                          <th className="py-2 px-1">Sell ₹</th>
                          <th className="py-2 px-1">GST %</th>
                          <th className="py-2 px-1" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {verifyItems.map((it, idx) => {
                          const isUnknown = !it.matched_medicine_id;
                          return (
                            <tr
                              key={idx}
                              className={isUnknown ? "bg-amber-50/50" : "hover:bg-slate-50/50"}
                            >
                              <td className="py-2 px-1 min-w-[140px]">
                                <input
                                  type="text"
                                  value={it.medicine_name}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].medicine_name = e.target.value;
                                    setVerifyItems(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-200 rounded bg-white font-medium"
                                />
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {it.strength || "—"} • {it.dosage_form || "—"}
                                </div>
                              </td>
                              <td className="py-2 px-1 min-w-[170px]">
                                <select
                                  value={it.matched_medicine_id ?? ""}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    const val = e.target.value ? Number(e.target.value) : null;
                                    next[idx].matched_medicine_id = val;
                                    next[idx].match_status = val ? "matched" : "unknown";
                                    setVerifyItems(next);
                                  }}
                                  className={`w-full px-2 py-1 border rounded bg-white ${
                                    isUnknown ? "border-amber-400" : "border-slate-200"
                                  }`}
                                >
                                  <option value="">-- Unknown Medicine --</option>
                                  {medicines.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name} {m.strength} ({m.dosage_form})
                                    </option>
                                  ))}
                                </select>
                                {isUnknown && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickMedRowIdx(idx);
                                      setQuickMedForm({
                                        name: it.medicine_name,
                                        brand_name: it.brand || "",
                                        strength: it.strength || "",
                                        dosage_form: it.dosage_form || "Tablet",
                                        hsn_code: it.hsn_code || "",
                                        default_gst_percent: it.gst_percent || 12,
                                      });
                                    }}
                                    className="mt-1 text-[10px] font-semibold text-[#087F5B] hover:underline"
                                  >
                                    + Create Medicine Record
                                  </button>
                                )}
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="text"
                                  value={it.batch_number}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].batch_number = e.target.value;
                                    setVerifyItems(next);
                                  }}
                                  className="w-20 px-1.5 py-1 border border-slate-200 rounded bg-white font-mono"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="date"
                                  value={it.expiry_date}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].expiry_date = e.target.value;
                                    setVerifyItems(next);
                                  }}
                                  className="px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  min={0}
                                  value={it.quantity}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].quantity = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-14 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  min={0}
                                  value={it.free_quantity}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].free_quantity = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-12 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  min={0}
                                  value={it.rejected_quantity}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].rejected_quantity = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-12 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={it.purchase_rate}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].purchase_rate = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-16 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={it.selling_price}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].selling_price = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-16 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  max={28}
                                  value={it.gst_percent}
                                  onChange={(e) => {
                                    const next = [...verifyItems];
                                    next[idx].gst_percent = Number(e.target.value);
                                    setVerifyItems(next);
                                  }}
                                  className="w-14 px-1.5 py-1 border border-slate-200 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVerifyItems(verifyItems.filter((_, i) => i !== idx))
                                  }
                                  className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setVerifyItems([
                        ...verifyItems,
                        {
                          matched_medicine_id: null,
                          match_status: "unknown",
                          possible_matches: [],
                          medicine_name: "",
                          brand: "",
                          strength: "",
                          dosage_form: "Tablet",
                          batch_number: "",
                          hsn_code: "",
                          quantity: 1,
                          free_quantity: 0,
                          rejected_quantity: 0,
                          returned_quantity: 0,
                          purchase_rate: 0,
                          mrp: 0,
                          selling_price: 0,
                          discount_percent: 0,
                          gst_percent: 12,
                          mfg_date: null,
                          expiry_date: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Missing Item Row
                  </button>

                  {/* Total Comparison & Action Buttons */}
                  <div className="rounded-xl bg-[#F7F9FC] border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="text-xs space-y-1">
                      <div>
                        Calculated Total:{" "}
                        <strong className="text-sm text-[#087F5B]">
                          ₹{verifyCalc.grandTotal.toFixed(2)}
                        </strong>{" "}
                        (Sub ₹{verifyCalc.subtotal.toFixed(2)} + GST ₹{verifyCalc.gst.toFixed(2)})
                      </div>
                      {verifyCalc.extractedGrandTotal > 0 && (
                        <div className="text-slate-500">
                          Invoice Printed Total: ₹{verifyCalc.extractedGrandTotal.toFixed(2)} •
                          Variance:{" "}
                          <span
                            className={
                              Math.abs(verifyCalc.variance) > 1
                                ? "text-rose-600 font-semibold"
                                : "text-[#087F5B]"
                            }
                          >
                            ₹{verifyCalc.variance.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>

                    {activeInvoice.status === "pending_verification" && canVerify && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRejectInvoice()}
                          className="px-3 py-2 rounded-xl border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveDraftReview()}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                        >
                          Save Draft
                        </button>
                        <button
                          type="button"
                          disabled={confirming || !verifySupplierId || !verifyInvoiceNo}
                          onClick={() => void handleConfirmInvoice()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          {confirming ? "Confirming..." : "Confirm Purchase & Add Stock"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MANUAL PURCHASE ENTRY */}
      {tab === "manual" && (
        <form
          onSubmit={handleManualSubmit}
          className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-5"
        >
          <div className="grid sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Supplier *
              </label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value={0} disabled>
                  Select supplier...
                </option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.company_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Supplier Invoice # *
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="INV-2026-001"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Invoice Date *
              </label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Paid Amount ₹
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={paidAmount}
                onChange={(e) => setPaidAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 px-1.5">Medicine</th>
                  <th className="py-2 px-1.5">Batch #</th>
                  <th className="py-2 px-1.5">Expiry</th>
                  <th className="py-2 px-1.5">Qty</th>
                  <th className="py-2 px-1.5">Free</th>
                  <th className="py-2 px-1.5">Rate ₹</th>
                  <th className="py-2 px-1.5">Sell ₹</th>
                  <th className="py-2 px-1.5">GST %</th>
                  <th className="py-2 px-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row, idx) => (
                  <tr key={idx}>
                    <td className="py-2 px-1.5 min-w-[180px]">
                      <select
                        required
                        value={row.medicine_id}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].medicine_id = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-full px-2 py-1.5 border border-slate-200 rounded-lg bg-white"
                      >
                        {medicines.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} {m.strength}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="text"
                        required
                        value={row.batch_number}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].batch_number = e.target.value;
                          setRows(next);
                        }}
                        className="w-24 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="date"
                        required
                        value={row.expiry_date}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].expiry_date = e.target.value;
                          setRows(next);
                        }}
                        className="px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="number"
                        min={1}
                        required
                        value={row.quantity}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].quantity = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-16 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="number"
                        min={0}
                        value={row.free_quantity}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].free_quantity = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-14 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        required
                        value={row.purchase_rate}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].purchase_rate = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-20 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        required
                        value={row.selling_price}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].selling_price = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-20 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={28}
                        value={row.gst_percent}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx].gst_percent = Number(e.target.value);
                          setRows(next);
                        }}
                        className="w-16 px-2 py-1.5 border border-slate-200 rounded-lg"
                      />
                    </td>
                    <td className="py-2 px-1.5">
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() =>
                setRows([
                  ...rows,
                  {
                    medicine_id: medicines[0]?.id ?? 0,
                    batch_number: "",
                    expiry_date: "",
                    quantity: 10,
                    free_quantity: 0,
                    purchase_rate: 0,
                    mrp: 0,
                    selling_price: 0,
                    discount_percent: 0,
                    gst_percent: 12,
                  },
                ])
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Row
            </button>

            <div className="flex items-center gap-6 text-xs">
              <div>
                Subtotal: <strong>₹{manualTotals.subtotal.toFixed(2)}</strong>
              </div>
              <div>
                GST: <strong>₹{manualTotals.gst.toFixed(2)}</strong>
              </div>
              <div className="text-sm text-[#087F5B] font-bold">
                Grand Total: ₹{manualTotals.grandTotal.toFixed(2)}
              </div>
              {canManage && (
                <button
                  type="submit"
                  disabled={!supplierId || medicines.length === 0}
                  className="px-5 py-2.5 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold disabled:opacity-50"
                >
                  Save Purchase & Add Stock
                </button>
              )}
            </div>
          </div>
        </form>
      )}

      {/* TAB 4: PURCHASE HISTORY */}
      {tab === "history" && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
          <div className="relative max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search purchase #, invoice #, supplier..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-2">Purchase #</th>
                  <th className="py-2.5 px-2">Supplier</th>
                  <th className="py-2.5 px-2">Invoice #</th>
                  <th className="py-2.5 px-2">Date</th>
                  <th className="py-2.5 px-2 text-right">GST ₹</th>
                  <th className="py-2.5 px-2 text-right">Grand Total</th>
                  <th className="py-2.5 px-2 text-right">Paid</th>
                  <th className="py-2.5 px-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No purchase records yet.
                    </td>
                  </tr>
                ) : (
                  history.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-2 font-semibold">{p.purchase_number}</td>
                      <td className="py-2.5 px-2">{p.supplier_name}</td>
                      <td className="py-2.5 px-2 font-mono text-xs">{p.invoice_number}</td>
                      <td className="py-2.5 px-2 text-xs text-slate-500">{p.invoice_date}</td>
                      <td className="py-2.5 px-2 text-right text-xs">₹{p.gst_amount.toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right font-semibold">
                        ₹{p.grand_total.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-xs">₹{p.paid_amount.toFixed(2)}</td>
                      <td className="py-2.5 px-2">
                        <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 capitalize">
                          {p.payment_status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INLINE CREATE MEDICINE MODAL FOR UNKNOWN ITEMS */}
      {quickMedRowIdx !== null && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">Create New Medicine Record</h3>
              <button
                type="button"
                onClick={() => setQuickMedRowIdx(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleQuickCreateMedicine} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Medicine Name *
                </label>
                <input
                  type="text"
                  required
                  value={quickMedForm.name}
                  onChange={(e) => setQuickMedForm({ ...quickMedForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Strength
                  </label>
                  <input
                    type="text"
                    value={quickMedForm.strength}
                    onChange={(e) => setQuickMedForm({ ...quickMedForm, strength: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Dosage Form
                  </label>
                  <input
                    type="text"
                    value={quickMedForm.dosage_form}
                    onChange={(e) =>
                      setQuickMedForm({ ...quickMedForm, dosage_form: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HSN Code
                  </label>
                  <input
                    type="text"
                    value={quickMedForm.hsn_code}
                    onChange={(e) => setQuickMedForm({ ...quickMedForm, hsn_code: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Default GST %
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={quickMedForm.default_gst_percent}
                    onChange={(e) =>
                      setQuickMedForm({
                        ...quickMedForm,
                        default_gst_percent: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickMedRowIdx(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#087F5B] text-white text-sm font-semibold"
                >
                  Create & Link
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

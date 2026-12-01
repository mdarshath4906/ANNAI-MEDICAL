import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Barcode,
  ChevronDown,
  ChevronRight,
  Edit3,
  History,
  Layers,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Medicine, MedicineBatch, StockMovement } from "../types";

const DOSAGE_FORMS = ["Tablet", "Capsule", "Syrup", "Injection", "Ointment", "Drops", "Inhaler", "Powder", "Other"];
const CATEGORIES = ["General", "Antibiotic", "Analgesic", "Cardiac", "Diabetic", "Respiratory", "Gastro", "Vitamins", "Dermatology", "Pediatric"];

export default function InventoryPage() {
  const { hasPermission } = useAuth();
  const [searchParams] = useSearchParams();
  const canManage = hasPermission("inventory.manage");

  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [showMovements, setShowMovements] = useState(false);

  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [dosageFilter, setDosageFilter] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Add/Edit Medicine Modal
  const [medModalOpen, setMedModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<Medicine | null>(null);
  const [medForm, setMedForm] = useState({
    name: "",
    brand_name: "",
    generic_name: "",
    category: "General",
    manufacturer: "",
    strength: "",
    dosage_form: "Tablet",
    hsn_code: "",
    barcode: "",
    default_gst_percent: 12,
    min_stock_level: 10,
    requires_prescription: false,
    // Optional initial batch when adding new medicine
    addInitialBatch: false,
    batch_number: "",
    mfg_date: "",
    expiry_date: "",
    purchase_price: 0,
    mrp: 0,
    selling_price: 0,
    quantity_received: 0,
    rack_location: "",
  });

  // Add Batch Modal
  const [batchModalMed, setBatchModalMed] = useState<Medicine | null>(null);
  const [batchForm, setBatchForm] = useState({
    batch_number: "",
    mfg_date: "",
    expiry_date: "",
    purchase_price: 0,
    mrp: 0,
    selling_price: 0,
    gst_percent: 12,
    quantity_received: 0,
    rack_location: "",
  });

  // Stock Adjustment Modal
  const [adjustBatch, setAdjustBatch] = useState<{ medName: string; batch: MedicineBatch } | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    direction: "in" as "in" | "out",
    quantity: 1,
    reason: "",
  });

  const loadMedicines = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (categoryFilter) params.set("category", categoryFilter);
      if (dosageFilter) params.set("dosage_form", dosageFilter);
      if (lowStockOnly) params.set("low_stock_only", "true");
      const list = await apiFetch<Medicine[]>(`/inventory/medicines?${params.toString()}`);
      setMedicines(list);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load inventory",
      });
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, dosageFilter, lowStockOnly]);

  useEffect(() => {
    const t = setTimeout(() => void loadMedicines(), 150);
    return () => clearTimeout(t);
  }, [loadMedicines]);

  const loadMovements = async () => {
    try {
      const res = await apiFetch<{ items: StockMovement[] }>("/inventory/movements?limit=100");
      setMovements(res.items);
      setShowMovements(true);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load stock movements",
      });
    }
  };

  const handleBarcodeLookup = async (e: FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    setBanner(null);
    try {
      const med = await apiFetch<Medicine>(
        `/inventory/barcode/${encodeURIComponent(barcodeInput.trim())}`
      );
      setSearch(med.barcode || med.name);
      setExpandedIds(new Set([med.id]));
      setBanner({ type: "success", text: `Found: ${med.name} ${med.strength}` });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Barcode not found",
      });
    }
  };

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddMedicine = () => {
    setEditingMed(null);
    setMedForm({
      name: "",
      brand_name: "",
      generic_name: "",
      category: "General",
      manufacturer: "",
      strength: "",
      dosage_form: "Tablet",
      hsn_code: "",
      barcode: "",
      default_gst_percent: 12,
      min_stock_level: 10,
      requires_prescription: false,
      addInitialBatch: false,
      batch_number: "",
      mfg_date: "",
      expiry_date: "",
      purchase_price: 0,
      mrp: 0,
      selling_price: 0,
      quantity_received: 0,
      rack_location: "",
    });
    setMedModalOpen(true);
  };

  const openEditMedicine = (m: Medicine) => {
    setEditingMed(m);
    setMedForm({
      name: m.name,
      brand_name: m.brand_name,
      generic_name: m.generic_name,
      category: m.category,
      manufacturer: m.manufacturer,
      strength: m.strength,
      dosage_form: m.dosage_form,
      hsn_code: m.hsn_code ?? "",
      barcode: m.barcode ?? "",
      default_gst_percent: m.default_gst_percent,
      min_stock_level: m.min_stock_level,
      requires_prescription: m.requires_prescription,
      addInitialBatch: false,
      batch_number: "",
      mfg_date: "",
      expiry_date: "",
      purchase_price: 0,
      mrp: 0,
      selling_price: 0,
      quantity_received: 0,
      rack_location: "",
    });
    setMedModalOpen(true);
  };

  const handleSaveMedicine = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      if (editingMed) {
        await apiFetch<Medicine>(`/inventory/medicines/${editingMed.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: medForm.name,
            brand_name: medForm.brand_name,
            generic_name: medForm.generic_name,
            category: medForm.category,
            manufacturer: medForm.manufacturer,
            strength: medForm.strength,
            dosage_form: medForm.dosage_form,
            hsn_code: medForm.hsn_code || null,
            barcode: medForm.barcode || null,
            default_gst_percent: Number(medForm.default_gst_percent),
            min_stock_level: Number(medForm.min_stock_level),
            requires_prescription: medForm.requires_prescription,
          }),
        });
        setBanner({ type: "success", text: `Updated medicine ${medForm.name}.` });
      } else {
        await apiFetch<Medicine>("/inventory/medicines", {
          method: "POST",
          body: JSON.stringify({
            name: medForm.name,
            brand_name: medForm.brand_name,
            generic_name: medForm.generic_name,
            category: medForm.category,
            manufacturer: medForm.manufacturer,
            strength: medForm.strength,
            dosage_form: medForm.dosage_form,
            hsn_code: medForm.hsn_code || null,
            barcode: medForm.barcode || null,
            default_gst_percent: Number(medForm.default_gst_percent),
            min_stock_level: Number(medForm.min_stock_level),
            requires_prescription: medForm.requires_prescription,
            initial_batch: medForm.addInitialBatch
              ? {
                  batch_number: medForm.batch_number,
                  mfg_date: medForm.mfg_date || null,
                  expiry_date: medForm.expiry_date,
                  purchase_price: Number(medForm.purchase_price),
                  mrp: Number(medForm.mrp),
                  selling_price: Number(medForm.selling_price),
                  gst_percent: Number(medForm.default_gst_percent),
                  quantity_received: Number(medForm.quantity_received),
                  rack_location: medForm.rack_location || null,
                }
              : null,
          }),
        });
        setBanner({ type: "success", text: `Added medicine ${medForm.name}.` });
      }
      setMedModalOpen(false);
      await loadMedicines();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save medicine",
      });
    }
  };

  const handleDeleteMedicine = async (m: Medicine) => {
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string }>(`/inventory/medicines/${m.id}`, {
        method: "DELETE",
      });
      setBanner({ type: "success", text: res.message });
      await loadMedicines();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to remove medicine",
      });
    }
  };

  const handleAddBatch = async (e: FormEvent) => {
    e.preventDefault();
    if (!batchModalMed) return;
    setBanner(null);
    try {
      await apiFetch<MedicineBatch>(`/inventory/medicines/${batchModalMed.id}/batches`, {
        method: "POST",
        body: JSON.stringify({
          batch_number: batchForm.batch_number,
          mfg_date: batchForm.mfg_date || null,
          expiry_date: batchForm.expiry_date,
          purchase_price: Number(batchForm.purchase_price),
          mrp: Number(batchForm.mrp),
          selling_price: Number(batchForm.selling_price),
          gst_percent: Number(batchForm.gst_percent),
          quantity_received: Number(batchForm.quantity_received),
          rack_location: batchForm.rack_location || null,
        }),
      });
      setBanner({
        type: "success",
        text: `Added batch ${batchForm.batch_number} to ${batchModalMed.name}.`,
      });
      setExpandedIds((prev) => new Set(prev).add(batchModalMed.id));
      setBatchModalMed(null);
      await loadMedicines();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to add batch",
      });
    }
  };

  const handleAdjustStock = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustBatch) return;
    setBanner(null);
    try {
      await apiFetch<MedicineBatch>(`/inventory/batches/${adjustBatch.batch.id}/adjust`, {
        method: "POST",
        body: JSON.stringify({
          direction: adjustForm.direction,
          quantity: Number(adjustForm.quantity),
          reason: adjustForm.reason,
        }),
      });
      setBanner({
        type: "success",
        text: `Adjusted batch ${adjustBatch.batch.batch_number} stock.`,
      });
      setAdjustBatch(null);
      await loadMedicines();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Stock adjustment failed",
      });
    }
  };

  const stats = useMemo(() => {
    const lowStock = medicines.filter((m) => m.is_low_stock).length;
    const totalBatches = medicines.reduce((acc, m) => acc + m.batch_count, 0);
    return { count: medicines.length, lowStock, totalBatches };
  }, [medicines]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Medicine Inventory</h2>
          <p className="text-sm text-slate-500">
            Manage medicine catalog with strictly separated batch and expiry records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadMovements()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <History className="h-4 w-4 text-[#14B8A6]" />
            Stock Movements
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openAddMedicine}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold shadow-xs"
            >
              <Plus className="h-4 w-4" />
              Add Medicine
            </button>
          )}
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

      {/* Summary strip + Search/Filters */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, brand, generic, manufacturer..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>

            <form onSubmit={handleBarcodeLookup} className="flex items-center gap-1.5">
              <div className="relative">
                <Barcode className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="Scan barcode..."
                  className="pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl w-44"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Find
              </button>
            </form>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={dosageFilter}
              onChange={(e) => setDosageFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
            >
              <option value="">All Forms</option>
              {DOSAGE_FORMS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setLowStockOnly((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                lowStockOnly
                  ? "bg-amber-50 border-amber-300 text-amber-800"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Low Stock ({stats.lowStock})
            </button>
          </div>

          <div className="text-xs text-slate-500 flex items-center gap-4">
            <span className="inline-flex items-center gap-1">
              <Package className="h-3.5 w-3.5 text-[#087F5B]" /> {stats.count} Medicines
            </span>
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5 text-[#14B8A6]" /> {stats.totalBatches} Batches
            </span>
          </div>
        </div>

        {/* Inventory Table */}
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-400">Loading medicines...</div>
        ) : medicines.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No medicines match your criteria. Add a medicine or upload a supplier invoice.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-3 px-2 w-8" />
                  <th className="py-3 px-2 font-semibold">Medicine / Generic</th>
                  <th className="py-3 px-2 font-semibold">Brand & Manufacturer</th>
                  <th className="py-3 px-2 font-semibold">Strength / Form</th>
                  <th className="py-3 px-2 font-semibold">Barcode</th>
                  <th className="py-3 px-2 font-semibold text-right">Sellable Stock</th>
                  <th className="py-3 px-2 font-semibold text-center">Batches</th>
                  {canManage && <th className="py-3 px-2 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {medicines.map((med) => {
                  const expanded = expandedIds.has(med.id);
                  return (
                    <Fragment key={med.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="py-3 px-2">
                          <button
                            type="button"
                            onClick={() => toggleExpand(med.id)}
                            className="p-1 rounded-md hover:bg-slate-200/70 text-slate-500"
                            aria-label="Toggle batches"
                          >
                            {expanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-2">
                          <div className="font-semibold text-[#0F172A]">{med.name}</div>
                          <div className="text-xs text-slate-500">
                            {med.generic_name || "—"} • {med.category}
                          </div>
                        </td>
                        <td className="py-3 px-2 text-xs text-slate-600">
                          <div className="font-medium text-slate-800">{med.brand_name || "—"}</div>
                          <div>{med.manufacturer || "—"}</div>
                        </td>
                        <td className="py-3 px-2 text-xs text-slate-600">
                          {med.strength || "—"} • {med.dosage_form}
                        </td>
                        <td className="py-3 px-2 font-mono text-xs text-slate-500">
                          {med.barcode || "—"}
                        </td>
                        <td className="py-3 px-2 text-right">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                              med.is_low_stock
                                ? "bg-amber-50 text-amber-700"
                                : "bg-emerald-50 text-[#087F5B]"
                            }`}
                          >
                            {med.total_available}
                            {med.is_low_stock && <AlertTriangle className="h-3 w-3" />}
                          </span>
                          <div className="text-[10px] text-slate-400">
                            Min: {med.min_stock_level}
                          </div>
                        </td>
                        <td className="py-3 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => toggleExpand(med.id)}
                            className="px-2.5 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700"
                          >
                            {med.batch_count}
                          </button>
                        </td>
                        {canManage && (
                          <td className="py-3 px-2 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setBatchModalMed(med);
                                setBatchForm({
                                  batch_number: "",
                                  mfg_date: "",
                                  expiry_date: "",
                                  purchase_price: 0,
                                  mrp: 0,
                                  selling_price: 0,
                                  gst_percent: med.default_gst_percent,
                                  quantity_received: 0,
                                  rack_location: "",
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-[#087F5B] hover:bg-emerald-100 text-xs font-semibold"
                            >
                              <Plus className="h-3 w-3" />
                              Batch
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditMedicine(med)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                              title="Edit medicine"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMedicine(med)}
                              className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                              title="Delete / deactivate"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>

                      {/* Batch sub-table */}
                      {expanded && (
                        <tr key={`${med.id}-batches`} className="bg-[#F7F9FC]/70">
                          <td colSpan={canManage ? 8 : 7} className="px-6 py-4">
                            {med.batches.length === 0 ? (
                              <div className="text-xs text-slate-500">
                                No batches recorded yet for this medicine.
                              </div>
                            ) : (
                              <table className="w-full text-xs text-left bg-white rounded-xl border border-slate-200 overflow-hidden">
                                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                                  <tr>
                                    <th className="py-2 px-3 font-semibold">Batch #</th>
                                    <th className="py-2 px-3 font-semibold">Expiry Date</th>
                                    <th className="py-2 px-3 font-semibold">Supplier</th>
                                    <th className="py-2 px-3 font-semibold text-right">Purchase ₹</th>
                                    <th className="py-2 px-3 font-semibold text-right">MRP ₹</th>
                                    <th className="py-2 px-3 font-semibold text-right">Selling ₹</th>
                                    <th className="py-2 px-3 font-semibold text-right">Available</th>
                                    <th className="py-2 px-3 font-semibold">State</th>
                                    {canManage && (
                                      <th className="py-2 px-3 font-semibold text-right">Adjust</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {med.batches.map((b) => (
                                    <tr key={b.id}>
                                      <td className="py-2 px-3 font-mono font-semibold text-[#0F172A]">
                                        {b.batch_number}
                                        {b.rack_location && (
                                          <span className="ml-1.5 text-[10px] text-slate-400">
                                            [{b.rack_location}]
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2 px-3">{b.expiry_date}</td>
                                      <td className="py-2 px-3 text-slate-500">
                                        {b.supplier_name || "Direct / Manual"}
                                      </td>
                                      <td className="py-2 px-3 text-right">₹{b.purchase_price.toFixed(2)}</td>
                                      <td className="py-2 px-3 text-right">₹{b.mrp.toFixed(2)}</td>
                                      <td className="py-2 px-3 text-right font-semibold">
                                        ₹{b.selling_price.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-3 text-right font-bold">
                                        {b.quantity_available}
                                      </td>
                                      <td className="py-2 px-3">
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                            b.expiry_state === "expired"
                                              ? "bg-rose-100 text-rose-700"
                                              : b.expiry_state === "near_expiry"
                                                ? "bg-amber-100 text-amber-800"
                                                : b.expiry_state === "depleted"
                                                  ? "bg-slate-100 text-slate-500"
                                                  : "bg-emerald-100 text-[#087F5B]"
                                          }`}
                                        >
                                          {b.expiry_state.replace("_", " ")}
                                        </span>
                                      </td>
                                      {canManage && (
                                        <td className="py-2 px-3 text-right">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setAdjustBatch({ medName: med.name, batch: b });
                                              setAdjustForm({
                                                direction: "in",
                                                quantity: 1,
                                                reason: "",
                                              });
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                                          >
                                            <SlidersHorizontal className="h-3 w-3" />
                                            Adjust
                                          </button>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ADD / EDIT MEDICINE MODAL */}
      {medModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-xl p-6 my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                {editingMed ? "Edit Medicine" : "Add New Medicine"}
              </h3>
              <button
                type="button"
                onClick={() => setMedModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMedicine} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Medicine Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={medForm.name}
                    onChange={(e) => setMedForm({ ...medForm, name: e.target.value })}
                    placeholder="e.g. Dolo 650"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Generic Name
                  </label>
                  <input
                    type="text"
                    value={medForm.generic_name}
                    onChange={(e) => setMedForm({ ...medForm, generic_name: e.target.value })}
                    placeholder="e.g. Paracetamol"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Brand Name
                  </label>
                  <input
                    type="text"
                    value={medForm.brand_name}
                    onChange={(e) => setMedForm({ ...medForm, brand_name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Manufacturer
                  </label>
                  <input
                    type="text"
                    value={medForm.manufacturer}
                    onChange={(e) => setMedForm({ ...medForm, manufacturer: e.target.value })}
                    placeholder="e.g. Micro Labs"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Strength
                  </label>
                  <input
                    type="text"
                    value={medForm.strength}
                    onChange={(e) => setMedForm({ ...medForm, strength: e.target.value })}
                    placeholder="e.g. 650 mg"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Dosage Form
                  </label>
                  <select
                    value={medForm.dosage_form}
                    onChange={(e) => setMedForm({ ...medForm, dosage_form: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    {DOSAGE_FORMS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={medForm.category}
                    onChange={(e) => setMedForm({ ...medForm, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Barcode
                  </label>
                  <input
                    type="text"
                    value={medForm.barcode}
                    onChange={(e) => setMedForm({ ...medForm, barcode: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HSN Code
                  </label>
                  <input
                    type="text"
                    value={medForm.hsn_code}
                    onChange={(e) => setMedForm({ ...medForm, hsn_code: e.target.value })}
                    placeholder="3004"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Default GST %
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={28}
                      value={medForm.default_gst_percent}
                      onChange={(e) =>
                        setMedForm({ ...medForm, default_gst_percent: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Min Stock Level
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={medForm.min_stock_level}
                      onChange={(e) =>
                        setMedForm({ ...medForm, min_stock_level: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={medForm.requires_prescription}
                  onChange={(e) =>
                    setMedForm({ ...medForm, requires_prescription: e.target.checked })
                  }
                  className="accent-[#087F5B]"
                />
                Schedule H / Requires Prescription
              </label>

              {!editingMed && (
                <div className="border-t border-slate-100 pt-3">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#087F5B]">
                    <input
                      type="checkbox"
                      checked={medForm.addInitialBatch}
                      onChange={(e) =>
                        setMedForm({ ...medForm, addInitialBatch: e.target.checked })
                      }
                      className="accent-[#087F5B]"
                    />
                    Add initial batch stock now
                  </label>
                  {medForm.addInitialBatch && (
                    <div className="mt-3 grid sm:grid-cols-3 gap-3 bg-[#F7F9FC] p-3.5 rounded-xl border border-slate-200">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Batch Number *
                        </label>
                        <input
                          type="text"
                          required
                          value={medForm.batch_number}
                          onChange={(e) => setMedForm({ ...medForm, batch_number: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Expiry Date *
                        </label>
                        <input
                          type="date"
                          required
                          value={medForm.expiry_date}
                          onChange={(e) => setMedForm({ ...medForm, expiry_date: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Quantity *
                        </label>
                        <input
                          type="number"
                          min={0}
                          required
                          value={medForm.quantity_received}
                          onChange={(e) =>
                            setMedForm({ ...medForm, quantity_received: Number(e.target.value) })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Purchase Price ₹ *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          required
                          value={medForm.purchase_price}
                          onChange={(e) =>
                            setMedForm({ ...medForm, purchase_price: Number(e.target.value) })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          MRP ₹
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={medForm.mrp}
                          onChange={(e) => setMedForm({ ...medForm, mrp: Number(e.target.value) })}
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Selling Price ₹ *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          required
                          value={medForm.selling_price}
                          onChange={(e) =>
                            setMedForm({ ...medForm, selling_price: Number(e.target.value) })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMedModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  {editingMed ? "Update Medicine" : "Save Medicine"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD BATCH MODAL */}
      {batchModalMed && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                Add Batch — {batchModalMed.name}
              </h3>
              <button
                type="button"
                onClick={() => setBatchModalMed(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddBatch} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Batch Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={batchForm.batch_number}
                    onChange={(e) => setBatchForm({ ...batchForm, batch_number: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Rack Location
                  </label>
                  <input
                    type="text"
                    value={batchForm.rack_location}
                    onChange={(e) => setBatchForm({ ...batchForm, rack_location: e.target.value })}
                    placeholder="A-12"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mfg Date
                  </label>
                  <input
                    type="date"
                    value={batchForm.mfg_date}
                    onChange={(e) => setBatchForm({ ...batchForm, mfg_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Expiry Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={batchForm.expiry_date}
                    onChange={(e) => setBatchForm({ ...batchForm, expiry_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Quantity Received *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={batchForm.quantity_received}
                    onChange={(e) =>
                      setBatchForm({ ...batchForm, quantity_received: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Purchase Price ₹ *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    value={batchForm.purchase_price}
                    onChange={(e) =>
                      setBatchForm({ ...batchForm, purchase_price: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">MRP ₹</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={batchForm.mrp}
                    onChange={(e) => setBatchForm({ ...batchForm, mrp: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Selling Price ₹ *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    value={batchForm.selling_price}
                    onChange={(e) =>
                      setBatchForm({ ...batchForm, selling_price: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBatchModalMed(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  Save Batch
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STOCK ADJUSTMENT MODAL */}
      {adjustBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                Adjust Stock — {adjustBatch.medName} ({adjustBatch.batch.batch_number})
              </h3>
              <button
                type="button"
                onClick={() => setAdjustBatch(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Current available quantity: <strong>{adjustBatch.batch.quantity_available}</strong>
            </p>
            <form onSubmit={handleAdjustStock} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Adjustment Type
                  </label>
                  <select
                    value={adjustForm.direction}
                    onChange={(e) =>
                      setAdjustForm({ ...adjustForm, direction: e.target.value as "in" | "out" })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="in">Increase (+)</option>
                    <option value="out">Decrease (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={adjustForm.quantity}
                    onChange={(e) =>
                      setAdjustForm({ ...adjustForm, quantity: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason *
                </label>
                <input
                  type="text"
                  required
                  value={adjustForm.reason}
                  onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                  placeholder="Physical count correction, damaged strip, etc."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustBatch(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  Apply Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STOCK MOVEMENTS MODAL */}
      {showMovements && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-4xl rounded-2xl bg-white border border-slate-200 shadow-xl p-6 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">Stock Movement History</h3>
              <button
                type="button"
                onClick={() => setShowMovements(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-2">Time</th>
                    <th className="py-2 px-2">Medicine</th>
                    <th className="py-2 px-2">Batch</th>
                    <th className="py-2 px-2">Type</th>
                    <th className="py-2 px-2 text-right">Change</th>
                    <th className="py-2 px-2 text-right">Balance</th>
                    <th className="py-2 px-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.map((mv) => (
                    <tr key={mv.id}>
                      <td className="py-2 px-2 text-slate-500">
                        {new Date(mv.created_at).toLocaleString()}
                      </td>
                      <td className="py-2 px-2 font-semibold">{mv.medicine_name}</td>
                      <td className="py-2 px-2 font-mono">{mv.batch_number}</td>
                      <td className="py-2 px-2 capitalize">{mv.movement_type.replace("_", " ")}</td>
                      <td
                        className={`py-2 px-2 text-right font-bold ${
                          mv.quantity_change >= 0 ? "text-[#087F5B]" : "text-rose-600"
                        }`}
                      >
                        {mv.quantity_change >= 0 ? `+${mv.quantity_change}` : mv.quantity_change}
                      </td>
                      <td className="py-2 px-2 text-right">{mv.balance_after}</td>
                      <td className="py-2 px-2 text-slate-500">{mv.reason || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

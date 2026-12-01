import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Bell,
  Building2,
  Database,
  Download,
  HardDriveDownload,
  KeyRound,
  Percent,
  Receipt,
  RotateCcw,
  Shield,
  Sparkles,
} from "lucide-react";
import { apiFetch, getStoredToken } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { PharmacyProfile } from "../types";

interface SystemInfo {
  ai_provider: string;
  ai_key_configured: boolean;
  local_ocr_available?: boolean;
  ai_model: string;
  database_dialect: string;
  max_upload_size_mb: number;
  backups: Array<{
    filename: string;
    size_bytes: number;
    created_at: string;
  }>;
}

export default function SettingsPage() {
  const { user, hasPermission, setShopName } = useAuth();
  const canManageSettings = hasPermission("settings.manage");
  const canManagePharmacy = hasPermission("pharmacy.manage");

  const [profile, setProfile] = useState<PharmacyProfile | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const prof = await apiFetch<PharmacyProfile>("/pharmacy/profile");
      setProfile(prof);
      if (canManageSettings) {
        const sys = await apiFetch<SystemInfo>("/settings/system-info");
        setSysInfo(sys);
      }
    } catch {
      // Ignore
    }
  }, [canManageSettings]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveBusinessSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setBanner(null);
    try {
      const updated = await apiFetch<PharmacyProfile>("/pharmacy/profile", {
        method: "PUT",
        body: JSON.stringify(profile),
      });
      setProfile(updated);
      setShopName(updated.shop_name);
      setBanner({ type: "success", text: "Business, GST, invoice, and notification settings saved." });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save settings",
      });
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setBanner({ type: "success", text: "Your account password has been updated." });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Password change failed",
      });
    }
  };

  const handleCreateBackup = async () => {
    setBanner(null);
    try {
      const res = await apiFetch<{ filename: string }>("/settings/backup", {
        method: "POST",
      });
      setBanner({ type: "success", text: `Database backup created: ${res.filename}` });
      await loadSettings();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Backup failed",
      });
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    const token = getStoredToken();
    const resp = await fetch(`/api/v1/settings/backups/${encodeURIComponent(filename)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreBackup = async (filename: string) => {
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string }>("/settings/restore", {
        method: "POST",
        body: JSON.stringify({ filename }),
      });
      setBanner({ type: "success", text: res.message });
      await loadSettings();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Restore failed",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Settings</h2>
          <p className="text-sm text-slate-500">
            Configure GST, invoice customization, expiry/stock notifications, account security, and database backups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/pharmacy"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <Building2 className="h-4 w-4 text-[#087F5B]" />
            Pharmacy Profile
          </Link>
          <Link
            to="/pharmacy"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <Shield className="h-4 w-4 text-[#14B8A6]" />
            Staff Permissions
          </Link>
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

      <div className="grid lg:grid-cols-2 gap-6">
        {/* GST, Invoice & Notification Config */}
        {profile && (
          <form
            onSubmit={handleSaveBusinessSettings}
            className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs space-y-5"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
              <Percent className="h-4 w-4 text-[#087F5B]" />
              GST, Invoice & Notification Settings
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pharmacy GSTIN
                </label>
                <input
                  type="text"
                  disabled={!canManagePharmacy}
                  value={profile.gstin}
                  onChange={(e) => setProfile({ ...profile, gstin: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl uppercase disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Default GST (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={28}
                  disabled={!canManagePharmacy}
                  value={profile.default_gst_percent}
                  onChange={(e) =>
                    setProfile({ ...profile, default_gst_percent: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  <Receipt className="h-3.5 w-3.5 inline mr-1 text-slate-400" />
                  Invoice Prefix
                </label>
                <input
                  type="text"
                  disabled={!canManagePharmacy}
                  value={profile.invoice_prefix}
                  onChange={(e) => setProfile({ ...profile, invoice_prefix: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  <Bell className="h-3.5 w-3.5 inline mr-1 text-slate-400" />
                  Expiry Warning Window (Days)
                </label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  disabled={!canManagePharmacy}
                  value={profile.expiry_warning_days}
                  onChange={(e) =>
                    setProfile({ ...profile, expiry_warning_days: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Invoice Print Footer Note
              </label>
              <textarea
                rows={2}
                disabled={!canManagePharmacy}
                value={profile.invoice_footer}
                onChange={(e) => setProfile({ ...profile, invoice_footer: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>

            <div className="flex flex-wrap gap-6 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canManagePharmacy}
                  checked={profile.low_stock_alert_enabled}
                  onChange={(e) =>
                    setProfile({ ...profile, low_stock_alert_enabled: e.target.checked })
                  }
                  className="accent-[#087F5B]"
                />
                Enable Low-Stock Notifications
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canManagePharmacy}
                  checked={profile.expiry_alert_enabled}
                  onChange={(e) =>
                    setProfile({ ...profile, expiry_alert_enabled: e.target.checked })
                  }
                  className="accent-[#087F5B]"
                />
                Enable Expiry Notifications
              </label>
            </div>

            {canManagePharmacy && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  Save Business Settings
                </button>
              </div>
            )}
          </form>
        )}

        {/* Account Security */}
        <div className="space-y-6">
          <form
            onSubmit={handleChangePassword}
            className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
              <KeyRound className="h-4 w-4 text-[#087F5B]" />
              Account Security ({user?.username})
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
              >
                Update Password
              </button>
            </div>
          </form>

          {/* System Info & Backups */}
          {sysInfo && (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <Database className="h-4 w-4 text-[#14B8A6]" />
                  System, AI OCR & Database Backups
                </div>
                <button
                  type="button"
                  onClick={() => void handleCreateBackup()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-[#087F5B] hover:bg-emerald-100 text-xs font-semibold"
                >
                  <HardDriveDownload className="h-3.5 w-3.5" />
                  Create Backup
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#F7F9FC] p-3.5 rounded-xl border border-slate-200/70">
                <div>
                  <span className="text-slate-500">Database:</span>{" "}
                  <strong className="uppercase">{sysInfo.database_dialect}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Max Invoice Size:</span>{" "}
                  <strong>{sysInfo.max_upload_size_mb} MB</strong>
                </div>
                <div className="col-span-2 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#087F5B]" />
                  <span className="text-slate-500">AI Invoice OCR:</span>
                  <strong>{sysInfo.ai_provider}</strong>
                  <span className="text-slate-400">
                    (
                    {sysInfo.ai_key_configured
                      ? `External AI Key active • ${sysInfo.ai_model}`
                      : sysInfo.local_ocr_available
                        ? "Local RapidOCR (PaddleOCR ONNX) + PDF parser active"
                        : "Local PDF parser / Manual verification"}
                    )
                  </span>
                </div>
              </div>

              {sysInfo.backups.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-600 mb-2">
                    Recent Local Backups ({sysInfo.backups.length})
                  </div>
                  <ul className="divide-y divide-slate-100 text-xs max-h-40 overflow-y-auto">
                    {sysInfo.backups.slice(0, 5).map((b) => (
                      <li key={b.filename} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-slate-700 truncate">{b.filename}</div>
                          <div className="text-[11px] text-slate-400">
                            {(b.size_bytes / 1024).toFixed(1)} KB
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleDownloadBackup(b.filename)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                          >
                            <Download className="h-3 w-3" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRestoreBackup(b.filename)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-200 text-amber-800 hover:bg-amber-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

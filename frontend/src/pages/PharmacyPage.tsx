import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Building2,
  Check,
  Edit3,
  History,
  Plus,
  Search,
  Shield,
  UserCheck,
  UserX,
  Users,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  PermissionItem,
  PharmacyProfile,
  RoleItem,
  StaffMember,
} from "../types";

type TabKey = "profile" | "staff" | "roles" | "audit";

interface AuditEntry {
  id: number;
  username: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export default function PharmacyPage() {
  const { user, hasPermission, setShopName } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>("profile");

  const [profile, setProfile] = useState<PharmacyProfile | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);

  const [staffSearch, setStaffSearch] = useState("");
  const [staffRoleFilter, setStaffRoleFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Staff modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [formFullName, setFormFullName] = useState("");
  const [formUsername, setFormUsername] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formRoleId, setFormRoleId] = useState<number>(0);
  const [formPassword, setFormPassword] = useState("");

  const canManagePharmacy = hasPermission("pharmacy.manage");
  const canViewStaff = hasPermission("staff.view");
  const canManageStaff = hasPermission("staff.manage");
  const canViewAudit = hasPermission("audit.view");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [profRes, rolesRes, permsRes] = await Promise.all([
        apiFetch<PharmacyProfile>("/pharmacy/profile"),
        apiFetch<RoleItem[]>("/pharmacy/roles"),
        apiFetch<PermissionItem[]>("/pharmacy/permissions"),
      ]);
      setProfile(profRes);
      setRoles(rolesRes);
      setPermissions(permsRes);
      if (rolesRes.length > 0 && formRoleId === 0) {
        const defaultStaffRole = rolesRes.find((r) => r.name === "staff") ?? rolesRes[0];
        setFormRoleId(defaultStaffRole.id);
      }

      if (canViewStaff) {
        const staffRes = await apiFetch<StaffMember[]>("/pharmacy/staff");
        setStaff(staffRes);
      }
      if (canViewAudit) {
        const auditRes = await apiFetch<{ items: AuditEntry[] }>("/pharmacy/audit-logs?limit=50");
        setAuditLogs(auditRes.items);
      }
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load pharmacy data",
      });
    } finally {
      setLoading(false);
    }
  }, [canViewStaff, canViewAudit, formRoleId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e: FormEvent) => {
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
      setBanner({ type: "success", text: "Pharmacy profile and business settings saved." });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save profile",
      });
    }
  };

  const openAddStaff = () => {
    setEditingStaff(null);
    setFormFullName("");
    setFormUsername("");
    setFormEmail("");
    setFormPhone("");
    const defaultRole = roles.find((r) => r.name === "staff") ?? roles[0];
    setFormRoleId(defaultRole?.id ?? 0);
    setFormPassword("");
    setModalOpen(true);
  };

  const openEditStaff = (member: StaffMember) => {
    setEditingStaff(member);
    setFormFullName(member.full_name);
    setFormUsername(member.username);
    setFormEmail(member.email);
    setFormPhone(member.phone ?? "");
    setFormRoleId(member.role_id);
    setFormPassword("");
    setModalOpen(true);
  };

  const handleStaffSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      if (editingStaff) {
        await apiFetch<StaffMember>(`/pharmacy/staff/${editingStaff.id}`, {
          method: "PUT",
          body: JSON.stringify({
            full_name: formFullName,
            email: formEmail,
            phone: formPhone,
            role_id: formRoleId,
            ...(formPassword ? { new_password: formPassword } : {}),
          }),
        });
        setBanner({ type: "success", text: `Updated staff account ${formFullName}.` });
      } else {
        await apiFetch<StaffMember>("/pharmacy/staff", {
          method: "POST",
          body: JSON.stringify({
            full_name: formFullName,
            username: formUsername,
            email: formEmail,
            phone: formPhone || null,
            role_id: formRoleId,
            password: formPassword,
          }),
        });
        setBanner({ type: "success", text: `Created staff account ${formUsername}.` });
      }
      setModalOpen(false);
      await loadAll();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save staff member",
      });
    }
  };

  const toggleStaffStatus = async (member: StaffMember) => {
    setBanner(null);
    try {
      await apiFetch<StaffMember>(`/pharmacy/staff/${member.id}`, {
        method: "PUT",
        body: JSON.stringify({ is_active: !member.is_active }),
      });
      setBanner({
        type: "success",
        text: `${member.full_name} is now ${!member.is_active ? "active" : "deactivated"}.`,
      });
      await loadAll();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to change staff status",
      });
    }
  };

  const toggleRolePermission = async (role: RoleItem, permCode: string) => {
    if (role.name === "admin" || !canManageStaff) return;
    const exists = role.permission_codes.includes(permCode);
    const nextCodes = exists
      ? role.permission_codes.filter((c) => c !== permCode)
      : [...role.permission_codes, permCode];

    try {
      const updated = await apiFetch<RoleItem>(`/pharmacy/roles/${role.id}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ permission_codes: nextCodes }),
      });
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setBanner({ type: "success", text: `Permissions updated for ${role.name}.` });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update permissions",
      });
    }
  };

  const filteredStaff = staff.filter((s) => {
    const q = staffSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      s.full_name.toLowerCase().includes(q) ||
      s.username.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q);
    const matchesRole = !staffRoleFilter || s.role_name === staffRoleFilter;
    return matchesSearch && matchesRole;
  });

  if (loading && !profile) {
    return <div className="p-8 text-sm text-slate-500">Loading pharmacy settings...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Pharmacy Management</h2>
          <p className="text-sm text-slate-500">
            Manage store registration details, GSTIN, staff accounts, and role permissions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 bg-white p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === "profile"
                ? "bg-[#087F5B] text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Shop Profile
          </button>
          {canViewStaff && (
            <button
              type="button"
              onClick={() => setActiveTab("staff")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === "staff"
                  ? "bg-[#087F5B] text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Staff ({staff.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab("roles")}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === "roles"
                ? "bg-[#087F5B] text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Roles & Permissions
          </button>
          {canViewAudit && (
            <button
              type="button"
              onClick={() => setActiveTab("audit")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === "audit"
                  ? "bg-[#087F5B] text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Audit Logs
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

      {/* TAB 1: PROFILE */}
      {activeTab === "profile" && profile && (
        <form
          onSubmit={handleSaveProfile}
          className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-2xs space-y-6"
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pharmacy Name *
              </label>
              <input
                type="text"
                required
                disabled={!canManagePharmacy}
                value={profile.shop_name}
                onChange={(e) => setProfile({ ...profile, shop_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tagline
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.tagline ?? ""}
                onChange={(e) => setProfile({ ...profile, tagline: e.target.value })}
                placeholder="Trusted Neighborhood Pharmacy"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                GSTIN
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.gstin}
                onChange={(e) => setProfile({ ...profile, gstin: e.target.value.toUpperCase() })}
                placeholder="33AAAAA0000A1Z5"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl uppercase disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contact Number
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.phone}
                onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Email Address
              </label>
              <input
                type="email"
                disabled={!canManagePharmacy}
                value={profile.email}
                onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Drug License #1
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.dl_number_1}
                onChange={(e) => setProfile({ ...profile, dl_number_1: e.target.value })}
                placeholder="TN-20B-XXXXX"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Drug License #2
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.dl_number_2}
                onChange={(e) => setProfile({ ...profile, dl_number_2: e.target.value })}
                placeholder="TN-21B-XXXXX"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Shop Address
              </label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.address}
                onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.city}
                onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">State</label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.state}
                onChange={(e) => setProfile({ ...profile, state: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pincode</label>
              <input
                type="text"
                disabled={!canManagePharmacy}
                value={profile.pincode}
                onChange={(e) => setProfile({ ...profile, pincode: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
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
            <div className="flex flex-col justify-end gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  disabled={!canManagePharmacy}
                  checked={profile.low_stock_alert_enabled}
                  onChange={(e) =>
                    setProfile({ ...profile, low_stock_alert_enabled: e.target.checked })
                  }
                  className="accent-[#087F5B]"
                />
                Low-stock alerts
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  disabled={!canManagePharmacy}
                  checked={profile.expiry_alert_enabled}
                  onChange={(e) =>
                    setProfile({ ...profile, expiry_alert_enabled: e.target.checked })
                  }
                  className="accent-[#087F5B]"
                />
                Expiry alerts
              </label>
            </div>
          </div>

          {canManagePharmacy && (
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold transition-colors"
              >
                Save Pharmacy Profile
              </button>
            </div>
          )}
        </form>
      )}

      {/* TAB 2: STAFF */}
      {activeTab === "staff" && canViewStaff && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  placeholder="Search staff name, username..."
                  className="pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl w-64"
                />
              </div>
              <select
                value={staffRoleFilter}
                onChange={(e) => setStaffRoleFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="">All Roles</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            {canManageStaff && (
              <button
                type="button"
                onClick={openAddStaff}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
              >
                <Plus className="h-4 w-4" />
                Add Staff
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-3 px-2 font-semibold">Name</th>
                  <th className="py-3 px-2 font-semibold">Username</th>
                  <th className="py-3 px-2 font-semibold">Email / Phone</th>
                  <th className="py-3 px-2 font-semibold">Role</th>
                  <th className="py-3 px-2 font-semibold">Status</th>
                  {canManageStaff && <th className="py-3 px-2 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStaff.map((member) => (
                  <tr key={member.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-2 font-semibold text-[#0F172A]">
                      {member.full_name}
                    </td>
                    <td className="py-3 px-2 text-slate-600">{member.username}</td>
                    <td className="py-3 px-2 text-slate-600">
                      <div>{member.email}</div>
                      {member.phone && (
                        <div className="text-xs text-slate-400">{member.phone}</div>
                      )}
                    </td>
                    <td className="py-3 px-2">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-50 text-[#087F5B] capitalize">
                        {member.role_name}
                      </span>
                    </td>
                    <td className="py-3 px-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          member.is_active
                            ? "bg-emerald-50 text-[#087F5B]"
                            : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {member.is_active ? "Active" : "Deactivated"}
                      </span>
                    </td>
                    {canManageStaff && (
                      <td className="py-3 px-2 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => openEditStaff(member)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        {member.id !== user?.id && (
                          <button
                            type="button"
                            onClick={() => void toggleStaffStatus(member)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium ${
                              member.is_active
                                ? "border border-rose-200 text-rose-700 hover:bg-rose-50"
                                : "border border-emerald-200 text-[#087F5B] hover:bg-emerald-50"
                            }`}
                          >
                            {member.is_active ? (
                              <>
                                <UserX className="h-3.5 w-3.5" />
                                Deactivate
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" />
                                Activate
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ROLES & PERMISSIONS */}
      {activeTab === "roles" && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs overflow-x-auto">
          <p className="text-xs text-slate-500 mb-4">
            Admin retains full permissions. Click any permission cell for Pharmacist or Staff to
            toggle access in real time.
          </p>
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Module</th>
                <th className="py-2.5 px-3 font-semibold">Permission</th>
                {roles.map((r) => (
                  <th key={r.id} className="py-2.5 px-3 font-semibold capitalize text-center">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {permissions.map((perm) => (
                <tr key={perm.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 capitalize text-slate-500">{perm.module}</td>
                  <td className="py-2.5 px-3 font-medium text-[#0F172A]">
                    {perm.name}
                    <span className="ml-2 text-[10px] text-slate-400">{perm.code}</span>
                  </td>
                  {roles.map((role) => {
                    const checked = role.permission_codes.includes(perm.code);
                    const disabled = role.name === "admin" || !canManageStaff;
                    return (
                      <td key={role.id} className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => void toggleRolePermission(role, perm.code)}
                          className={`h-6 w-6 rounded-md inline-flex items-center justify-center border transition-colors ${
                            checked
                              ? "bg-[#087F5B] border-[#087F5B] text-white"
                              : "bg-white border-slate-300 text-transparent"
                          } ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 4: AUDIT LOGS */}
      {activeTab === "audit" && canViewAudit && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-2xs overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 px-2 font-semibold">Timestamp</th>
                <th className="py-2.5 px-2 font-semibold">User</th>
                <th className="py-2.5 px-2 font-semibold">Action</th>
                <th className="py-2.5 px-2 font-semibold">Entity</th>
                <th className="py-2.5 px-2 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-2 text-slate-500">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-2 font-medium text-[#0F172A]">{a.username}</td>
                  <td className="py-2.5 px-2 font-mono text-[#087F5B]">{a.action}</td>
                  <td className="py-2.5 px-2 text-slate-600">
                    {a.entity_type} {a.entity_id ? `#${a.entity_id}` : ""}
                  </td>
                  <td className="py-2.5 px-2 text-slate-500">
                    {a.details ? JSON.stringify(a.details) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ADD / EDIT STAFF MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#0F172A]">
                {editingStaff ? "Edit Staff Member" : "Add New Staff Member"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleStaffSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={formFullName}
                  onChange={(e) => setFormFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              {!editingStaff && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username *
                  </label>
                  <input
                    type="text"
                    required
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email *
                </label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Role *
                  </label>
                  <select
                    value={formRoleId}
                    onChange={(e) => setFormRoleId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white capitalize"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {editingStaff ? "New Password (leave blank to keep)" : "Password (min 8 chars) *"}
                </label>
                <input
                  type="password"
                  required={!editingStaff}
                  minLength={formPassword ? 8 : undefined}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#087F5B] hover:bg-[#066B4C] text-white text-sm font-semibold"
                >
                  {editingStaff ? "Save Changes" : "Create Staff"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

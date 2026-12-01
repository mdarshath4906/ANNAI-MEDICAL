export interface User {
  id: number;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  role_id: number;
  role_name: string;
  permissions: string[];
  is_active: boolean;
  last_login_at?: string | null;
}

export interface BootstrapStatus {
  needs_setup: boolean;
  shop_name: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface DashboardKPIs {
  total_medicines: number;
  total_stock_value: number;
  todays_sales: number;
  todays_sales_count: number;
  low_stock_count: number;
  near_expiry_count: number;
  expired_count: number;
  total_suppliers: number;
  pending_invoices_count: number;
}

export interface DashboardSummary {
  kpis: DashboardKPIs;
  sales_overview: Array<{
    date: string;
    label: string;
    sales: number;
    orders: number;
  }>;
  monthly_revenue: Array<{
    month: string;
    label: string;
    revenue: number;
    purchases: number;
  }>;
  recent_sales: Array<{
    id: number;
    invoice_number: string;
    customer_name: string;
    grand_total: number;
    payment_method: string;
    status: string;
    created_at: string;
  }>;
  recent_purchases: Array<{
    id: number;
    purchase_number: string;
    supplier_name: string;
    invoice_number: string;
    invoice_date: string;
    grand_total: number;
    payment_status: string;
  }>;
  low_stock_medicines: Array<{
    id: number;
    name: string;
    brand_name: string;
    strength: string;
    dosage_form: string;
    available_quantity: number;
    min_stock_level: number;
  }>;
  near_expiry_medicines: Array<{
    batch_id: number;
    medicine_id: number;
    medicine_name: string;
    strength: string;
    batch_number: string;
    expiry_date: string;
    days_remaining: number;
    quantity_available: number;
  }>;
  recent_supplier_invoices: Array<{
    id: number;
    original_filename: string;
    invoice_number: string | null;
    status: string;
    ocr_provider: string;
    created_at: string;
  }>;
}

export interface NotificationItem {
  id: string;
  type: "expired" | "near_expiry" | "pending_invoice";
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  link: string;
}

export interface GlobalSearchItem {
  id: number;
  name: string;
  brand_name: string;
  generic_name: string;
  strength: string;
  dosage_form: string;
  barcode?: string | null;
  available_quantity: number;
}

export interface PharmacyProfile {
  id: number;
  shop_name: string;
  tagline?: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  gstin: string;
  dl_number_1: string;
  dl_number_2: string;
  invoice_prefix: string;
  invoice_footer: string;
  default_gst_percent: number;
  expiry_warning_days: number;
  low_stock_alert_enabled: boolean;
  expiry_alert_enabled: boolean;
  updated_at: string;
}

export interface StaffMember {
  id: number;
  full_name: string;
  username: string;
  email: string;
  phone?: string | null;
  role_id: number;
  role_name: string;
  is_active: boolean;
  last_login_at?: string | null;
  created_at: string;
}

export interface PermissionItem {
  id: number;
  code: string;
  name: string;
  module: string;
}

export interface RoleItem {
  id: number;
  name: string;
  description: string;
  is_system: boolean;
  permission_codes: string[];
}

export interface MedicineBatch {
  id: number;
  medicine_id: number;
  medicine_name?: string | null;
  supplier_id?: number | null;
  supplier_name?: string | null;
  batch_number: string;
  mfg_date?: string | null;
  expiry_date: string;
  purchase_price: number;
  mrp: number;
  selling_price: number;
  gst_percent: number;
  quantity_received: number;
  quantity_available: number;
  rack_location?: string | null;
  status: string;
  expiry_state: "healthy" | "near_expiry" | "expired" | "depleted";
  days_to_expiry: number;
  created_at: string;
}

export interface Medicine {
  id: number;
  name: string;
  brand_name: string;
  generic_name: string;
  category: string;
  manufacturer: string;
  strength: string;
  dosage_form: string;
  hsn_code?: string | null;
  barcode?: string | null;
  default_gst_percent: number;
  min_stock_level: number;
  requires_prescription: boolean;
  description?: string | null;
  is_active: boolean;
  total_available: number;
  expired_quantity: number;
  is_low_stock: boolean;
  batch_count: number;
  batches: MedicineBatch[];
  created_at: string;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  medicine_id: number;
  medicine_name: string;
  batch_id: number;
  batch_number: string;
  movement_type: string;
  quantity_change: number;
  balance_after: number;
  reason?: string | null;
  created_at: string;
}

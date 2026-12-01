from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, EmailStr, Field


class PharmacyProfileOut(BaseModel):
    id: int
    shop_name: str
    tagline: Optional[str] = None
    address: str
    city: str
    state: str
    pincode: str
    phone: str
    email: str
    gstin: str
    dl_number_1: str
    dl_number_2: str
    invoice_prefix: str
    invoice_footer: str
    default_gst_percent: float
    expiry_warning_days: int
    low_stock_alert_enabled: bool
    expiry_alert_enabled: bool
    updated_at: datetime


class PharmacyProfileUpdate(BaseModel):
    shop_name: str = Field(..., min_length=2, max_length=160)
    tagline: Optional[str] = Field(default=None, max_length=200)
    address: str = Field(default="", max_length=500)
    city: str = Field(default="", max_length=80)
    state: str = Field(default="Tamil Nadu", max_length=80)
    pincode: str = Field(default="", max_length=15)
    phone: str = Field(default="", max_length=25)
    email: str = Field(default="", max_length=160)
    gstin: str = Field(default="", max_length=20)
    dl_number_1: str = Field(default="", max_length=60)
    dl_number_2: str = Field(default="", max_length=60)
    invoice_prefix: str = Field(default="AM-INV", min_length=2, max_length=20)
    invoice_footer: str = Field(default="", max_length=500)
    default_gst_percent: float = Field(default=12.0, ge=0.0, le=28.0)
    expiry_warning_days: int = Field(default=90, ge=7, le=365)
    low_stock_alert_enabled: bool = True
    expiry_alert_enabled: bool = True


class StaffCreate(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    username: str = Field(..., min_length=3, max_length=60, pattern=r"^[a-zA-Z0-9_.-]+$")
    email: EmailStr
    phone: Optional[str] = Field(default=None, max_length=20)
    role_id: int
    password: str = Field(..., min_length=8, max_length=128)


class StaffUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=20)
    role_id: Optional[int] = None
    is_active: Optional[bool] = None
    new_password: Optional[str] = Field(default=None, min_length=8, max_length=128)


class StaffOut(BaseModel):
    id: int
    full_name: str
    username: str
    email: str
    phone: Optional[str] = None
    role_id: int
    role_name: str
    is_active: bool
    last_login_at: Optional[datetime] = None
    created_at: datetime


class PermissionOut(BaseModel):
    id: int
    code: str
    name: str
    module: str


class RoleOut(BaseModel):
    id: int
    name: str
    description: str
    is_system: bool
    permission_codes: List[str]


class RolePermissionsUpdate(BaseModel):
    permission_codes: List[str]

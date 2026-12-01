from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class MedicineBatchCreate(BaseModel):
    supplier_id: Optional[int] = None
    batch_number: str = Field(..., min_length=1, max_length=80)
    mfg_date: Optional[date] = None
    expiry_date: date
    purchase_price: float = Field(..., ge=0.0)
    mrp: float = Field(default=0.0, ge=0.0)
    selling_price: float = Field(..., ge=0.0)
    gst_percent: float = Field(default=12.0, ge=0.0, le=28.0)
    quantity_received: int = Field(..., ge=0)
    rack_location: Optional[str] = Field(default=None, max_length=60)


class MedicineBatchOut(BaseModel):
    id: int
    medicine_id: int
    medicine_name: Optional[str] = None
    supplier_id: Optional[int] = None
    supplier_name: Optional[str] = None
    batch_number: str
    mfg_date: Optional[date] = None
    expiry_date: date
    purchase_price: float
    mrp: float
    selling_price: float
    gst_percent: float
    quantity_received: int
    quantity_available: int
    rack_location: Optional[str] = None
    status: str
    expiry_state: str
    days_to_expiry: int
    created_at: datetime


class StockAdjustmentRequest(BaseModel):
    direction: str = Field(..., pattern=r"^(in|out)$")
    quantity: int = Field(..., gt=0)
    reason: str = Field(..., min_length=2, max_length=255)


class MedicineCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=180)
    brand_name: str = Field(default="", max_length=160)
    generic_name: str = Field(default="", max_length=180)
    category: str = Field(default="General", max_length=100)
    manufacturer: str = Field(default="", max_length=160)
    strength: str = Field(default="", max_length=80)
    dosage_form: str = Field(default="Tablet", max_length=80)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    barcode: Optional[str] = Field(default=None, max_length=80)
    default_gst_percent: float = Field(default=12.0, ge=0.0, le=28.0)
    min_stock_level: int = Field(default=10, ge=0)
    requires_prescription: bool = False
    description: Optional[str] = None
    initial_batch: Optional[MedicineBatchCreate] = None


class MedicineUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=180)
    brand_name: Optional[str] = Field(default=None, max_length=160)
    generic_name: Optional[str] = Field(default=None, max_length=180)
    category: Optional[str] = Field(default=None, max_length=100)
    manufacturer: Optional[str] = Field(default=None, max_length=160)
    strength: Optional[str] = Field(default=None, max_length=80)
    dosage_form: Optional[str] = Field(default=None, max_length=80)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    barcode: Optional[str] = Field(default=None, max_length=80)
    default_gst_percent: Optional[float] = Field(default=None, ge=0.0, le=28.0)
    min_stock_level: Optional[int] = Field(default=None, ge=0)
    requires_prescription: Optional[bool] = None
    description: Optional[str] = None
    is_active: Optional[bool] = None


class MedicineOut(BaseModel):
    id: int
    name: str
    brand_name: str
    generic_name: str
    category: str
    manufacturer: str
    strength: str
    dosage_form: str
    hsn_code: Optional[str] = None
    barcode: Optional[str] = None
    default_gst_percent: float
    min_stock_level: int
    requires_prescription: bool
    description: Optional[str] = None
    is_active: bool
    total_available: int
    expired_quantity: int
    is_low_stock: bool
    batch_count: int
    batches: List[MedicineBatchOut] = []
    created_at: datetime
    updated_at: datetime

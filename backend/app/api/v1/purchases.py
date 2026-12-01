from datetime import date, datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import Medicine
from app.models.supplier import (
    Purchase,
    PurchaseOrder,
    PurchaseOrderItem,
    Supplier,
)
from app.services.purchase_service import PurchaseItemInput, create_purchase_atomic
from app.utils.audit import log_audit

router = APIRouter(prefix="/purchases", tags=["Purchase Management"])


class ManualPurchaseItem(BaseModel):
    medicine_id: int
    batch_number: str = Field(..., min_length=1, max_length=80)
    mfg_date: Optional[date] = None
    expiry_date: date
    hsn_code: Optional[str] = None
    quantity: int = Field(..., ge=0)
    free_quantity: int = Field(default=0, ge=0)
    rejected_quantity: int = Field(default=0, ge=0)
    returned_quantity: int = Field(default=0, ge=0)
    purchase_rate: float = Field(..., ge=0.0)
    mrp: float = Field(default=0.0, ge=0.0)
    selling_price: float = Field(..., ge=0.0)
    discount_percent: float = Field(default=0.0, ge=0.0, le=100.0)
    gst_percent: float = Field(default=12.0, ge=0.0, le=28.0)
    rack_location: Optional[str] = None


class ManualPurchaseCreate(BaseModel):
    supplier_id: int
    invoice_number: str = Field(..., min_length=1, max_length=80)
    invoice_date: date
    po_id: Optional[int] = None
    paid_amount: float = Field(default=0.0, ge=0.0)
    payment_method: str = Field(default="bank")
    notes: Optional[str] = None
    items: List[ManualPurchaseItem]


class PurchaseOrderItemCreate(BaseModel):
    medicine_id: Optional[int] = None
    medicine_name: str = Field(..., min_length=1, max_length=180)
    ordered_quantity: int = Field(..., gt=0)
    expected_rate: float = Field(default=0.0, ge=0.0)


class PurchaseOrderCreate(BaseModel):
    supplier_id: int
    order_date: Optional[date] = None
    expected_date: Optional[date] = None
    notes: Optional[str] = None
    items: List[PurchaseOrderItemCreate]


@router.post("/manual", status_code=status.HTTP_201_CREATED)
def create_manual_purchase(
    payload: ManualPurchaseCreate,
    request: Request,
    current_user: User = Depends(require_permissions("purchases.manage")),
    db: Session = Depends(get_db),
):
    purchase = create_purchase_atomic(
        db,
        supplier_id=payload.supplier_id,
        invoice_number=payload.invoice_number,
        invoice_date=payload.invoice_date,
        po_id=payload.po_id,
        paid_amount=payload.paid_amount,
        payment_method=payload.payment_method,
        notes=payload.notes,
        items=[
            PurchaseItemInput(
                medicine_id=it.medicine_id,
                batch_number=it.batch_number,
                mfg_date=it.mfg_date,
                expiry_date=it.expiry_date,
                hsn_code=it.hsn_code,
                quantity=it.quantity,
                free_quantity=it.free_quantity,
                rejected_quantity=it.rejected_quantity,
                returned_quantity=it.returned_quantity,
                purchase_rate=it.purchase_rate,
                mrp=it.mrp,
                selling_price=it.selling_price,
                discount_percent=it.discount_percent,
                gst_percent=it.gst_percent,
                rack_location=it.rack_location,
            )
            for it in payload.items
        ],
        user=current_user,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(purchase)
    return {
        "id": purchase.id,
        "purchase_number": purchase.purchase_number,
        "invoice_number": purchase.invoice_number,
        "grand_total": purchase.grand_total,
        "payment_status": purchase.payment_status,
    }


@router.get("/history")
def list_purchase_history(
    supplier_id: Optional[int] = Query(default=None),
    search: Optional[str] = Query(default=None),
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Purchase, Supplier.company_name)
        .join(Supplier, Supplier.id == Purchase.supplier_id)
        .order_by(Purchase.created_at.desc())
    )
    if supplier_id is not None:
        stmt = stmt.where(Purchase.supplier_id == supplier_id)
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            (Purchase.purchase_number.ilike(term))
            | (Purchase.invoice_number.ilike(term))
            | (Supplier.company_name.ilike(term))
        )

    rows = db.execute(stmt).all()
    return {
        "items": [
            {
                "id": p.id,
                "purchase_number": p.purchase_number,
                "supplier_id": p.supplier_id,
                "supplier_name": sup_name,
                "supplier_invoice_id": p.supplier_invoice_id,
                "invoice_number": p.invoice_number,
                "invoice_date": p.invoice_date.isoformat(),
                "subtotal": round(p.subtotal, 2),
                "discount_amount": round(p.discount_amount, 2),
                "gst_amount": round(p.gst_amount, 2),
                "grand_total": round(p.grand_total, 2),
                "paid_amount": round(p.paid_amount, 2),
                "payment_status": p.payment_status,
                "created_at": p.created_at.isoformat(),
            }
            for p, sup_name in rows
        ]
    }


@router.get("/orders")
def list_purchase_orders(
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    orders = (
        db.scalars(
            select(PurchaseOrder)
            .options(joinedload(PurchaseOrder.items))
            .order_by(PurchaseOrder.created_at.desc())
        )
        .unique()
        .all()
    )
    sup_map = {
        sid: name for sid, name in db.execute(select(Supplier.id, Supplier.company_name)).all()
    }
    return {
        "items": [
            {
                "id": po.id,
                "po_number": po.po_number,
                "supplier_id": po.supplier_id,
                "supplier_name": sup_map.get(po.supplier_id, "Unknown"),
                "order_date": po.order_date.isoformat(),
                "expected_date": po.expected_date.isoformat() if po.expected_date else None,
                "status": po.status,
                "notes": po.notes,
                "items": [
                    {
                        "id": it.id,
                        "medicine_id": it.medicine_id,
                        "medicine_name": it.medicine_name,
                        "ordered_quantity": it.ordered_quantity,
                        "expected_rate": round(it.expected_rate, 2),
                    }
                    for it in po.items
                ],
            }
            for po in orders
        ]
    }


@router.post("/orders", status_code=status.HTTP_201_CREATED)
def create_purchase_order(
    payload: PurchaseOrderCreate,
    request: Request,
    current_user: User = Depends(require_permissions("purchases.manage")),
    db: Session = Depends(get_db),
):
    sup = db.get(Supplier, payload.supplier_id)
    if sup is None:
        raise HTTPException(status_code=404, detail="Supplier not found")
    if not payload.items:
        raise HTTPException(status_code=400, detail="PO must contain at least one item")

    cnt = int(db.scalar(select(func.count(PurchaseOrder.id))) or 0) + 1
    po_number = f"PO-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{cnt:04d}"

    po = PurchaseOrder(
        po_number=po_number,
        supplier_id=sup.id,
        order_date=payload.order_date or date.today(),
        expected_date=payload.expected_date,
        status="ordered",
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(po)
    db.flush()

    for it in payload.items:
        db.add(
            PurchaseOrderItem(
                po_id=po.id,
                medicine_id=it.medicine_id,
                medicine_name=it.medicine_name.strip(),
                ordered_quantity=it.ordered_quantity,
                expected_rate=it.expected_rate,
            )
        )

    log_audit(
        db,
        user=current_user,
        action="purchase_order.created",
        entity_type="purchase_order",
        entity_id=po.id,
        details={"po_number": po_number, "supplier_id": sup.id},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"id": po.id, "po_number": po.po_number, "status": po.status}


@router.get("/{purchase_id}")
def get_purchase_detail(
    purchase_id: int,
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    purchase = db.scalar(
        select(Purchase)
        .options(joinedload(Purchase.items), joinedload(Purchase.supplier))
        .where(Purchase.id == purchase_id)
    )
    if purchase is None:
        raise HTTPException(status_code=404, detail="Purchase not found")

    med_ids = [it.medicine_id for it in purchase.items]
    med_map = {
        m.id: m.name
        for m in db.scalars(select(Medicine).where(Medicine.id.in_(med_ids))).all()
    } if med_ids else {}

    return {
        "id": purchase.id,
        "purchase_number": purchase.purchase_number,
        "supplier_id": purchase.supplier_id,
        "supplier_name": purchase.supplier.company_name if purchase.supplier else "",
        "invoice_number": purchase.invoice_number,
        "invoice_date": purchase.invoice_date.isoformat(),
        "subtotal": round(purchase.subtotal, 2),
        "discount_amount": round(purchase.discount_amount, 2),
        "gst_amount": round(purchase.gst_amount, 2),
        "grand_total": round(purchase.grand_total, 2),
        "paid_amount": round(purchase.paid_amount, 2),
        "payment_status": purchase.payment_status,
        "notes": purchase.notes,
        "items": [
            {
                "id": it.id,
                "medicine_id": it.medicine_id,
                "medicine_name": med_map.get(it.medicine_id, f"Medicine #{it.medicine_id}"),
                "batch_number": it.batch_number,
                "expiry_date": it.expiry_date.isoformat(),
                "quantity": it.quantity,
                "free_quantity": it.free_quantity,
                "rejected_quantity": it.rejected_quantity,
                "returned_quantity": it.returned_quantity,
                "purchase_rate": round(it.purchase_rate, 2),
                "mrp": round(it.mrp, 2),
                "selling_price": round(it.selling_price, 2),
                "gst_percent": it.gst_percent,
                "line_total": round(it.line_total, 2),
            }
            for it in purchase.items
        ],
    }

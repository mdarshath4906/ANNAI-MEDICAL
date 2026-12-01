from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.sales import Payment
from app.models.supplier import Purchase, Supplier
from app.utils.audit import log_audit

router = APIRouter(prefix="/suppliers", tags=["Supplier Management"])


class SupplierCreate(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=180)
    contact_person: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=25)
    email: Optional[str] = Field(default=None, max_length=160)
    address: str = Field(default="", max_length=500)
    gstin: str = Field(default="", max_length=20)
    dl_number: Optional[str] = Field(default=None, max_length=60)
    opening_balance: float = Field(default=0.0, ge=0.0)


class SupplierUpdate(BaseModel):
    company_name: Optional[str] = Field(default=None, min_length=2, max_length=180)
    contact_person: Optional[str] = Field(default=None, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=25)
    email: Optional[str] = Field(default=None, max_length=160)
    address: Optional[str] = Field(default=None, max_length=500)
    gstin: Optional[str] = Field(default=None, max_length=20)
    dl_number: Optional[str] = Field(default=None, max_length=60)
    is_active: Optional[bool] = None


class SupplierOut(BaseModel):
    id: int
    company_name: str
    contact_person: str
    phone: str
    email: Optional[str] = None
    address: str
    gstin: str
    dl_number: Optional[str] = None
    opening_balance: float
    outstanding_balance: float
    is_active: bool
    purchase_count: int = 0
    total_purchased: float = 0.0
    created_at: datetime


class SupplierPaymentCreate(BaseModel):
    amount: float = Field(..., gt=0.0)
    payment_method: str = Field(default="bank", pattern=r"^(cash|upi|card|bank|cheque)$")
    purchase_id: Optional[int] = None
    reference_number: Optional[str] = Field(default=None, max_length=100)
    payment_date: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)


@router.get("", response_model=List[SupplierOut])
def list_suppliers(
    search: Optional[str] = Query(default=None),
    include_inactive: bool = Query(default=False),
    _current_user: User = Depends(require_permissions("suppliers.view")),
    db: Session = Depends(get_db),
):
    stmt = select(Supplier).order_by(Supplier.company_name.asc())
    if not include_inactive:
        stmt = stmt.where(Supplier.is_active.is_(True))
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Supplier.company_name.ilike(term),
                Supplier.contact_person.ilike(term),
                Supplier.phone.ilike(term),
                Supplier.gstin.ilike(term),
            )
        )
    suppliers = db.scalars(stmt).all()

    agg_rows = db.execute(
        select(
            Purchase.supplier_id,
            func.count(Purchase.id),
            func.coalesce(func.sum(Purchase.grand_total), 0.0),
        ).group_by(Purchase.supplier_id)
    ).all()
    agg_map = {sid: (int(cnt), float(tot)) for sid, cnt, tot in agg_rows}

    return [
        SupplierOut(
            id=s.id,
            company_name=s.company_name,
            contact_person=s.contact_person,
            phone=s.phone,
            email=s.email,
            address=s.address,
            gstin=s.gstin,
            dl_number=s.dl_number,
            opening_balance=round(s.opening_balance, 2),
            outstanding_balance=round(s.outstanding_balance, 2),
            is_active=s.is_active,
            purchase_count=agg_map.get(s.id, (0, 0.0))[0],
            total_purchased=round(agg_map.get(s.id, (0, 0.0))[1], 2),
            created_at=s.created_at,
        )
        for s in suppliers
    ]


@router.post("", response_model=SupplierOut, status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
    request: Request,
    current_user: User = Depends(require_permissions("suppliers.manage")),
    db: Session = Depends(get_db),
):
    sup = Supplier(
        company_name=payload.company_name.strip(),
        contact_person=payload.contact_person.strip(),
        phone=payload.phone.strip(),
        email=payload.email.strip() if payload.email else None,
        address=payload.address.strip(),
        gstin=payload.gstin.strip().upper(),
        dl_number=payload.dl_number.strip() if payload.dl_number else None,
        opening_balance=payload.opening_balance,
        outstanding_balance=payload.opening_balance,
    )
    db.add(sup)
    db.flush()
    log_audit(
        db,
        user=current_user,
        action="supplier.created",
        entity_type="supplier",
        entity_id=sup.id,
        details={"company_name": sup.company_name, "gstin": sup.gstin},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(sup)
    return SupplierOut(
        id=sup.id,
        company_name=sup.company_name,
        contact_person=sup.contact_person,
        phone=sup.phone,
        email=sup.email,
        address=sup.address,
        gstin=sup.gstin,
        dl_number=sup.dl_number,
        opening_balance=round(sup.opening_balance, 2),
        outstanding_balance=round(sup.outstanding_balance, 2),
        is_active=sup.is_active,
        purchase_count=0,
        total_purchased=0.0,
        created_at=sup.created_at,
    )


@router.put("/{supplier_id}", response_model=SupplierOut)
def update_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    request: Request,
    current_user: User = Depends(require_permissions("suppliers.manage")),
    db: Session = Depends(get_db),
):
    sup = db.get(Supplier, supplier_id)
    if sup is None:
        raise HTTPException(status_code=404, detail="Supplier not found")

    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        if k == "gstin" and isinstance(v, str):
            v = v.strip().upper()
        elif isinstance(v, str):
            v = v.strip()
        setattr(sup, k, v)

    log_audit(
        db,
        user=current_user,
        action="supplier.updated",
        entity_type="supplier",
        entity_id=sup.id,
        details={"updated_fields": list(updates.keys())},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(sup)
    cnt, tot = db.execute(
        select(
            func.count(Purchase.id),
            func.coalesce(func.sum(Purchase.grand_total), 0.0),
        ).where(Purchase.supplier_id == sup.id)
    ).one()
    return SupplierOut(
        id=sup.id,
        company_name=sup.company_name,
        contact_person=sup.contact_person,
        phone=sup.phone,
        email=sup.email,
        address=sup.address,
        gstin=sup.gstin,
        dl_number=sup.dl_number,
        opening_balance=round(sup.opening_balance, 2),
        outstanding_balance=round(sup.outstanding_balance, 2),
        is_active=sup.is_active,
        purchase_count=int(cnt),
        total_purchased=round(float(tot), 2),
        created_at=sup.created_at,
    )


@router.post("/{supplier_id}/payments")
def record_supplier_payment(
    supplier_id: int,
    payload: SupplierPaymentCreate,
    request: Request,
    current_user: User = Depends(require_permissions("suppliers.manage")),
    db: Session = Depends(get_db),
):
    sup = db.get(Supplier, supplier_id)
    if sup is None:
        raise HTTPException(status_code=404, detail="Supplier not found")

    if payload.purchase_id is not None:
        purchase = db.get(Purchase, payload.purchase_id)
        if purchase is None or purchase.supplier_id != sup.id:
            raise HTTPException(status_code=404, detail="Purchase not found for this supplier")
        purchase.paid_amount = round(purchase.paid_amount + payload.amount, 2)
        if purchase.paid_amount >= purchase.grand_total:
            purchase.payment_status = "paid"
        else:
            purchase.payment_status = "partial"

    sup.outstanding_balance = round(max(0.0, sup.outstanding_balance - payload.amount), 2)

    payment = Payment(
        direction="outgoing_supplier",
        supplier_id=sup.id,
        purchase_id=payload.purchase_id,
        amount=payload.amount,
        payment_method=payload.payment_method,
        reference_number=payload.reference_number,
        payment_date=payload.payment_date or date.today(),
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(payment)
    db.flush()

    log_audit(
        db,
        user=current_user,
        action="supplier.payment_recorded",
        entity_type="payment",
        entity_id=payment.id,
        details={"supplier_id": sup.id, "amount": payload.amount, "new_balance": sup.outstanding_balance},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {
        "payment_id": payment.id,
        "supplier_id": sup.id,
        "outstanding_balance": sup.outstanding_balance,
    }


@router.get("/{supplier_id}/ledger")
def get_supplier_ledger(
    supplier_id: int,
    _current_user: User = Depends(require_permissions("suppliers.view")),
    db: Session = Depends(get_db),
):
    sup = db.get(Supplier, supplier_id)
    if sup is None:
        raise HTTPException(status_code=404, detail="Supplier not found")

    purchases = db.scalars(
        select(Purchase)
        .where(Purchase.supplier_id == sup.id)
        .order_by(Purchase.invoice_date.desc())
    ).all()
    payments = db.scalars(
        select(Payment)
        .where(Payment.supplier_id == sup.id, Payment.direction == "outgoing_supplier")
        .order_by(Payment.payment_date.desc())
    ).all()

    return {
        "supplier": {
            "id": sup.id,
            "company_name": sup.company_name,
            "gstin": sup.gstin,
            "outstanding_balance": round(sup.outstanding_balance, 2),
        },
        "purchases": [
            {
                "id": p.id,
                "purchase_number": p.purchase_number,
                "invoice_number": p.invoice_number,
                "invoice_date": p.invoice_date.isoformat(),
                "grand_total": round(p.grand_total, 2),
                "paid_amount": round(p.paid_amount, 2),
                "payment_status": p.payment_status,
            }
            for p in purchases
        ],
        "payments": [
            {
                "id": pay.id,
                "amount": round(pay.amount, 2),
                "payment_method": pay.payment_method,
                "reference_number": pay.reference_number,
                "payment_date": pay.payment_date.isoformat(),
                "notes": pay.notes,
            }
            for pay in payments
        ],
    }

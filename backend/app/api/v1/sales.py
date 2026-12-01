from datetime import date, datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import Medicine, MedicineBatch, StockMovement
from app.models.pharmacy import Pharmacy
from app.models.sales import Customer, Payment, Sale, SaleItem, SaleReturn, SaleReturnItem
from app.utils.audit import log_audit

router = APIRouter(prefix="/sales", tags=["Billing & POS"])


class SaleItemCreate(BaseModel):
    batch_id: int
    quantity: int = Field(..., gt=0)
    discount_amount: float = Field(default=0.0, ge=0.0)
    gst_percent: Optional[float] = Field(default=None, ge=0.0, le=28.0)


class SaleCreate(BaseModel):
    customer_name: str = Field(default="Walk-in Customer", max_length=120)
    customer_phone: Optional[str] = Field(default=None, max_length=25)
    discount_percent: float = Field(default=0.0, ge=0.0, le=100.0)
    payment_method: str = Field(default="cash", pattern=r"^(cash|upi|card|mixed)$")
    payment_reference: Optional[str] = Field(default=None, max_length=100)
    amount_paid: Optional[float] = Field(default=None, ge=0.0)
    notes: Optional[str] = Field(default=None, max_length=500)
    items: List[SaleItemCreate]


class SaleReturnItemInput(BaseModel):
    sale_item_id: int
    quantity: int = Field(..., gt=0)


class SaleReturnCreate(BaseModel):
    refund_method: str = Field(default="cash", pattern=r"^(cash|upi|card)$")
    reason: Optional[str] = Field(default=None, max_length=500)
    items: List[SaleReturnItemInput]


@router.get("/pos-search")
def search_sellable_batches(
    q: str = Query(default="", max_length=100),
    _current_user: User = Depends(require_permissions("pos.sell")),
    db: Session = Depends(get_db),
):
    """Search ONLY non-expired batches with available stock > 0, ordered FEFO (earliest expiry first)."""
    today = date.today()
    stmt = (
        select(MedicineBatch, Medicine)
        .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
        .where(
            Medicine.is_active.is_(True),
            MedicineBatch.quantity_available > 0,
            MedicineBatch.expiry_date >= today,
            MedicineBatch.status.notin_(["expired", "returned"]),
        )
        .order_by(Medicine.name.asc(), MedicineBatch.expiry_date.asc())
        .limit(40)
    )
    if q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Medicine.name.ilike(term),
                Medicine.brand_name.ilike(term),
                Medicine.generic_name.ilike(term),
                Medicine.barcode.ilike(term),
                MedicineBatch.batch_number.ilike(term),
            )
        )

    rows = db.execute(stmt).all()
    return {
        "items": [
            {
                "batch_id": b.id,
                "medicine_id": m.id,
                "medicine_name": m.name,
                "brand_name": m.brand_name,
                "generic_name": m.generic_name,
                "strength": m.strength,
                "dosage_form": m.dosage_form,
                "hsn_code": m.hsn_code,
                "barcode": m.barcode,
                "batch_number": b.batch_number,
                "expiry_date": b.expiry_date.isoformat(),
                "quantity_available": b.quantity_available,
                "selling_price": round(b.selling_price, 2),
                "mrp": round(b.mrp, 2),
                "gst_percent": b.gst_percent,
                "requires_prescription": m.requires_prescription,
            }
            for b, m in rows
        ]
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_sale(
    payload: SaleCreate,
    request: Request,
    current_user: User = Depends(require_permissions("pos.sell")),
    db: Session = Depends(get_db),
):
    if not payload.items:
        raise HTTPException(status_code=400, detail="Cart cannot be empty")

    today = date.today()
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    prefix = pharmacy.invoice_prefix if pharmacy else "AM-INV"

    # Merge duplicate batch_id entries safely before validation
    qty_by_batch: dict[int, int] = {}
    for it in payload.items:
        qty_by_batch[it.batch_id] = qty_by_batch.get(it.batch_id, 0) + it.quantity

    batches: dict[int, tuple[MedicineBatch, Medicine]] = {}
    for batch_id, total_req_qty in qty_by_batch.items():
        row = db.execute(
            select(MedicineBatch, Medicine)
            .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
            .where(MedicineBatch.id == batch_id)
        ).first()
        if row is None:
            raise HTTPException(status_code=404, detail=f"Batch id {batch_id} not found")
        batch, med = row
        if batch.expiry_date < today or batch.status in ("expired", "returned"):
            raise HTTPException(
                status_code=400,
                detail=f"Cannot sell expired/returned medicine: {med.name} (Batch {batch.batch_number}, Exp {batch.expiry_date.isoformat()})",
            )
        if total_req_qty > batch.quantity_available:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock for {med.name} (Batch {batch.batch_number}). Available: {batch.quantity_available}, Requested: {total_req_qty}",
            )
        batches[batch_id] = (batch, med)

    # Customer upsert if phone provided
    customer_id: Optional[int] = None
    cust_name = payload.customer_name.strip() or "Walk-in Customer"
    cust_phone = payload.customer_phone.strip() if payload.customer_phone and payload.customer_phone.strip() else None
    if cust_phone:
        cust = db.scalar(select(Customer).where(Customer.phone == cust_phone))
        if cust is None:
            cust = Customer(name=cust_name, phone=cust_phone)
            db.add(cust)
            db.flush()
        customer_id = cust.id

    subtotal = 0.0
    total_line_discount = 0.0
    total_gst = 0.0
    prepared_items = []

    for it in payload.items:
        batch, med = batches[it.batch_id]
        unit_price = round(batch.selling_price, 2)
        gross = unit_price * it.quantity
        line_disc = min(it.discount_amount, gross)
        after_line_disc = gross - line_disc
        # Apply invoice-level discount proportionally before GST
        after_inv_disc = after_line_disc * (1.0 - payload.discount_percent / 100.0)
        gst_pct = it.gst_percent if it.gst_percent is not None else batch.gst_percent
        gst_amt = round(after_inv_disc * (gst_pct / 100.0), 2)
        line_total = round(after_inv_disc + gst_amt, 2)

        subtotal += gross
        total_line_discount += line_disc + (after_line_disc - after_inv_disc)
        total_gst += gst_amt
        prepared_items.append((it, batch, med, unit_price, gst_pct, gst_amt, line_total))

    grand_total = round(subtotal - total_line_discount + total_gst, 2)
    paid = round(payload.amount_paid if payload.amount_paid is not None else grand_total, 2)
    if paid < grand_total:
        raise HTTPException(
            status_code=400,
            detail=f"Paid amount (₹{paid:.2f}) cannot be less than grand total (₹{grand_total:.2f})",
        )
    change_given = round(max(0.0, paid - grand_total), 2)

    cnt = int(db.scalar(select(func.count(Sale.id))) or 0) + 1
    inv_number = f"{prefix}-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{cnt:04d}"

    sale = Sale(
        invoice_number=inv_number,
        customer_id=customer_id,
        customer_name=cust_name,
        customer_phone=cust_phone,
        subtotal=round(subtotal, 2),
        discount_percent=payload.discount_percent,
        discount_amount=round(total_line_discount, 2),
        gst_amount=round(total_gst, 2),
        grand_total=grand_total,
        payment_method=payload.payment_method,
        payment_reference=payload.payment_reference,
        amount_paid=paid,
        change_given=change_given,
        status="completed",
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(sale)
    db.flush()

    # Deduct stock once per line inside atomic transaction
    for it, batch, med, unit_price, gst_pct, gst_amt, line_total in prepared_items:
        batch.quantity_available -= it.quantity
        if batch.quantity_available == 0:
            batch.status = "depleted"

        db.add(
            SaleItem(
                sale_id=sale.id,
                medicine_id=med.id,
                batch_id=batch.id,
                quantity=it.quantity,
                returned_quantity=0,
                unit_price=unit_price,
                purchase_price_snapshot=batch.purchase_price,
                discount_amount=it.discount_amount,
                gst_percent=gst_pct,
                gst_amount=gst_amt,
                line_total=line_total,
            )
        )
        db.add(
            StockMovement(
                medicine_id=med.id,
                batch_id=batch.id,
                movement_type="sale",
                quantity_change=-it.quantity,
                balance_after=batch.quantity_available,
                reference_type="sale",
                reference_id=sale.id,
                reason=f"POS Bill {inv_number}",
                created_by=current_user.id,
            )
        )

    db.add(
        Payment(
            direction="incoming_customer",
            sale_id=sale.id,
            amount=grand_total,
            payment_method=payload.payment_method,
            reference_number=payload.payment_reference,
            payment_date=today,
            notes=f"POS Sale {inv_number}",
            created_by=current_user.id,
        )
    )

    log_audit(
        db,
        user=current_user,
        action="sale.completed",
        entity_type="sale",
        entity_id=sale.id,
        details={
            "invoice_number": inv_number,
            "grand_total": grand_total,
            "payment_method": payload.payment_method,
        },
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return _serialize_sale(db, sale.id)


def _serialize_sale(db: Session, sale_id: int) -> dict:
    sale = db.scalar(
        select(Sale).options(joinedload(Sale.items), joinedload(Sale.returns)).where(Sale.id == sale_id)
    )
    if sale is None:
        raise HTTPException(status_code=404, detail="Sale invoice not found")

    med_ids = [it.medicine_id for it in sale.items]
    batch_ids = [it.batch_id for it in sale.items]
    med_map = {
        m.id: m for m in db.scalars(select(Medicine).where(Medicine.id.in_(med_ids))).all()
    } if med_ids else {}
    batch_map = {
        b.id: b for b in db.scalars(select(MedicineBatch).where(MedicineBatch.id.in_(batch_ids))).all()
    } if batch_ids else {}
    pharmacy = db.scalar(select(Pharmacy).limit(1))

    return {
        "id": sale.id,
        "invoice_number": sale.invoice_number,
        "customer_name": sale.customer_name,
        "customer_phone": sale.customer_phone,
        "subtotal": round(sale.subtotal, 2),
        "discount_percent": sale.discount_percent,
        "discount_amount": round(sale.discount_amount, 2),
        "gst_amount": round(sale.gst_amount, 2),
        "grand_total": round(sale.grand_total, 2),
        "payment_method": sale.payment_method,
        "payment_reference": sale.payment_reference,
        "amount_paid": round(sale.amount_paid, 2),
        "change_given": round(sale.change_given, 2),
        "status": sale.status,
        "notes": sale.notes,
        "created_at": sale.created_at.isoformat(),
        "pharmacy": {
            "shop_name": pharmacy.shop_name if pharmacy else "ANNAI MEDICAL",
            "address": pharmacy.address if pharmacy else "",
            "city": pharmacy.city if pharmacy else "",
            "phone": pharmacy.phone if pharmacy else "",
            "gstin": pharmacy.gstin if pharmacy else "",
            "dl_number_1": pharmacy.dl_number_1 if pharmacy else "",
            "invoice_footer": pharmacy.invoice_footer if pharmacy else "",
        },
        "items": [
            {
                "id": it.id,
                "medicine_id": it.medicine_id,
                "medicine_name": med_map[it.medicine_id].name if it.medicine_id in med_map else "",
                "strength": med_map[it.medicine_id].strength if it.medicine_id in med_map else "",
                "hsn_code": med_map[it.medicine_id].hsn_code if it.medicine_id in med_map else "",
                "batch_id": it.batch_id,
                "batch_number": batch_map[it.batch_id].batch_number if it.batch_id in batch_map else "",
                "expiry_date": batch_map[it.batch_id].expiry_date.isoformat() if it.batch_id in batch_map else "",
                "quantity": it.quantity,
                "returned_quantity": it.returned_quantity,
                "unit_price": round(it.unit_price, 2),
                "discount_amount": round(it.discount_amount, 2),
                "gst_percent": it.gst_percent,
                "gst_amount": round(it.gst_amount, 2),
                "line_total": round(it.line_total, 2),
            }
            for it in sale.items
        ],
        "returns": [
            {
                "id": r.id,
                "return_number": r.return_number,
                "refund_amount": round(r.refund_amount, 2),
                "refund_method": r.refund_method,
                "reason": r.reason,
                "created_at": r.created_at.isoformat(),
            }
            for r in sale.returns
        ],
    }


@router.get("")
def list_sales(
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    _current_user: User = Depends(require_permissions("pos.sell")),
    db: Session = Depends(get_db),
):
    stmt = select(Sale).order_by(Sale.created_at.desc()).limit(limit)
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Sale.invoice_number.ilike(term),
                Sale.customer_name.ilike(term),
                Sale.customer_phone.ilike(term),
            )
        )
    sales = db.scalars(stmt).all()
    return {
        "items": [
            {
                "id": s.id,
                "invoice_number": s.invoice_number,
                "customer_name": s.customer_name,
                "customer_phone": s.customer_phone,
                "grand_total": round(s.grand_total, 2),
                "gst_amount": round(s.gst_amount, 2),
                "payment_method": s.payment_method,
                "status": s.status,
                "created_at": s.created_at.isoformat(),
            }
            for s in sales
        ]
    }


@router.get("/{sale_id}")
def get_sale(
    sale_id: int,
    _current_user: User = Depends(require_permissions("pos.sell")),
    db: Session = Depends(get_db),
):
    return _serialize_sale(db, sale_id)


@router.post("/{sale_id}/return")
def process_sale_return(
    sale_id: int,
    payload: SaleReturnCreate,
    request: Request,
    current_user: User = Depends(require_permissions("pos.return")),
    db: Session = Depends(get_db),
):
    sale = db.scalar(
        select(Sale).options(joinedload(Sale.items)).where(Sale.id == sale_id)
    )
    if sale is None:
        raise HTTPException(status_code=404, detail="Sale invoice not found")
    if not payload.items:
        raise HTTPException(status_code=400, detail="Select at least one item to return")

    item_map = {it.id: it for it in sale.items}
    total_refund = 0.0
    prepared = []

    for ret in payload.items:
        sale_item = item_map.get(ret.sale_item_id)
        if sale_item is None:
            raise HTTPException(status_code=404, detail=f"Sale item {ret.sale_item_id} not found")
        returnable = sale_item.quantity - sale_item.returned_quantity
        if ret.quantity > returnable:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot return {ret.quantity} units; only {returnable} remaining returnable.",
            )
        per_unit_total = sale_item.line_total / sale_item.quantity if sale_item.quantity else 0.0
        refund_amt = round(per_unit_total * ret.quantity, 2)
        total_refund += refund_amt
        prepared.append((sale_item, ret.quantity, refund_amt))

    ret_cnt = int(db.scalar(select(func.count(SaleReturn.id))) or 0) + 1
    ret_number = f"SR-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{ret_cnt:04d}"

    sale_return = SaleReturn(
        return_number=ret_number,
        sale_id=sale.id,
        refund_amount=round(total_refund, 2),
        refund_method=payload.refund_method,
        reason=payload.reason,
        created_by=current_user.id,
    )
    db.add(sale_return)
    db.flush()

    today = date.today()
    for sale_item, qty, refund_amt in prepared:
        sale_item.returned_quantity += qty
        batch = db.get(MedicineBatch, sale_item.batch_id)
        if batch:
            batch.quantity_available += qty
            if batch.status == "depleted" and batch.expiry_date >= today:
                batch.status = "active"
            db.add(
                StockMovement(
                    medicine_id=sale_item.medicine_id,
                    batch_id=batch.id,
                    movement_type="sale_return",
                    quantity_change=qty,
                    balance_after=batch.quantity_available,
                    reference_type="sale_return",
                    reference_id=sale_return.id,
                    reason=f"Sales Return {ret_number} (Inv {sale.invoice_number})",
                    created_by=current_user.id,
                )
            )
        db.add(
            SaleReturnItem(
                sale_return_id=sale_return.id,
                sale_item_id=sale_item.id,
                batch_id=sale_item.batch_id,
                quantity=qty,
                refund_amount=refund_amt,
            )
        )

    all_returned = all(it.returned_quantity >= it.quantity for it in sale.items)
    sale.status = "returned" if all_returned else "partially_returned"

    log_audit(
        db,
        user=current_user,
        action="sale.returned",
        entity_type="sale_return",
        entity_id=sale_return.id,
        details={"sale_id": sale.id, "return_number": ret_number, "refund_amount": round(total_refund, 2)},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return _serialize_sale(db, sale.id)

from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import Medicine, MedicineBatch, StockMovement
from app.models.pharmacy import Pharmacy
from app.models.supplier import Supplier
from app.schemas.inventory import (
    MedicineBatchCreate,
    MedicineBatchOut,
    MedicineCreate,
    MedicineOut,
    MedicineUpdate,
    StockAdjustmentRequest,
)
from app.utils.audit import log_audit

router = APIRouter(prefix="/inventory", tags=["Medicine Inventory"])


def compute_expiry_state(expiry_date: date, warning_days: int, qty: int) -> tuple[str, int]:
    today = date.today()
    days_left = (expiry_date - today).days
    if qty <= 0:
        return ("depleted", days_left)
    if days_left < 0:
        return ("expired", days_left)
    if days_left <= warning_days:
        return ("near_expiry", days_left)
    return ("healthy", days_left)


def batch_to_out(
    b: MedicineBatch,
    warning_days: int,
    supplier_map: dict[int, str],
    med_name: Optional[str] = None,
) -> MedicineBatchOut:
    expiry_state, days_left = compute_expiry_state(
        b.expiry_date, warning_days, b.quantity_available
    )
    return MedicineBatchOut(
        id=b.id,
        medicine_id=b.medicine_id,
        medicine_name=med_name,
        supplier_id=b.supplier_id,
        supplier_name=supplier_map.get(b.supplier_id) if b.supplier_id else None,
        batch_number=b.batch_number,
        mfg_date=b.mfg_date,
        expiry_date=b.expiry_date,
        purchase_price=round(b.purchase_price, 2),
        mrp=round(b.mrp, 2),
        selling_price=round(b.selling_price, 2),
        gst_percent=b.gst_percent,
        quantity_received=b.quantity_received,
        quantity_available=b.quantity_available,
        rack_location=b.rack_location,
        status=b.status,
        expiry_state=expiry_state,
        days_to_expiry=days_left,
        created_at=b.created_at,
    )


def medicine_to_out(
    m: Medicine,
    warning_days: int,
    supplier_map: dict[int, str],
    include_batches: bool = True,
) -> MedicineOut:
    today = date.today()
    sellable_qty = 0
    expired_qty = 0
    batch_outs = []
    for b in sorted(m.batches, key=lambda x: x.expiry_date):
        if b.expiry_date >= today and b.status not in ("returned", "expired"):
            sellable_qty += b.quantity_available
        elif b.expiry_date < today:
            expired_qty += b.quantity_available
        if include_batches:
            batch_outs.append(batch_to_out(b, warning_days, supplier_map, m.name))

    return MedicineOut(
        id=m.id,
        name=m.name,
        brand_name=m.brand_name,
        generic_name=m.generic_name,
        category=m.category,
        manufacturer=m.manufacturer,
        strength=m.strength,
        dosage_form=m.dosage_form,
        hsn_code=m.hsn_code,
        barcode=m.barcode,
        default_gst_percent=m.default_gst_percent,
        min_stock_level=m.min_stock_level,
        requires_prescription=m.requires_prescription,
        description=m.description,
        is_active=m.is_active,
        total_available=sellable_qty,
        expired_quantity=expired_qty,
        is_low_stock=sellable_qty <= m.min_stock_level,
        batch_count=len(m.batches),
        batches=batch_outs,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _get_warning_days(db: Session) -> int:
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    return pharmacy.expiry_warning_days if pharmacy else 90


def _get_supplier_map(db: Session) -> dict[int, str]:
    rows = db.execute(select(Supplier.id, Supplier.company_name)).all()
    return {sid: name for sid, name in rows}


@router.get("/medicines", response_model=list[MedicineOut])
def list_medicines(
    search: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    dosage_form: Optional[str] = Query(default=None),
    low_stock_only: bool = Query(default=False),
    include_inactive: bool = Query(default=False),
    _current_user: User = Depends(require_permissions("inventory.view")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Medicine)
        .options(joinedload(Medicine.batches))
        .order_by(Medicine.name.asc())
    )
    if not include_inactive:
        stmt = stmt.where(Medicine.is_active.is_(True))
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Medicine.name.ilike(term),
                Medicine.brand_name.ilike(term),
                Medicine.generic_name.ilike(term),
                Medicine.manufacturer.ilike(term),
                Medicine.barcode.ilike(term),
            )
        )
    if category and category.strip():
        stmt = stmt.where(Medicine.category == category.strip())
    if dosage_form and dosage_form.strip():
        stmt = stmt.where(Medicine.dosage_form == dosage_form.strip())

    meds = db.scalars(stmt).unique().all()
    warning_days = _get_warning_days(db)
    sup_map = _get_supplier_map(db)

    items = [medicine_to_out(m, warning_days, sup_map, include_batches=True) for m in meds]
    if low_stock_only:
        items = [i for i in items if i.is_low_stock]
    return items


@router.get("/barcode/{barcode}", response_model=MedicineOut)
def lookup_by_barcode(
    barcode: str,
    _current_user: User = Depends(require_permissions("inventory.view")),
    db: Session = Depends(get_db),
):
    med = db.scalar(
        select(Medicine)
        .options(joinedload(Medicine.batches))
        .where(Medicine.barcode == barcode.strip(), Medicine.is_active.is_(True))
    )
    if med is None:
        raise HTTPException(status_code=404, detail="No medicine found with this barcode")
    return medicine_to_out(med, _get_warning_days(db), _get_supplier_map(db))


@router.get("/medicines/{medicine_id}", response_model=MedicineOut)
def get_medicine(
    medicine_id: int,
    _current_user: User = Depends(require_permissions("inventory.view")),
    db: Session = Depends(get_db),
):
    med = db.scalar(
        select(Medicine)
        .options(joinedload(Medicine.batches))
        .where(Medicine.id == medicine_id)
    )
    if med is None:
        raise HTTPException(status_code=404, detail="Medicine not found")
    return medicine_to_out(med, _get_warning_days(db), _get_supplier_map(db))


@router.post("/medicines", response_model=MedicineOut, status_code=status.HTTP_201_CREATED)
def create_medicine(
    payload: MedicineCreate,
    request: Request,
    current_user: User = Depends(require_permissions("inventory.manage")),
    db: Session = Depends(get_db),
):
    clean_barcode = payload.barcode.strip() if payload.barcode and payload.barcode.strip() else None
    if clean_barcode:
        dup = db.scalar(select(Medicine).where(Medicine.barcode == clean_barcode))
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Barcode '{clean_barcode}' is already assigned to {dup.name}",
            )

    med = Medicine(
        name=payload.name.strip(),
        brand_name=payload.brand_name.strip(),
        generic_name=payload.generic_name.strip(),
        category=payload.category.strip() or "General",
        manufacturer=payload.manufacturer.strip(),
        strength=payload.strength.strip(),
        dosage_form=payload.dosage_form.strip() or "Tablet",
        hsn_code=payload.hsn_code.strip() if payload.hsn_code else None,
        barcode=clean_barcode,
        default_gst_percent=payload.default_gst_percent,
        min_stock_level=payload.min_stock_level,
        requires_prescription=payload.requires_prescription,
        description=payload.description,
    )
    db.add(med)
    db.flush()

    if payload.initial_batch:
        _create_batch_internal(
            db,
            med=med,
            batch_data=payload.initial_batch,
            user=current_user,
        )

    log_audit(
        db,
        user=current_user,
        action="medicine.created",
        entity_type="medicine",
        entity_id=med.id,
        details={"name": med.name, "strength": med.strength, "dosage_form": med.dosage_form},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    med = db.scalar(
        select(Medicine).options(joinedload(Medicine.batches)).where(Medicine.id == med.id)
    )
    return medicine_to_out(med, _get_warning_days(db), _get_supplier_map(db))


@router.put("/medicines/{medicine_id}", response_model=MedicineOut)
def update_medicine(
    medicine_id: int,
    payload: MedicineUpdate,
    request: Request,
    current_user: User = Depends(require_permissions("inventory.manage")),
    db: Session = Depends(get_db),
):
    med = db.scalar(
        select(Medicine).options(joinedload(Medicine.batches)).where(Medicine.id == medicine_id)
    )
    if med is None:
        raise HTTPException(status_code=404, detail="Medicine not found")

    updates = payload.model_dump(exclude_unset=True)
    if "barcode" in updates:
        clean_bc = updates["barcode"].strip() if updates["barcode"] and updates["barcode"].strip() else None
        if clean_bc:
            dup = db.scalar(
                select(Medicine).where(Medicine.barcode == clean_bc, Medicine.id != med.id)
            )
            if dup:
                raise HTTPException(status_code=409, detail="Barcode already assigned to another medicine")
        updates["barcode"] = clean_bc

    for field, value in updates.items():
        setattr(med, field, value.strip() if isinstance(value, str) else value)

    log_audit(
        db,
        user=current_user,
        action="medicine.updated",
        entity_type="medicine",
        entity_id=med.id,
        details={"updated_fields": list(updates.keys())},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    med = db.scalar(
        select(Medicine).options(joinedload(Medicine.batches)).where(Medicine.id == med.id)
    )
    return medicine_to_out(med, _get_warning_days(db), _get_supplier_map(db))


@router.delete("/medicines/{medicine_id}")
def delete_medicine(
    medicine_id: int,
    request: Request,
    current_user: User = Depends(require_permissions("inventory.manage")),
    db: Session = Depends(get_db),
):
    med = db.scalar(
        select(Medicine).options(joinedload(Medicine.batches)).where(Medicine.id == medicine_id)
    )
    if med is None:
        raise HTTPException(status_code=404, detail="Medicine not found")

    if len(med.batches) > 0:
        med.is_active = False
        action = "medicine.deactivated"
        msg = "Medicine deactivated because batch history exists"
    else:
        db.delete(med)
        action = "medicine.deleted"
        msg = "Medicine deleted permanently"

    log_audit(
        db,
        user=current_user,
        action=action,
        entity_type="medicine",
        entity_id=medicine_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"message": msg}


def _create_batch_internal(
    db: Session,
    *,
    med: Medicine,
    batch_data: MedicineBatchCreate,
    user: User,
) -> MedicineBatch:
    if batch_data.supplier_id is not None:
        sup = db.get(Supplier, batch_data.supplier_id)
        if sup is None:
            raise HTTPException(status_code=404, detail="Supplier not found")

    clean_batch_no = batch_data.batch_number.strip()
    existing = db.scalar(
        select(MedicineBatch).where(
            MedicineBatch.medicine_id == med.id,
            MedicineBatch.batch_number == clean_batch_no,
            MedicineBatch.expiry_date == batch_data.expiry_date,
        )
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Batch {clean_batch_no} with expiry {batch_data.expiry_date.isoformat()} "
                "already exists for this medicine. Use stock adjustment or purchase entry instead."
            ),
        )

    today = date.today()
    initial_status = "expired" if batch_data.expiry_date < today else "active"
    batch = MedicineBatch(
        medicine_id=med.id,
        supplier_id=batch_data.supplier_id,
        batch_number=clean_batch_no,
        mfg_date=batch_data.mfg_date,
        expiry_date=batch_data.expiry_date,
        purchase_price=batch_data.purchase_price,
        mrp=batch_data.mrp or batch_data.selling_price,
        selling_price=batch_data.selling_price,
        gst_percent=batch_data.gst_percent,
        quantity_received=batch_data.quantity_received,
        quantity_available=batch_data.quantity_received,
        rack_location=batch_data.rack_location.strip() if batch_data.rack_location else None,
        status=initial_status,
    )
    db.add(batch)
    db.flush()

    if batch.quantity_available > 0:
        db.add(
            StockMovement(
                medicine_id=med.id,
                batch_id=batch.id,
                movement_type="adjustment_in",
                quantity_change=batch.quantity_available,
                balance_after=batch.quantity_available,
                reference_type="batch_create",
                reference_id=batch.id,
                reason="Initial batch stock entry",
                created_by=user.id,
            )
        )
    return batch


@router.post("/medicines/{medicine_id}/batches", response_model=MedicineBatchOut, status_code=201)
def add_batch_to_medicine(
    medicine_id: int,
    payload: MedicineBatchCreate,
    request: Request,
    current_user: User = Depends(require_permissions("inventory.manage")),
    db: Session = Depends(get_db),
):
    med = db.get(Medicine, medicine_id)
    if med is None:
        raise HTTPException(status_code=404, detail="Medicine not found")

    batch = _create_batch_internal(db, med=med, batch_data=payload, user=current_user)
    log_audit(
        db,
        user=current_user,
        action="batch.created",
        entity_type="medicine_batch",
        entity_id=batch.id,
        details={
            "medicine_id": med.id,
            "batch_number": batch.batch_number,
            "expiry_date": batch.expiry_date.isoformat(),
            "qty": batch.quantity_available,
        },
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(batch)
    return batch_to_out(batch, _get_warning_days(db), _get_supplier_map(db), med.name)


@router.post("/batches/{batch_id}/adjust", response_model=MedicineBatchOut)
def adjust_batch_stock(
    batch_id: int,
    payload: StockAdjustmentRequest,
    request: Request,
    current_user: User = Depends(require_permissions("inventory.manage")),
    db: Session = Depends(get_db),
):
    batch = db.get(MedicineBatch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Medicine batch not found")

    delta = payload.quantity if payload.direction == "in" else -payload.quantity
    new_qty = batch.quantity_available + delta
    if new_qty < 0:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient batch stock. Available: {batch.quantity_available}, requested deduction: {payload.quantity}",
        )

    batch.quantity_available = new_qty
    if new_qty == 0 and batch.status == "active":
        batch.status = "depleted"
    elif new_qty > 0 and batch.status == "depleted" and batch.expiry_date >= date.today():
        batch.status = "active"

    db.add(
        StockMovement(
            medicine_id=batch.medicine_id,
            batch_id=batch.id,
            movement_type="adjustment_in" if payload.direction == "in" else "adjustment_out",
            quantity_change=delta,
            balance_after=new_qty,
            reference_type="manual_adjustment",
            reference_id=batch.id,
            reason=payload.reason.strip(),
            created_by=current_user.id,
        )
    )
    log_audit(
        db,
        user=current_user,
        action="batch.stock_adjusted",
        entity_type="medicine_batch",
        entity_id=batch.id,
        details={"delta": delta, "balance_after": new_qty, "reason": payload.reason},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(batch)
    med = db.get(Medicine, batch.medicine_id)
    return batch_to_out(
        batch, _get_warning_days(db), _get_supplier_map(db), med.name if med else None
    )


@router.get("/movements")
def list_stock_movements(
    medicine_id: Optional[int] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    _current_user: User = Depends(require_permissions("inventory.view")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(StockMovement, Medicine.name, MedicineBatch.batch_number)
        .join(Medicine, Medicine.id == StockMovement.medicine_id)
        .join(MedicineBatch, MedicineBatch.id == StockMovement.batch_id)
        .order_by(StockMovement.created_at.desc())
        .limit(limit)
    )
    if medicine_id is not None:
        stmt = stmt.where(StockMovement.medicine_id == medicine_id)

    rows = db.execute(stmt).all()
    return {
        "items": [
            {
                "id": sm.id,
                "medicine_id": sm.medicine_id,
                "medicine_name": med_name,
                "batch_id": sm.batch_id,
                "batch_number": batch_no,
                "movement_type": sm.movement_type,
                "quantity_change": sm.quantity_change,
                "balance_after": sm.balance_after,
                "reason": sm.reason,
                "created_at": sm.created_at.isoformat(),
            }
            for sm, med_name, batch_no in rows
        ]
    }

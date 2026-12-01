from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import ExpiryRecord, Medicine, MedicineBatch, StockMovement
from app.models.pharmacy import Pharmacy
from app.models.supplier import Supplier
from app.utils.audit import log_audit

router = APIRouter(prefix="/expiry", tags=["Expiry Management"])


class ExpiryActionRequest(BaseModel):
    action_type: str = Field(..., pattern=r"^(supplier_return|disposed)$")
    quantity: int = Field(..., gt=0)
    supplier_id: Optional[int] = None
    credit_amount: float = Field(default=0.0, ge=0.0)
    notes: Optional[str] = Field(default=None, max_length=500)


class ExpiryWarningConfig(BaseModel):
    expiry_warning_days: int = Field(..., ge=7, le=365)
    expiry_alert_enabled: bool = True


@router.get("/overview")
def get_expiry_overview(
    warning_days: Optional[int] = Query(default=None, ge=1, le=365),
    filter_state: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    _current_user: User = Depends(require_permissions("expiry.view")),
    db: Session = Depends(get_db),
):
    today = date.today()
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    active_warning_days = warning_days or (pharmacy.expiry_warning_days if pharmacy else 90)
    cutoff = today + timedelta(days=active_warning_days)

    sup_map = {
        sid: name for sid, name in db.execute(select(Supplier.id, Supplier.company_name)).all()
    }

    rows = db.execute(
        select(MedicineBatch, Medicine)
        .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
        .where(MedicineBatch.quantity_available > 0)
        .order_by(MedicineBatch.expiry_date.asc())
    ).all()

    expired_items = []
    near_expiry_items = []
    healthy_items = []
    expired_value = 0.0
    near_expiry_value = 0.0

    term = search.strip().lower() if search and search.strip() else None

    for batch, med in rows:
        if term and not (
            term in med.name.lower()
            or term in med.generic_name.lower()
            or term in batch.batch_number.lower()
        ):
            continue

        days_left = (batch.expiry_date - today).days
        stock_val = round(batch.quantity_available * batch.purchase_price, 2)

        if days_left < 0:
            state = "expired"
            expired_value += stock_val
        elif batch.expiry_date <= cutoff:
            state = "near_expiry"
            near_expiry_value += stock_val
        else:
            state = "healthy"

        item = {
            "batch_id": batch.id,
            "medicine_id": med.id,
            "medicine_name": med.name,
            "brand_name": med.brand_name,
            "strength": med.strength,
            "dosage_form": med.dosage_form,
            "batch_number": batch.batch_number,
            "expiry_date": batch.expiry_date.isoformat(),
            "days_to_expiry": days_left,
            "quantity_available": batch.quantity_available,
            "purchase_price": round(batch.purchase_price, 2),
            "selling_price": round(batch.selling_price, 2),
            "stock_value": stock_val,
            "supplier_id": batch.supplier_id,
            "supplier_name": sup_map.get(batch.supplier_id) if batch.supplier_id else None,
            "rack_location": batch.rack_location,
            "expiry_state": state,
            "status": batch.status,
        }
        if state == "expired":
            expired_items.append(item)
        elif state == "near_expiry":
            near_expiry_items.append(item)
        else:
            healthy_items.append(item)

    if filter_state == "expired":
        items = expired_items
    elif filter_state == "near_expiry":
        items = near_expiry_items
    elif filter_state == "healthy":
        items = healthy_items
    else:
        items = expired_items + near_expiry_items

    return {
        "warning_days": active_warning_days,
        "expiry_alert_enabled": pharmacy.expiry_alert_enabled if pharmacy else True,
        "summary": {
            "expired_count": len(expired_items),
            "expired_units": sum(i["quantity_available"] for i in expired_items),
            "expired_value": round(expired_value, 2),
            "near_expiry_count": len(near_expiry_items),
            "near_expiry_units": sum(i["quantity_available"] for i in near_expiry_items),
            "near_expiry_value": round(near_expiry_value, 2),
            "healthy_count": len(healthy_items),
        },
        "items": items,
    }


@router.post("/batches/{batch_id}/action")
def process_expiry_action(
    batch_id: int,
    payload: ExpiryActionRequest,
    request: Request,
    current_user: User = Depends(require_permissions("expiry.manage")),
    db: Session = Depends(get_db),
):
    batch = db.get(MedicineBatch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Batch not found")

    if payload.quantity > batch.quantity_available:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot process {payload.quantity} units; only {batch.quantity_available} available.",
        )

    supplier_id = payload.supplier_id or batch.supplier_id
    if payload.action_type == "supplier_return" and supplier_id is not None:
        sup = db.get(Supplier, supplier_id)
        if sup is None:
            raise HTTPException(status_code=404, detail="Selected supplier not found")
        if payload.credit_amount > 0:
            sup.outstanding_balance = round(
                max(0.0, sup.outstanding_balance - payload.credit_amount), 2
            )

    batch.quantity_available -= payload.quantity
    if batch.quantity_available == 0:
        batch.status = "returned" if payload.action_type == "supplier_return" else "expired"

    movement_type = (
        "supplier_return" if payload.action_type == "supplier_return" else "expiry_writeoff"
    )
    db.add(
        StockMovement(
            medicine_id=batch.medicine_id,
            batch_id=batch.id,
            movement_type=movement_type,
            quantity_change=-payload.quantity,
            balance_after=batch.quantity_available,
            reference_type="expiry_action",
            reference_id=batch.id,
            reason=payload.notes or payload.action_type.replace("_", " "),
            created_by=current_user.id,
        )
    )

    rec = ExpiryRecord(
        batch_id=batch.id,
        medicine_id=batch.medicine_id,
        action_type=payload.action_type,
        quantity=payload.quantity,
        supplier_id=supplier_id,
        credit_amount=payload.credit_amount,
        notes=payload.notes,
        action_date=date.today(),
        created_by=current_user.id,
    )
    db.add(rec)
    db.flush()

    log_audit(
        db,
        user=current_user,
        action=f"expiry.{payload.action_type}",
        entity_type="medicine_batch",
        entity_id=batch.id,
        details={
            "quantity": payload.quantity,
            "credit_amount": payload.credit_amount,
            "remaining": batch.quantity_available,
        },
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {
        "message": "Expiry action recorded",
        "batch_id": batch.id,
        "remaining_quantity": batch.quantity_available,
        "record_id": rec.id,
    }


@router.get("/history")
def list_expiry_history(
    limit: int = Query(default=100, ge=1, le=300),
    _current_user: User = Depends(require_permissions("expiry.view")),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(ExpiryRecord, Medicine.name, MedicineBatch.batch_number)
        .join(Medicine, Medicine.id == ExpiryRecord.medicine_id)
        .join(MedicineBatch, MedicineBatch.id == ExpiryRecord.batch_id)
        .order_by(ExpiryRecord.created_at.desc())
        .limit(limit)
    ).all()
    sup_map = {
        sid: name for sid, name in db.execute(select(Supplier.id, Supplier.company_name)).all()
    }
    return {
        "items": [
            {
                "id": rec.id,
                "medicine_name": med_name,
                "batch_number": batch_no,
                "action_type": rec.action_type,
                "quantity": rec.quantity,
                "supplier_name": sup_map.get(rec.supplier_id) if rec.supplier_id else None,
                "credit_amount": round(rec.credit_amount, 2),
                "notes": rec.notes,
                "action_date": rec.action_date.isoformat(),
                "created_at": rec.created_at.isoformat(),
            }
            for rec, med_name, batch_no in rows
        ]
    }


@router.put("/settings")
def update_expiry_settings(
    payload: ExpiryWarningConfig,
    request: Request,
    current_user: User = Depends(require_permissions("expiry.manage")),
    db: Session = Depends(get_db),
):
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    if pharmacy is None:
        pharmacy = Pharmacy(shop_name="ANNAI MEDICAL")
        db.add(pharmacy)
    pharmacy.expiry_warning_days = payload.expiry_warning_days
    pharmacy.expiry_alert_enabled = payload.expiry_alert_enabled
    log_audit(
        db,
        user=current_user,
        action="expiry.settings_updated",
        entity_type="pharmacy",
        entity_id=pharmacy.id,
        details=payload.model_dump(),
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {
        "expiry_warning_days": pharmacy.expiry_warning_days,
        "expiry_alert_enabled": pharmacy.expiry_alert_enabled,
    }

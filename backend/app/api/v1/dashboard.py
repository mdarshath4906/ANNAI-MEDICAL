from datetime import date, datetime, timedelta, timezone
from typing import Dict, List

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import Medicine, MedicineBatch
from app.models.pharmacy import Pharmacy
from app.models.sales import Sale, SaleReturn
from app.models.supplier import Purchase, Supplier, SupplierInvoice

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@router.get("/summary")
def get_dashboard_summary(
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    today = date.today()
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    warning_days = pharmacy.expiry_warning_days if pharmacy else 90
    warning_cutoff = today + timedelta(days=warning_days)

    total_medicines = db.scalar(
        select(func.count(Medicine.id)).where(Medicine.is_active.is_(True))
    ) or 0

    total_stock_value = float(
        db.scalar(
            select(
                func.coalesce(
                    func.sum(MedicineBatch.quantity_available * MedicineBatch.purchase_price),
                    0.0,
                )
            ).where(
                MedicineBatch.quantity_available > 0,
                MedicineBatch.expiry_date >= today,
            )
        )
        or 0.0
    )

    today_start = datetime.combine(today, datetime.min.time(), tzinfo=timezone.utc)
    today_end = today_start + timedelta(days=1)

    todays_gross = float(
        db.scalar(
            select(func.coalesce(func.sum(Sale.grand_total), 0.0)).where(
                Sale.status != "void",
                Sale.created_at >= today_start,
                Sale.created_at < today_end,
            )
        )
        or 0.0
    )
    todays_refunds = float(
        db.scalar(
            select(func.coalesce(func.sum(SaleReturn.refund_amount), 0.0)).where(
                SaleReturn.created_at >= today_start,
                SaleReturn.created_at < today_end,
            )
        )
        or 0.0
    )
    todays_sales = max(0.0, todays_gross - todays_refunds)
    todays_sales_count = int(
        db.scalar(
            select(func.count(Sale.id)).where(
                Sale.status != "void",
                Sale.created_at >= today_start,
                Sale.created_at < today_end,
            )
        )
        or 0
    )

    # Low stock calculation: active medicines with non-expired available qty <= min_stock_level
    meds = db.scalars(select(Medicine).where(Medicine.is_active.is_(True))).all()
    stock_by_med: Dict[int, int] = {}
    batch_sums = db.execute(
        select(
            MedicineBatch.medicine_id,
            func.coalesce(func.sum(MedicineBatch.quantity_available), 0),
        )
        .where(
            MedicineBatch.quantity_available > 0,
            MedicineBatch.expiry_date >= today,
        )
        .group_by(MedicineBatch.medicine_id)
    ).all()
    for med_id, qty_sum in batch_sums:
        stock_by_med[med_id] = int(qty_sum)

    low_stock_medicines = []
    for m in meds:
        avail = stock_by_med.get(m.id, 0)
        if avail <= m.min_stock_level:
            low_stock_medicines.append(
                {
                    "id": m.id,
                    "name": m.name,
                    "brand_name": m.brand_name,
                    "strength": m.strength,
                    "dosage_form": m.dosage_form,
                    "available_quantity": avail,
                    "min_stock_level": m.min_stock_level,
                }
            )
    low_stock_medicines.sort(key=lambda x: x["available_quantity"])

    near_expiry_batches_rows = db.execute(
        select(MedicineBatch, Medicine)
        .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
        .where(
            MedicineBatch.quantity_available > 0,
            MedicineBatch.expiry_date >= today,
            MedicineBatch.expiry_date <= warning_cutoff,
        )
        .order_by(MedicineBatch.expiry_date.asc())
    ).all()

    near_expiry_list = [
        {
            "batch_id": batch.id,
            "medicine_id": med.id,
            "medicine_name": med.name,
            "strength": med.strength,
            "batch_number": batch.batch_number,
            "expiry_date": batch.expiry_date.isoformat(),
            "days_remaining": (batch.expiry_date - today).days,
            "quantity_available": batch.quantity_available,
        }
        for batch, med in near_expiry_batches_rows
    ]

    expired_count = int(
        db.scalar(
            select(func.count(MedicineBatch.id)).where(
                MedicineBatch.quantity_available > 0,
                MedicineBatch.expiry_date < today,
            )
        )
        or 0
    )

    total_suppliers = int(
        db.scalar(select(func.count(Supplier.id)).where(Supplier.is_active.is_(True))) or 0
    )

    pending_invoices_count = int(
        db.scalar(
            select(func.count(SupplierInvoice.id)).where(
                SupplierInvoice.status == "pending_verification"
            )
        )
        or 0
    )

    # Sales overview: last 14 days
    sales_start = today - timedelta(days=13)
    sales_start_dt = datetime.combine(sales_start, datetime.min.time(), tzinfo=timezone.utc)
    recent_completed_sales = db.scalars(
        select(Sale).where(Sale.status != "void", Sale.created_at >= sales_start_dt)
    ).all()
    daily_map: Dict[str, Dict[str, float | int]] = {}
    for i in range(14):
        d = (sales_start + timedelta(days=i)).isoformat()
        daily_map[d] = {"date": d, "label": (sales_start + timedelta(days=i)).strftime("%d %b"), "sales": 0.0, "orders": 0}
    for s in recent_completed_sales:
        d_key = s.created_at.date().isoformat()
        if d_key in daily_map:
            daily_map[d_key]["sales"] = round(float(daily_map[d_key]["sales"]) + s.grand_total, 2)
            daily_map[d_key]["orders"] = int(daily_map[d_key]["orders"]) + 1

    # Monthly revenue vs purchases: last 6 months
    monthly_buckets: List[Dict[str, object]] = []
    month_lookup: Dict[str, Dict[str, object]] = {}
    cur_year, cur_month = today.year, today.month
    for offset in range(5, -1, -1):
        m = cur_month - offset
        y = cur_year
        while m <= 0:
            m += 12
            y -= 1
        key = f"{y:04d}-{m:02d}"
        label = date(y, m, 1).strftime("%b %Y")
        bucket = {"month": key, "label": label, "revenue": 0.0, "purchases": 0.0}
        monthly_buckets.append(bucket)
        month_lookup[key] = bucket

    six_months_ago = date(
        int(str(monthly_buckets[0]["month"]).split("-")[0]),
        int(str(monthly_buckets[0]["month"]).split("-")[1]),
        1,
    )
    six_months_dt = datetime.combine(six_months_ago, datetime.min.time(), tzinfo=timezone.utc)
    for s in db.scalars(
        select(Sale).where(Sale.status != "void", Sale.created_at >= six_months_dt)
    ).all():
        key = s.created_at.strftime("%Y-%m")
        if key in month_lookup:
            month_lookup[key]["revenue"] = round(float(month_lookup[key]["revenue"]) + s.grand_total, 2)

    for p in db.scalars(
        select(Purchase).where(Purchase.invoice_date >= six_months_ago)
    ).all():
        key = p.invoice_date.strftime("%Y-%m")
        if key in month_lookup:
            month_lookup[key]["purchases"] = round(float(month_lookup[key]["purchases"]) + p.grand_total, 2)

    recent_sales = [
        {
            "id": s.id,
            "invoice_number": s.invoice_number,
            "customer_name": s.customer_name,
            "grand_total": round(s.grand_total, 2),
            "payment_method": s.payment_method,
            "status": s.status,
            "created_at": s.created_at.isoformat(),
        }
        for s in db.scalars(select(Sale).order_by(Sale.created_at.desc()).limit(5)).all()
    ]

    recent_purchase_rows = db.execute(
        select(Purchase, Supplier.company_name)
        .join(Supplier, Supplier.id == Purchase.supplier_id)
        .order_by(Purchase.created_at.desc())
        .limit(5)
    ).all()
    recent_purchases = [
        {
            "id": p.id,
            "purchase_number": p.purchase_number,
            "supplier_name": sup_name,
            "invoice_number": p.invoice_number,
            "invoice_date": p.invoice_date.isoformat(),
            "grand_total": round(p.grand_total, 2),
            "payment_status": p.payment_status,
        }
        for p, sup_name in recent_purchase_rows
    ]

    recent_invoices = [
        {
            "id": inv.id,
            "original_filename": inv.original_filename,
            "invoice_number": inv.invoice_number,
            "status": inv.status,
            "ocr_provider": inv.ocr_provider,
            "created_at": inv.created_at.isoformat(),
        }
        for inv in db.scalars(
            select(SupplierInvoice).order_by(SupplierInvoice.created_at.desc()).limit(5)
        ).all()
    ]

    return {
        "kpis": {
            "total_medicines": total_medicines,
            "total_stock_value": round(total_stock_value, 2),
            "todays_sales": round(todays_sales, 2),
            "todays_sales_count": todays_sales_count,
            "low_stock_count": len(low_stock_medicines),
            "near_expiry_count": len(near_expiry_list),
            "expired_count": expired_count,
            "total_suppliers": total_suppliers,
            "pending_invoices_count": pending_invoices_count,
        },
        "sales_overview": list(daily_map.values()),
        "monthly_revenue": monthly_buckets,
        "recent_sales": recent_sales,
        "recent_purchases": recent_purchases,
        "low_stock_medicines": low_stock_medicines[:6],
        "near_expiry_medicines": near_expiry_list[:6],
        "recent_supplier_invoices": recent_invoices,
    }


@router.get("/notifications")
def get_notifications(
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    today = date.today()
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    warning_days = pharmacy.expiry_warning_days if pharmacy else 90
    warning_cutoff = today + timedelta(days=warning_days)

    alerts = []

    expired_batches = db.execute(
        select(MedicineBatch, Medicine.name)
        .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
        .where(MedicineBatch.quantity_available > 0, MedicineBatch.expiry_date < today)
        .order_by(MedicineBatch.expiry_date.asc())
        .limit(5)
    ).all()
    for batch, med_name in expired_batches:
        alerts.append(
            {
                "id": f"exp-{batch.id}",
                "type": "expired",
                "severity": "critical",
                "title": f"Expired Batch: {med_name}",
                "message": f"Batch {batch.batch_number} expired on {batch.expiry_date.isoformat()} ({batch.quantity_available} units left).",
                "link": "/expiry",
            }
        )

    near_batches = db.execute(
        select(MedicineBatch, Medicine.name)
        .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
        .where(
            MedicineBatch.quantity_available > 0,
            MedicineBatch.expiry_date >= today,
            MedicineBatch.expiry_date <= warning_cutoff,
        )
        .order_by(MedicineBatch.expiry_date.asc())
        .limit(5)
    ).all()
    for batch, med_name in near_batches:
        days_left = (batch.expiry_date - today).days
        alerts.append(
            {
                "id": f"near-{batch.id}",
                "type": "near_expiry",
                "severity": "warning",
                "title": f"Expiring Soon: {med_name}",
                "message": f"Batch {batch.batch_number} expires in {days_left} days ({batch.quantity_available} units).",
                "link": "/expiry",
            }
        )

    pending_invs = db.scalars(
        select(SupplierInvoice)
        .where(SupplierInvoice.status == "pending_verification")
        .order_by(SupplierInvoice.created_at.desc())
        .limit(5)
    ).all()
    for inv in pending_invs:
        alerts.append(
            {
                "id": f"inv-{inv.id}",
                "type": "pending_invoice",
                "severity": "info",
                "title": "Invoice Pending Verification",
                "message": f"{inv.original_filename} requires human review before adding stock.",
                "link": "/purchases",
            }
        )

    return {"count": len(alerts), "items": alerts}


@router.get("/search")
def global_medicine_search(
    q: str = Query(..., min_length=1, max_length=100),
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    term = f"%{q.strip()}%"
    today = date.today()
    meds = db.scalars(
        select(Medicine)
        .where(
            Medicine.is_active.is_(True),
            or_(
                Medicine.name.ilike(term),
                Medicine.brand_name.ilike(term),
                Medicine.generic_name.ilike(term),
                Medicine.barcode.ilike(term),
            ),
        )
        .limit(10)
    ).all()

    results = []
    for m in meds:
        avail = int(
            db.scalar(
                select(func.coalesce(func.sum(MedicineBatch.quantity_available), 0)).where(
                    MedicineBatch.medicine_id == m.id,
                    MedicineBatch.quantity_available > 0,
                    MedicineBatch.expiry_date >= today,
                )
            )
            or 0
        )
        results.append(
            {
                "id": m.id,
                "name": m.name,
                "brand_name": m.brand_name,
                "generic_name": m.generic_name,
                "strength": m.strength,
                "dosage_form": m.dosage_form,
                "barcode": m.barcode,
                "available_quantity": avail,
            }
        )
    return {"items": results}

import csv
import io
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.inventory import Medicine, MedicineBatch
from app.models.pharmacy import Pharmacy
from app.models.sales import Sale, SaleItem
from app.models.supplier import Purchase, Supplier

router = APIRouter(prefix="/reports", tags=["Reports & Analytics"])


def _date_bounds(
    start_date: Optional[date], end_date: Optional[date]
) -> tuple[date, date, datetime, datetime]:
    end_d = end_date or date.today()
    start_d = start_date or (end_d - timedelta(days=30))
    start_dt = datetime.combine(start_d, datetime.min.time(), tzinfo=timezone.utc)
    end_dt = datetime.combine(end_d + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
    return start_d, end_d, start_dt, end_dt


def _net_sale_amounts(s: Sale) -> tuple[float, float, float, float]:
    """Return (net_subtotal, net_discount, net_gst, net_grand_total) after deducting any SaleReturns."""
    refund_total = sum(r.refund_amount for r in getattr(s, "returns", []) or [])
    if refund_total <= 0 or s.grand_total <= 0:
        return (s.subtotal, s.discount_amount, s.gst_amount, s.grand_total)
    keep_ratio = max(0.0, (s.grand_total - refund_total) / s.grand_total)
    return (
        round(s.subtotal * keep_ratio, 2),
        round(s.discount_amount * keep_ratio, 2),
        round(s.gst_amount * keep_ratio, 2),
        round(max(0.0, s.grand_total - refund_total), 2),
    )


def _build_report_data(
    db: Session,
    report_type: str,
    start_date: Optional[date],
    end_date: Optional[date],
) -> Dict[str, Any]:
    start_d, end_d, start_dt, end_dt = _date_bounds(start_date, end_date)
    today = date.today()

    if report_type in ("daily_sales", "weekly_sales", "monthly_sales"):
        sales = (
            db.scalars(
                select(Sale)
                .options(joinedload(Sale.returns))
                .where(Sale.status != "void", Sale.created_at >= start_dt, Sale.created_at < end_dt)
                .order_by(Sale.created_at.desc())
            )
            .unique()
            .all()
        )
        buckets: Dict[str, Dict[str, Any]] = {}
        for s in sales:
            dt = s.created_at.date()
            if report_type == "daily_sales":
                key = dt.isoformat()
                label = dt.strftime("%d %b %Y")
            elif report_type == "weekly_sales":
                iso = dt.isocalendar()
                key = f"{iso.year}-W{iso.week:02d}"
                label = f"Week {iso.week}, {iso.year}"
            else:
                key = dt.strftime("%Y-%m")
                label = dt.strftime("%b %Y")

            if key not in buckets:
                buckets[key] = {
                    "period": label,
                    "sort_key": key,
                    "invoices": 0,
                    "subtotal": 0.0,
                    "discount": 0.0,
                    "gst": 0.0,
                    "grand_total": 0.0,
                }
            net_sub, net_disc, net_gst, net_grand = _net_sale_amounts(s)
            b = buckets[key]
            b["invoices"] += 1
            b["subtotal"] = round(b["subtotal"] + net_sub, 2)
            b["discount"] = round(b["discount"] + net_disc, 2)
            b["gst"] = round(b["gst"] + net_gst, 2)
            b["grand_total"] = round(b["grand_total"] + net_grand, 2)

        rows = sorted(buckets.values(), key=lambda x: x["sort_key"], reverse=True)
        return {
            "title": report_type.replace("_", " ").title(),
            "columns": ["Period", "Invoices", "Subtotal (₹)", "Discount (₹)", "GST (₹)", "Grand Total (₹)"],
            "rows": [
                {
                    "Period": r["period"],
                    "Invoices": r["invoices"],
                    "Subtotal (₹)": r["subtotal"],
                    "Discount (₹)": r["discount"],
                    "GST (₹)": r["gst"],
                    "Grand Total (₹)": r["grand_total"],
                }
                for r in rows
            ],
            "summary": {
                "total_invoices": sum(r["invoices"] for r in rows),
                "total_revenue": round(sum(r["grand_total"] for r in rows), 2),
                "total_gst": round(sum(r["gst"] for r in rows), 2),
            },
        }

    if report_type == "profit_loss":
        sales = (
            db.scalars(
                select(Sale)
                .options(joinedload(Sale.items), joinedload(Sale.returns))
                .where(Sale.status != "void", Sale.created_at >= start_dt, Sale.created_at < end_dt)
            )
            .unique()
            .all()
        )
        rows = []
        total_rev = 0.0
        total_cogs = 0.0
        for s in sales:
            _sub, _disc, net_gst, net_grand = _net_sale_amounts(s)
            net_rev = round(net_grand - net_gst, 2)
            cogs = round(
                sum(
                    max(0, it.quantity - it.returned_quantity) * it.purchase_price_snapshot
                    for it in s.items
                ),
                2,
            )
            profit = round(net_rev - cogs, 2)
            total_rev += net_rev
            total_cogs += cogs
            rows.append(
                {
                    "Date": s.created_at.date().isoformat(),
                    "Invoice #": s.invoice_number,
                    "Net Sales (Excl. GST ₹)": net_rev,
                    "COGS (₹)": cogs,
                    "Gross Profit (₹)": profit,
                }
            )
        gross_profit = round(total_rev - total_cogs, 2)
        return {
            "title": "Profit & Loss Report",
            "columns": ["Date", "Invoice #", "Net Sales (Excl. GST ₹)", "COGS (₹)", "Gross Profit (₹)"],
            "rows": rows,
            "summary": {
                "net_revenue": round(total_rev, 2),
                "total_cogs": round(total_cogs, 2),
                "gross_profit": gross_profit,
                "margin_percent": round((gross_profit / total_rev) * 100, 2) if total_rev > 0 else 0.0,
            },
        }

    if report_type == "stock_valuation":
        batch_rows = db.execute(
            select(MedicineBatch, Medicine)
            .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
            .where(MedicineBatch.quantity_available > 0)
            .order_by(Medicine.name.asc(), MedicineBatch.expiry_date.asc())
        ).all()
        rows = []
        tot_cost = 0.0
        tot_retail = 0.0
        for b, m in batch_rows:
            cost_val = round(b.quantity_available * b.purchase_price, 2)
            sell_val = round(b.quantity_available * b.selling_price, 2)
            tot_cost += cost_val
            tot_retail += sell_val
            rows.append(
                {
                    "Medicine": f"{m.name} {m.strength}".strip(),
                    "Batch #": b.batch_number,
                    "Expiry": b.expiry_date.isoformat(),
                    "Qty": b.quantity_available,
                    "Purchase Rate (₹)": round(b.purchase_price, 2),
                    "Selling Price (₹)": round(b.selling_price, 2),
                    "Cost Value (₹)": cost_val,
                    "Retail Value (₹)": sell_val,
                }
            )
        return {
            "title": "Stock Valuation Report",
            "columns": [
                "Medicine",
                "Batch #",
                "Expiry",
                "Qty",
                "Purchase Rate (₹)",
                "Selling Price (₹)",
                "Cost Value (₹)",
                "Retail Value (₹)",
            ],
            "rows": rows,
            "summary": {
                "total_cost_value": round(tot_cost, 2),
                "total_retail_value": round(tot_retail, 2),
                "potential_margin": round(tot_retail - tot_cost, 2),
            },
        }

    if report_type == "low_stock":
        meds = db.scalars(select(Medicine).options(joinedload(Medicine.batches)).where(Medicine.is_active.is_(True))).unique().all()
        rows = []
        for m in meds:
            avail = sum(
                b.quantity_available
                for b in m.batches
                if b.expiry_date >= today and b.status not in ("expired", "returned")
            )
            if avail <= m.min_stock_level:
                rows.append(
                    {
                        "Medicine": f"{m.name} {m.strength}".strip(),
                        "Category": m.category,
                        "Dosage Form": m.dosage_form,
                        "Available Qty": avail,
                        "Min Stock Level": m.min_stock_level,
                        "Shortage": max(0, m.min_stock_level - avail),
                    }
                )
        return {
            "title": "Low-Stock Report",
            "columns": ["Medicine", "Category", "Dosage Form", "Available Qty", "Min Stock Level", "Shortage"],
            "rows": rows,
            "summary": {"low_stock_items": len(rows)},
        }

    if report_type == "expiry":
        pharmacy = db.scalar(select(Pharmacy).limit(1))
        warn_days = pharmacy.expiry_warning_days if pharmacy else 90
        cutoff = today + timedelta(days=warn_days)
        batch_rows = db.execute(
            select(MedicineBatch, Medicine)
            .join(Medicine, Medicine.id == MedicineBatch.medicine_id)
            .where(MedicineBatch.quantity_available > 0, MedicineBatch.expiry_date <= cutoff)
            .order_by(MedicineBatch.expiry_date.asc())
        ).all()
        rows = []
        for b, m in batch_rows:
            days_left = (b.expiry_date - today).days
            rows.append(
                {
                    "Medicine": f"{m.name} {m.strength}".strip(),
                    "Batch #": b.batch_number,
                    "Expiry Date": b.expiry_date.isoformat(),
                    "Days Left": days_left,
                    "Status": "Expired" if days_left < 0 else "Near Expiry",
                    "Qty": b.quantity_available,
                    "Cost Value (₹)": round(b.quantity_available * b.purchase_price, 2),
                }
            )
        return {
            "title": f"Expiry Report (Within {warn_days} Days)",
            "columns": ["Medicine", "Batch #", "Expiry Date", "Days Left", "Status", "Qty", "Cost Value (₹)"],
            "rows": rows,
            "summary": {
                "flagged_batches": len(rows),
                "total_cost_at_risk": round(sum(r["Cost Value (₹)"] for r in rows), 2),
            },
        }

    if report_type == "supplier_purchase":
        suppliers = db.scalars(select(Supplier).order_by(Supplier.company_name.asc())).all()
        pur_rows = db.scalars(
            select(Purchase).where(Purchase.invoice_date >= start_d, Purchase.invoice_date <= end_d)
        ).all()
        by_sup: Dict[int, List[Purchase]] = defaultdict(list)
        for p in pur_rows:
            by_sup[p.supplier_id].append(p)
        rows = []
        for sup in suppliers:
            p_list = by_sup.get(sup.id, [])
            tot = round(sum(p.grand_total for p in p_list), 2)
            paid = round(sum(p.paid_amount for p in p_list), 2)
            rows.append(
                {
                    "Supplier": sup.company_name,
                    "GSTIN": sup.gstin or "—",
                    "Invoices": len(p_list),
                    "Purchased (₹)": tot,
                    "Paid (₹)": paid,
                    "Current Outstanding (₹)": round(sup.outstanding_balance, 2),
                }
            )
        return {
            "title": "Supplier Purchase Report",
            "columns": ["Supplier", "GSTIN", "Invoices", "Purchased (₹)", "Paid (₹)", "Current Outstanding (₹)"],
            "rows": rows,
            "summary": {
                "total_purchased": round(sum(r["Purchased (₹)"] for r in rows), 2),
                "total_outstanding": round(sum(r["Current Outstanding (₹)"] for r in rows), 2),
            },
        }

    if report_type == "purchase_history":
        pur_rows = db.execute(
            select(Purchase, Supplier.company_name)
            .join(Supplier, Supplier.id == Purchase.supplier_id)
            .where(Purchase.invoice_date >= start_d, Purchase.invoice_date <= end_d)
            .order_by(Purchase.invoice_date.desc())
        ).all()
        rows = [
            {
                "Date": p.invoice_date.isoformat(),
                "Purchase #": p.purchase_number,
                "Supplier": sup_name,
                "Invoice #": p.invoice_number,
                "Subtotal (₹)": round(p.subtotal, 2),
                "GST (₹)": round(p.gst_amount, 2),
                "Grand Total (₹)": round(p.grand_total, 2),
                "Status": p.payment_status,
            }
            for p, sup_name in pur_rows
        ]
        return {
            "title": "Purchase History Report",
            "columns": ["Date", "Purchase #", "Supplier", "Invoice #", "Subtotal (₹)", "GST (₹)", "Grand Total (₹)", "Status"],
            "rows": rows,
            "summary": {
                "total_purchases": len(rows),
                "total_spend": round(sum(r["Grand Total (₹)"] for r in rows), 2),
            },
        }

    if report_type == "gst_summary":
        sales = (
            db.scalars(
                select(Sale)
                .options(joinedload(Sale.returns))
                .where(Sale.status != "void", Sale.created_at >= start_dt, Sale.created_at < end_dt)
            )
            .unique()
            .all()
        )
        purchases = db.scalars(
            select(Purchase).where(Purchase.invoice_date >= start_d, Purchase.invoice_date <= end_d)
        ).all()
        net_sales_tuples = [_net_sale_amounts(s) for s in sales]
        output_gst = round(sum(t[2] for t in net_sales_tuples), 2)
        sales_taxable = round(sum(t[0] - t[1] for t in net_sales_tuples), 2)
        input_gst = round(sum(p.gst_amount for p in purchases), 2)
        net_gst = round(output_gst - input_gst, 2)
        rows = [
            {
                "Category": "Output GST (Net Sales)",
                "Transactions": len(sales),
                "Taxable / Subtotal (₹)": sales_taxable,
                "GST Amount (₹)": output_gst,
            },
            {
                "Category": "Input GST (Purchases)",
                "Transactions": len(purchases),
                "Taxable / Subtotal (₹)": round(sum(p.subtotal - p.discount_amount for p in purchases), 2),
                "GST Amount (₹)": input_gst,
            },
        ]
        return {
            "title": "GST Summary Report",
            "columns": ["Category", "Transactions", "Taxable / Subtotal (₹)", "GST Amount (₹)"],
            "rows": rows,
            "summary": {
                "output_gst": output_gst,
                "input_gst": input_gst,
                "net_gst_payable": net_gst,
            },
        }

    raise HTTPException(status_code=400, detail=f"Unknown report type: {report_type}")


@router.get("/{report_type}")
def get_report(
    report_type: str,
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    _current_user: User = Depends(require_permissions("reports.view")),
    db: Session = Depends(get_db),
):
    return _build_report_data(db, report_type, start_date, end_date)


@router.get("/{report_type}/export-csv")
def export_report_csv(
    report_type: str,
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    _current_user: User = Depends(require_permissions("reports.view")),
    db: Session = Depends(get_db),
):
    report = _build_report_data(db, report_type, start_date, end_date)
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=report["columns"])
    writer.writeheader()
    for row in report["rows"]:
        writer.writerow(row)
    buf.seek(0)
    filename = f"annai_medical_{report_type}_{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

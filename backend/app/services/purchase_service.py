from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.auth import User
from app.models.inventory import Medicine, MedicineBatch, StockMovement
from app.models.sales import Payment
from app.models.supplier import Purchase, PurchaseItem, PurchaseOrder, Supplier
from app.utils.audit import log_audit


@dataclass
class PurchaseItemInput:
    medicine_id: int
    batch_number: str
    expiry_date: date
    quantity: int
    purchase_rate: float
    selling_price: float
    mrp: float = 0.0
    mfg_date: Optional[date] = None
    hsn_code: Optional[str] = None
    free_quantity: int = 0
    rejected_quantity: int = 0
    returned_quantity: int = 0
    discount_percent: float = 0.0
    gst_percent: float = 12.0
    rack_location: Optional[str] = None


def _generate_purchase_number(db: Session) -> str:
    count = int(db.scalar(select(func.count(Purchase.id))) or 0) + 1
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return f"PO-PUR-{stamp}-{count:04d}"


def create_purchase_atomic(
    db: Session,
    *,
    supplier_id: int,
    invoice_number: str,
    invoice_date: date,
    items: List[PurchaseItemInput],
    supplier_invoice_id: Optional[int] = None,
    po_id: Optional[int] = None,
    paid_amount: float = 0.0,
    payment_method: str = "bank",
    notes: Optional[str] = None,
    user: User,
    ip_address: Optional[str] = None,
) -> Purchase:
    if not items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one medicine item is required to record a purchase",
        )

    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail="Supplier not found")

    clean_inv = invoice_number.strip()
    if not clean_inv:
        raise HTTPException(status_code=400, detail="Supplier invoice number is required")

    dup = db.scalar(
        select(Purchase).where(
            Purchase.supplier_id == supplier_id,
            func.lower(Purchase.invoice_number) == clean_inv.lower(),
        )
    )
    if dup:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Duplicate invoice: Purchase {dup.purchase_number} already exists for supplier '{supplier.company_name}' with invoice '{clean_inv}'.",
        )

    subtotal = 0.0
    total_discount = 0.0
    total_gst = 0.0
    prepared_lines = []

    for idx, item in enumerate(items, start=1):
        med = db.get(Medicine, item.medicine_id)
        if med is None:
            raise HTTPException(
                status_code=404, detail=f"Line {idx}: Medicine id {item.medicine_id} not found"
            )
        clean_batch = item.batch_number.strip()
        if not clean_batch:
            raise HTTPException(status_code=400, detail=f"Line {idx}: Batch number is required")

        net_stock_qty = (item.quantity + item.free_quantity) - item.rejected_quantity - item.returned_quantity
        if net_stock_qty < 0:
            raise HTTPException(
                status_code=400,
                detail=f"Line {idx} ({med.name}): Rejected + returned quantity cannot exceed received + free quantity",
            )

        billable_qty = max(0, item.quantity - item.rejected_quantity - item.returned_quantity)
        gross = billable_qty * item.purchase_rate
        disc = gross * (item.discount_percent / 100.0)
        taxable = max(0.0, gross - disc)
        gst_amt = taxable * (item.gst_percent / 100.0)
        line_total = round(taxable + gst_amt, 2)

        subtotal += gross
        total_discount += disc
        total_gst += gst_amt

        prepared_lines.append((item, med, clean_batch, net_stock_qty, line_total))

    grand_total = round(subtotal - total_discount + total_gst, 2)
    paid = round(max(0.0, min(paid_amount, grand_total)), 2)
    if paid == 0:
        pay_status = "unpaid"
    elif paid < grand_total:
        pay_status = "partial"
    else:
        pay_status = "paid"

    purchase = Purchase(
        purchase_number=_generate_purchase_number(db),
        supplier_id=supplier.id,
        supplier_invoice_id=supplier_invoice_id,
        po_id=po_id,
        invoice_number=clean_inv,
        invoice_date=invoice_date,
        subtotal=round(subtotal, 2),
        discount_amount=round(total_discount, 2),
        gst_amount=round(total_gst, 2),
        grand_total=grand_total,
        paid_amount=paid,
        payment_status=pay_status,
        notes=notes,
        created_by=user.id,
    )
    db.add(purchase)
    db.flush()

    today = date.today()
    for item, med, clean_batch, net_stock_qty, line_total in prepared_lines:
        # Strictly keep separate batch per (medicine_id, batch_number, expiry_date)
        batch = db.scalar(
            select(MedicineBatch).where(
                MedicineBatch.medicine_id == med.id,
                MedicineBatch.batch_number == clean_batch,
                MedicineBatch.expiry_date == item.expiry_date,
            )
        )
        mrp_val = item.mrp if item.mrp > 0 else item.selling_price
        sell_val = item.selling_price if item.selling_price > 0 else mrp_val

        if batch is None:
            batch = MedicineBatch(
                medicine_id=med.id,
                supplier_id=supplier.id,
                batch_number=clean_batch,
                mfg_date=item.mfg_date,
                expiry_date=item.expiry_date,
                purchase_price=item.purchase_rate,
                mrp=mrp_val,
                selling_price=sell_val,
                gst_percent=item.gst_percent,
                quantity_received=net_stock_qty,
                quantity_available=net_stock_qty,
                rack_location=item.rack_location,
                status="expired" if item.expiry_date < today else "active",
            )
            db.add(batch)
            db.flush()
        else:
            batch.supplier_id = supplier.id
            batch.purchase_price = item.purchase_rate
            if mrp_val > 0:
                batch.mrp = mrp_val
            if sell_val > 0:
                batch.selling_price = sell_val
            batch.gst_percent = item.gst_percent
            if item.mfg_date:
                batch.mfg_date = item.mfg_date
            batch.quantity_received += net_stock_qty
            batch.quantity_available += net_stock_qty
            if batch.quantity_available > 0 and batch.expiry_date >= today:
                batch.status = "active"

        db.add(
            PurchaseItem(
                purchase_id=purchase.id,
                medicine_id=med.id,
                batch_id=batch.id,
                batch_number=clean_batch,
                mfg_date=item.mfg_date,
                expiry_date=item.expiry_date,
                hsn_code=item.hsn_code or med.hsn_code,
                quantity=item.quantity,
                free_quantity=item.free_quantity,
                rejected_quantity=item.rejected_quantity,
                returned_quantity=item.returned_quantity,
                purchase_rate=item.purchase_rate,
                mrp=mrp_val,
                selling_price=sell_val,
                discount_percent=item.discount_percent,
                gst_percent=item.gst_percent,
                line_total=line_total,
            )
        )

        if net_stock_qty > 0:
            db.add(
                StockMovement(
                    medicine_id=med.id,
                    batch_id=batch.id,
                    movement_type="purchase",
                    quantity_change=net_stock_qty,
                    balance_after=batch.quantity_available,
                    reference_type="purchase",
                    reference_id=purchase.id,
                    reason=f"Purchase {purchase.purchase_number} (Inv {clean_inv})",
                    created_by=user.id,
                )
            )

    # Update supplier balance
    balance_added = round(grand_total - paid, 2)
    supplier.outstanding_balance = round(supplier.outstanding_balance + balance_added, 2)

    if paid > 0:
        db.add(
            Payment(
                direction="outgoing_supplier",
                supplier_id=supplier.id,
                purchase_id=purchase.id,
                amount=paid,
                payment_method=payment_method,
                payment_date=invoice_date,
                notes=f"Initial payment for {purchase.purchase_number}",
                created_by=user.id,
            )
        )

    if po_id is not None:
        po = db.get(PurchaseOrder, po_id)
        if po is not None:
            po.status = "received"

    log_audit(
        db,
        user=user,
        action="purchase.confirmed",
        entity_type="purchase",
        entity_id=purchase.id,
        details={
            "purchase_number": purchase.purchase_number,
            "supplier_id": supplier.id,
            "invoice_number": clean_inv,
            "grand_total": grand_total,
            "item_count": len(prepared_lines),
        },
        ip_address=ip_address,
    )
    return purchase

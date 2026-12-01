import hashlib
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import get_settings
from app.core.deps import require_permissions
from app.db.session import get_db
from app.models.auth import User
from app.models.supplier import InvoiceExtractionResult, Purchase, Supplier, SupplierInvoice
from app.services.invoice_ocr.extractor import run_invoice_extraction
from app.services.invoice_ocr.matcher import match_invoice_items_with_inventory, match_supplier
from app.services.purchase_service import PurchaseItemInput, create_purchase_atomic
from app.utils.audit import log_audit

router = APIRouter(prefix="/invoices", tags=["AI Supplier Invoice Scanner"])

ALLOWED_MIME_TYPES = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
}


class ReviewInvoiceHeader(BaseModel):
    supplier_id: Optional[int] = None
    supplier_name: Optional[str] = None
    supplier_gstin: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    po_number: Optional[str] = None
    subtotal: Optional[float] = 0.0
    discount_amount: Optional[float] = 0.0
    gst_amount: Optional[float] = 0.0
    grand_total: Optional[float] = 0.0


class ReviewInvoiceItem(BaseModel):
    matched_medicine_id: Optional[int] = None
    medicine_name: str = ""
    brand: Optional[str] = ""
    strength: Optional[str] = ""
    dosage_form: Optional[str] = ""
    batch_number: str = ""
    hsn_code: Optional[str] = ""
    quantity: int = Field(default=0, ge=0)
    free_quantity: int = Field(default=0, ge=0)
    rejected_quantity: int = Field(default=0, ge=0)
    returned_quantity: int = Field(default=0, ge=0)
    purchase_rate: float = Field(default=0.0, ge=0.0)
    mrp: float = Field(default=0.0, ge=0.0)
    selling_price: float = Field(default=0.0, ge=0.0)
    discount_percent: float = Field(default=0.0, ge=0.0, le=100.0)
    gst_percent: float = Field(default=12.0, ge=0.0, le=28.0)
    mfg_date: Optional[str] = None
    expiry_date: str = ""


class InvoiceReviewPayload(BaseModel):
    invoice: ReviewInvoiceHeader
    items: List[ReviewInvoiceItem]


class ConfirmInvoicePayload(InvoiceReviewPayload):
    supplier_id: int
    invoice_number: str = Field(..., min_length=1, max_length=80)
    invoice_date: date
    paid_amount: float = Field(default=0.0, ge=0.0)
    payment_method: str = Field(default="bank")
    notes: Optional[str] = None


def _validate_file_magic(content: bytes, mime_type: str) -> bool:
    if mime_type == "application/pdf":
        return content.startswith(b"%PDF")
    if mime_type in ("image/jpeg", "image/jpg"):
        return content.startswith(b"\xff\xd8\xff")
    if mime_type == "image/png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    return False


def _check_duplicate_warnings(
    db: Session,
    *,
    invoice_id: int,
    file_hash: str,
    supplier_id: Optional[int],
    invoice_number: Optional[str],
) -> tuple[bool, List[str]]:
    warnings: List[str] = []
    dup_file = db.scalar(
        select(SupplierInvoice).where(
            SupplierInvoice.file_hash == file_hash,
            SupplierInvoice.id != invoice_id,
            SupplierInvoice.status != "rejected",
        )
    )
    if dup_file:
        warnings.append(
            f"Duplicate file detected: matches previously uploaded invoice #{dup_file.id} ({dup_file.original_filename})."
        )

    if supplier_id and invoice_number and invoice_number.strip():
        dup_pur = db.scalar(
            select(Purchase).where(
                Purchase.supplier_id == supplier_id,
                func.lower(Purchase.invoice_number) == invoice_number.strip().lower(),
            )
        )
        if dup_pur:
            warnings.append(
                f"Duplicate invoice number: '{invoice_number}' is already confirmed in purchase {dup_pur.purchase_number}."
            )

    return (len(warnings) > 0, warnings)


def _serialize_invoice(db: Session, inv: SupplierInvoice) -> Dict[str, Any]:
    ext = inv.extraction_result
    data_payload = (ext.reviewed_json or ext.extracted_json) if ext else {"invoice": {}, "items": []}
    items = data_payload.get("items") or []
    inv_header = data_payload.get("invoice") or {}

    # Re-run inventory matcher dynamically so newly created medicines immediately resolve
    matched_items = match_invoice_items_with_inventory(db, items)
    # Preserve user-selected matched_medicine_id if explicitly set
    for orig, enriched in zip(items, matched_items):
        if orig.get("matched_medicine_id"):
            enriched["matched_medicine_id"] = orig["matched_medicine_id"]
            enriched["match_status"] = "matched"

    calc_subtotal = 0.0
    calc_discount = 0.0
    calc_gst = 0.0
    for it in matched_items:
        bill_qty = max(
            0,
            int(it.get("quantity") or 0)
            - int(it.get("rejected_quantity") or 0)
            - int(it.get("returned_quantity") or 0),
        )
        gross = bill_qty * float(it.get("purchase_rate") or 0.0)
        disc = gross * (float(it.get("discount_percent") or 0.0) / 100.0)
        taxable = max(0.0, gross - disc)
        gst_amt = taxable * (float(it.get("gst_percent") or 0.0) / 100.0)
        calc_subtotal += gross
        calc_discount += disc
        calc_gst += gst_amt

    calc_grand = round(calc_subtotal - calc_discount + calc_gst, 2)
    extracted_grand = float(inv_header.get("grand_total") or 0.0)

    return {
        "id": inv.id,
        "supplier_id": inv.supplier_id,
        "invoice_number": inv.invoice_number,
        "invoice_date": inv.invoice_date.isoformat() if inv.invoice_date else None,
        "po_number": inv.po_number,
        "original_filename": inv.original_filename,
        "mime_type": inv.mime_type,
        "file_size_bytes": inv.file_size_bytes,
        "status": inv.status,
        "ocr_provider": inv.ocr_provider,
        "ocr_confidence": inv.ocr_confidence,
        "duplicate_flag": ext.duplicate_flag if ext else False,
        "warnings": (ext.warnings_json or []) if ext else [],
        "invoice_data": inv_header,
        "items": matched_items,
        "comparison": {
            "extracted_grand_total": round(extracted_grand, 2),
            "calculated_subtotal": round(calc_subtotal, 2),
            "calculated_discount": round(calc_discount, 2),
            "calculated_gst": round(calc_gst, 2),
            "calculated_grand_total": calc_grand,
            "variance": round(calc_grand - extracted_grand, 2) if extracted_grand > 0 else 0.0,
        },
        "created_at": inv.created_at.isoformat(),
    }


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_supplier_invoice(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(require_permissions("invoices.upload")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    mime = (file.content_type or "").lower()
    if mime not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Only PDF, JPG, and PNG invoices are allowed.",
        )

    content = await file.read()
    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    if len(content) == 0 or len(content) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File must be between 1 byte and {settings.MAX_UPLOAD_SIZE_MB} MB.",
        )

    if not _validate_file_magic(content, mime):
        raise HTTPException(
            status_code=400,
            detail="File content does not match its declared PDF/JPG/PNG format.",
        )

    file_hash = hashlib.sha256(content).hexdigest()
    ext_suffix = ALLOWED_MIME_TYPES[mime]
    safe_name = f"{uuid.uuid4().hex}{ext_suffix}"
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    dest_path = settings.upload_path / safe_name
    dest_path.write_bytes(content)

    # Run OCR / AI extraction (NEVER updates inventory!)
    extracted, provider, confidence, raw_text = run_invoice_extraction(dest_path, mime)
    inv_header = extracted.get("invoice") or {}

    matched_sup_id = match_supplier(
        db, inv_header.get("supplier_name"), inv_header.get("supplier_gstin")
    )
    if matched_sup_id:
        inv_header["supplier_id"] = matched_sup_id

    parsed_inv_date: Optional[date] = None
    if inv_header.get("invoice_date"):
        try:
            parsed_inv_date = date.fromisoformat(str(inv_header["invoice_date"]))
        except ValueError:
            parsed_inv_date = None

    inv = SupplierInvoice(
        supplier_id=matched_sup_id,
        invoice_number=inv_header.get("invoice_number"),
        invoice_date=parsed_inv_date,
        po_number=inv_header.get("po_number"),
        file_path=safe_name,
        original_filename=Path(file.filename or safe_name).name,
        mime_type=mime,
        file_size_bytes=len(content),
        file_hash=file_hash,
        status="pending_verification",
        ocr_provider=provider,
        ocr_confidence=confidence,
        raw_text=raw_text[:20000] if raw_text else None,
        uploaded_by=current_user.id,
    )
    db.add(inv)
    db.flush()

    is_dup, dup_warnings = _check_duplicate_warnings(
        db,
        invoice_id=inv.id,
        file_hash=file_hash,
        supplier_id=matched_sup_id,
        invoice_number=inv.invoice_number,
    )
    all_warnings = list(extracted.get("warnings") or []) + dup_warnings

    matched_items = match_invoice_items_with_inventory(db, extracted.get("items") or [])
    extraction_record = InvoiceExtractionResult(
        supplier_invoice_id=inv.id,
        extracted_json={"invoice": inv_header, "items": matched_items},
        warnings_json=all_warnings,
        duplicate_flag=is_dup,
        subtotal=float(inv_header.get("subtotal") or 0.0),
        discount_amount=float(inv_header.get("discount_amount") or 0.0),
        gst_amount=float(inv_header.get("gst_amount") or 0.0),
        grand_total=float(inv_header.get("grand_total") or 0.0),
    )
    db.add(extraction_record)

    log_audit(
        db,
        user=current_user,
        action="invoice.uploaded_for_verification",
        entity_type="supplier_invoice",
        entity_id=inv.id,
        details={
            "filename": inv.original_filename,
            "ocr_provider": provider,
            "duplicate_flag": is_dup,
        },
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    inv = db.scalar(
        select(SupplierInvoice)
        .options(joinedload(SupplierInvoice.extraction_result))
        .where(SupplierInvoice.id == inv.id)
    )
    return _serialize_invoice(db, inv)


@router.get("")
def list_supplier_invoices(
    status_filter: Optional[str] = None,
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(SupplierInvoice)
        .options(joinedload(SupplierInvoice.extraction_result))
        .order_by(SupplierInvoice.created_at.desc())
    )
    if status_filter:
        stmt = stmt.where(SupplierInvoice.status == status_filter)
    rows = db.scalars(stmt).all()
    sup_map = {
        sid: name for sid, name in db.execute(select(Supplier.id, Supplier.company_name)).all()
    }
    return {
        "items": [
            {
                "id": inv.id,
                "supplier_id": inv.supplier_id,
                "supplier_name": sup_map.get(inv.supplier_id) if inv.supplier_id else None,
                "invoice_number": inv.invoice_number,
                "invoice_date": inv.invoice_date.isoformat() if inv.invoice_date else None,
                "original_filename": inv.original_filename,
                "mime_type": inv.mime_type,
                "status": inv.status,
                "ocr_provider": inv.ocr_provider,
                "ocr_confidence": inv.ocr_confidence,
                "duplicate_flag": inv.extraction_result.duplicate_flag if inv.extraction_result else False,
                "item_count": len(
                    (
                        (inv.extraction_result.reviewed_json or inv.extraction_result.extracted_json).get("items")
                        or []
                    )
                    if inv.extraction_result
                    else []
                ),
                "created_at": inv.created_at.isoformat(),
            }
            for inv in rows
        ]
    }


@router.get("/{invoice_id}")
def get_supplier_invoice_detail(
    invoice_id: int,
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    inv = db.scalar(
        select(SupplierInvoice)
        .options(joinedload(SupplierInvoice.extraction_result))
        .where(SupplierInvoice.id == invoice_id)
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Supplier invoice not found")
    return _serialize_invoice(db, inv)


@router.get("/{invoice_id}/file")
def get_supplier_invoice_file(
    invoice_id: int,
    _current_user: User = Depends(require_permissions("purchases.view")),
    db: Session = Depends(get_db),
):
    inv = db.get(SupplierInvoice, invoice_id)
    if inv is None:
        raise HTTPException(status_code=404, detail="Supplier invoice not found")
    settings = get_settings()
    file_path = settings.upload_path / Path(inv.file_path).name
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Stored invoice file not found")
    return FileResponse(path=file_path, media_type=inv.mime_type, filename=inv.original_filename)


@router.put("/{invoice_id}/review")
def save_invoice_review(
    invoice_id: int,
    payload: InvoiceReviewPayload,
    current_user: User = Depends(require_permissions("invoices.verify")),
    db: Session = Depends(get_db),
):
    inv = db.scalar(
        select(SupplierInvoice)
        .options(joinedload(SupplierInvoice.extraction_result))
        .where(SupplierInvoice.id == invoice_id)
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Supplier invoice not found")
    if inv.status == "confirmed":
        raise HTTPException(status_code=400, detail="Confirmed invoice cannot be edited")

    inv.supplier_id = payload.invoice.supplier_id
    inv.invoice_number = payload.invoice.invoice_number
    inv.po_number = payload.invoice.po_number
    if payload.invoice.invoice_date:
        try:
            inv.invoice_date = date.fromisoformat(payload.invoice.invoice_date)
        except ValueError:
            pass

    is_dup, dup_warnings = _check_duplicate_warnings(
        db,
        invoice_id=inv.id,
        file_hash=inv.file_hash,
        supplier_id=inv.supplier_id,
        invoice_number=inv.invoice_number,
    )

    if inv.extraction_result:
        inv.extraction_result.reviewed_json = {
            "invoice": payload.invoice.model_dump(),
            "items": [it.model_dump() for it in payload.items],
        }
        inv.extraction_result.duplicate_flag = is_dup
        inv.extraction_result.warnings_json = dup_warnings

    db.commit()
    db.refresh(inv)
    return _serialize_invoice(db, inv)


@router.post("/{invoice_id}/confirm")
def confirm_supplier_invoice(
    invoice_id: int,
    payload: ConfirmInvoicePayload,
    request: Request,
    current_user: User = Depends(require_permissions("invoices.verify")),
    db: Session = Depends(get_db),
):
    inv = db.scalar(
        select(SupplierInvoice)
        .options(joinedload(SupplierInvoice.extraction_result))
        .where(SupplierInvoice.id == invoice_id)
    )
    if inv is None:
        raise HTTPException(status_code=404, detail="Supplier invoice not found")
    if inv.status == "confirmed":
        raise HTTPException(status_code=409, detail="This supplier invoice has already been confirmed")
    if inv.status == "rejected":
        raise HTTPException(status_code=400, detail="Rejected invoice cannot be confirmed")

    if not payload.items:
        raise HTTPException(status_code=400, detail="At least one medicine item is required")

    purchase_inputs: List[PurchaseItemInput] = []
    for idx, it in enumerate(payload.items, start=1):
        if it.matched_medicine_id is None:
            raise HTTPException(
                status_code=400,
                detail=f"Row {idx} ('{it.medicine_name}') is not linked to an inventory medicine. Match or create the medicine before confirming.",
            )
        if not it.batch_number.strip():
            raise HTTPException(status_code=400, detail=f"Row {idx}: Batch number is required")
        try:
            exp_date = date.fromisoformat(it.expiry_date)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail=f"Row {idx}: Valid YYYY-MM-DD expiry date is required"
            ) from exc
        mfg_dt: Optional[date] = None
        if it.mfg_date:
            try:
                mfg_dt = date.fromisoformat(it.mfg_date)
            except ValueError:
                mfg_dt = None

        purchase_inputs.append(
            PurchaseItemInput(
                medicine_id=it.matched_medicine_id,
                batch_number=it.batch_number.strip(),
                mfg_date=mfg_dt,
                expiry_date=exp_date,
                hsn_code=it.hsn_code or None,
                quantity=it.quantity,
                free_quantity=it.free_quantity,
                rejected_quantity=it.rejected_quantity,
                returned_quantity=it.returned_quantity,
                purchase_rate=it.purchase_rate,
                mrp=it.mrp,
                selling_price=it.selling_price or it.mrp,
                discount_percent=it.discount_percent,
                gst_percent=it.gst_percent,
            )
        )

    # Atomic purchase + inventory + batch + expiry + supplier balance + audit log
    purchase = create_purchase_atomic(
        db,
        supplier_id=payload.supplier_id,
        invoice_number=payload.invoice_number,
        invoice_date=payload.invoice_date,
        supplier_invoice_id=inv.id,
        paid_amount=payload.paid_amount,
        payment_method=payload.payment_method,
        notes=payload.notes,
        items=purchase_inputs,
        user=current_user,
        ip_address=request.client.host if request.client else None,
    )

    inv.supplier_id = payload.supplier_id
    inv.invoice_number = payload.invoice_number.strip()
    inv.invoice_date = payload.invoice_date
    inv.status = "confirmed"
    inv.verified_by = current_user.id
    inv.verified_at = datetime.now(timezone.utc)
    if inv.extraction_result:
        inv.extraction_result.reviewed_json = {
            "invoice": payload.invoice.model_dump(),
            "items": [it.model_dump() for it in payload.items],
        }

    db.commit()
    return {
        "message": "Supplier invoice verified and stock updated atomically",
        "purchase_id": purchase.id,
        "purchase_number": purchase.purchase_number,
        "grand_total": purchase.grand_total,
    }


@router.post("/{invoice_id}/reject")
def reject_supplier_invoice(
    invoice_id: int,
    request: Request,
    current_user: User = Depends(require_permissions("invoices.verify")),
    db: Session = Depends(get_db),
):
    inv = db.get(SupplierInvoice, invoice_id)
    if inv is None:
        raise HTTPException(status_code=404, detail="Supplier invoice not found")
    if inv.status == "confirmed":
        raise HTTPException(status_code=400, detail="Confirmed invoice cannot be rejected")
    inv.status = "rejected"
    inv.verified_by = current_user.id
    inv.verified_at = datetime.now(timezone.utc)
    log_audit(
        db,
        user=current_user,
        action="invoice.rejected",
        entity_type="supplier_invoice",
        entity_id=inv.id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"message": "Invoice rejected", "status": inv.status}

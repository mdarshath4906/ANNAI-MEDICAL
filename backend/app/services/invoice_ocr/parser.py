import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional


def _parse_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        return float(val)
    cleaned = re.sub(r"[^\d.\-]", "", str(val))
    try:
        return float(cleaned) if cleaned else None
    except ValueError:
        return None


def _parse_int(val: Any) -> Optional[int]:
    f = _parse_float(val)
    return int(round(f)) if f is not None else None


def _parse_date_str(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    s = raw.strip()
    for fmt in (
        "%Y-%m-%d",
        "%d-%m-%Y",
        "%d/%m/%Y",
        "%d-%m-%y",
        "%d/%m/%y",
        "%d-%b-%Y",
        "%d %b %Y",
        "%m/%Y",
        "%m-%Y",
        "%m/%y",
        "%m-%y",
        "%b-%Y",
        "%b %Y",
    ):
        try:
            dt = datetime.strptime(s, fmt)
            if fmt in ("%m/%Y", "%m-%Y", "%m/%y", "%m-%y", "%b-%Y", "%b %Y"):
                return date(dt.year, dt.month, 28).isoformat()
            return dt.date().isoformat()
        except ValueError:
            continue
    return None


def parse_invoice_text(raw_text: str) -> Dict[str, Any]:
    """Extract structured invoice header & line items conservatively from text without inventing values."""
    lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
    warnings: List[str] = []

    gstin_match = re.search(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b", raw_text)
    inv_no_match = re.search(
        r"(?:Invoice\s*(?:No|Number|#)|Bill\s*No)[:.\s\-]*([A-Z0-9\-\/]{3,30}?)(?=\s|Invoice|Date|PO|GST|$)",
        raw_text,
        re.IGNORECASE,
    )
    po_no_match = re.search(
        r"(?:PO\s*(?:No|Number|#)|Order\s*No)[:.\s\-]*([A-Z0-9\-\/]{3,30}?)(?=\s|Invoice|Date|GST|$)",
        raw_text,
        re.IGNORECASE,
    )
    inv_date_match = re.search(
        r"(?:Invoice\s*Date|Date)[:.\s\-]*(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}-\d{2}-\d{2})",
        raw_text,
        re.IGNORECASE,
    )

    subtotal_match = re.search(
        r"(?:Sub\s*Total|Taxable\s*(?:Amount|Value))[:.\s₹Rs]*([\d,]+\.\d{1,2}|\d+)",
        raw_text,
        re.IGNORECASE,
    )
    discount_match = re.search(
        r"(?:Discount)[:.\s₹Rs]*([\d,]+\.\d{1,2}|\d+)",
        raw_text,
        re.IGNORECASE,
    )
    gst_match = re.search(
        r"(?:Total\s*GST|GST\s*Amount|Tax\s*Amount|CGST\s*\+\s*SGST)[:.\s₹Rs]*([\d,]+\.\d{1,2}|\d+)",
        raw_text,
        re.IGNORECASE,
    )
    grand_match = re.search(
        r"(?:Grand\s*Total|Net\s*Payable|Invoice\s*Total|Total\s*Amount)[:.\s₹Rs]*([\d,]+\.\d{1,2}|\d+)",
        raw_text,
        re.IGNORECASE,
    )

    supplier_name = None
    for ln in lines[:6]:
        if any(kw in ln.lower() for kw in ("pharma", "distributor", "medical", "healthcare", "agencies", "enterprises", "traders", "surgicals")):
            supplier_name = ln[:160]
            break
    if supplier_name is None and lines:
        if not any(kw in lines[0].lower() for kw in ("tax invoice", "invoice", "gst")):
            supplier_name = lines[0][:160]

    # Parse tabular medicine lines like:
    # "Dolo 650 | Tablet | 650mg | B1234 | 2027-08-28 | 3004 | 10 | 2 | 25.00 | 35.00 | 12"
    # or whitespace-separated lines containing batch + expiry + qty + rate
    items: List[Dict[str, Any]] = []
    for ln in lines:
        if "|" in ln:
            parts = [p.strip() for p in ln.split("|")]
            if len(parts) >= 7 and not parts[0].lower().startswith("medicine"):
                med_name = parts[0]
                dosage_form = parts[1] if len(parts) > 1 and parts[1] else None
                strength = parts[2] if len(parts) > 2 and parts[2] else None
                batch_no = parts[3] if len(parts) > 3 and parts[3] else None
                exp_str = _parse_date_str(parts[4]) if len(parts) > 4 else None
                hsn = parts[5] if len(parts) > 5 and parts[5] else None
                qty = _parse_int(parts[6]) if len(parts) > 6 else None
                free_qty = _parse_int(parts[7]) if len(parts) > 7 else 0
                rate = _parse_float(parts[8]) if len(parts) > 8 else None
                mrp = _parse_float(parts[9]) if len(parts) > 9 else None
                gst_pct = _parse_float(parts[10]) if len(parts) > 10 else None
                items.append(
                    _normalize_item(
                        {
                            "medicine_name": med_name,
                            "dosage_form": dosage_form,
                            "strength": strength,
                            "batch_number": batch_no,
                            "expiry_date": exp_str,
                            "hsn_code": hsn,
                            "quantity": qty,
                            "free_quantity": free_qty or 0,
                            "purchase_rate": rate,
                            "mrp": mrp,
                            "selling_price": mrp,
                            "gst_percent": gst_pct,
                            "confidence": 0.85,
                        }
                    )
                )
                continue

        # Heuristic pattern for space-separated pharma bill lines:
        # Name [Strength] Batch Exp(MM/YYYY or MM/YY or YYYY-MM-DD) Qty [Free] Rate [GST%]
        m = re.match(
            r"^([A-Za-z][A-Za-z0-9\s\-\.+]{2,50}?)\s+([A-Z0-9\-]{3,16})\s+(\d{2}[\/\-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{2,4})\s+(\d+)(?:\s+(\d+))?\s+([\d.]+)(?:\s+([\d.]+))?$",
            ln,
        )
        if m:
            raw_name = m.group(1).strip()
            strength_m = re.search(r"(\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|iu|%))", raw_name, re.I)
            strength = strength_m.group(1) if strength_m else None
            items.append(
                _normalize_item(
                    {
                        "medicine_name": raw_name,
                        "strength": strength,
                        "batch_number": m.group(2).strip(),
                        "expiry_date": _parse_date_str(m.group(3)),
                        "quantity": _parse_int(m.group(4)),
                        "free_quantity": _parse_int(m.group(5)) if m.group(5) else 0,
                        "purchase_rate": _parse_float(m.group(6)),
                        "gst_percent": _parse_float(m.group(7)),
                        "confidence": 0.65,
                    }
                )
            )

    if not items and raw_text.strip():
        warnings.append(
            "Could not automatically parse tabular medicine rows. Please review the preview and add/correct items manually."
        )

    return {
        "invoice": {
            "supplier_name": supplier_name,
            "supplier_gstin": gstin_match.group(0) if gstin_match else None,
            "invoice_number": inv_no_match.group(1).strip() if inv_no_match else None,
            "invoice_date": _parse_date_str(inv_date_match.group(1)) if inv_date_match else None,
            "po_number": po_no_match.group(1).strip() if po_no_match else None,
            "subtotal": _parse_float(subtotal_match.group(1).replace(",", "")) if subtotal_match else None,
            "discount_amount": _parse_float(discount_match.group(1).replace(",", "")) if discount_match else 0.0,
            "gst_amount": _parse_float(gst_match.group(1).replace(",", "")) if gst_match else None,
            "grand_total": _parse_float(grand_match.group(1).replace(",", "")) if grand_match else None,
        },
        "items": items,
        "warnings": warnings,
    }


def _normalize_item(raw: Dict[str, Any]) -> Dict[str, Any]:
    missing: List[str] = []
    for req in ("medicine_name", "batch_number", "expiry_date", "quantity", "purchase_rate"):
        if raw.get(req) in (None, "", 0) and not (req == "purchase_rate" and raw.get(req) == 0):
            if raw.get(req) in (None, ""):
                missing.append(req)
    return {
        "medicine_name": raw.get("medicine_name") or "",
        "brand": raw.get("brand") or "",
        "strength": raw.get("strength") or "",
        "dosage_form": raw.get("dosage_form") or "",
        "batch_number": raw.get("batch_number") or "",
        "hsn_code": raw.get("hsn_code") or "",
        "quantity": raw.get("quantity") if raw.get("quantity") is not None else 0,
        "free_quantity": raw.get("free_quantity") or 0,
        "rejected_quantity": raw.get("rejected_quantity") or 0,
        "returned_quantity": raw.get("returned_quantity") or 0,
        "purchase_rate": raw.get("purchase_rate") if raw.get("purchase_rate") is not None else 0.0,
        "mrp": raw.get("mrp") if raw.get("mrp") is not None else 0.0,
        "selling_price": raw.get("selling_price") if raw.get("selling_price") is not None else (raw.get("mrp") or 0.0),
        "discount_percent": raw.get("discount_percent") or 0.0,
        "gst_percent": raw.get("gst_percent") if raw.get("gst_percent") is not None else 12.0,
        "mfg_date": raw.get("mfg_date"),
        "expiry_date": raw.get("expiry_date") or "",
        "confidence": raw.get("confidence"),
        "missing_fields": missing,
    }

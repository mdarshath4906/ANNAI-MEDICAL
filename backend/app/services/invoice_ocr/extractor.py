import base64
import json
import shutil
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx
import pdfplumber
from pypdf import PdfReader

from app.core.config import get_settings
from app.services.invoice_ocr.parser import _normalize_item, _parse_date_str, parse_invoice_text

AI_SYSTEM_PROMPT = """You are a pharmaceutical invoice extraction assistant.
Extract ONLY values clearly visible in the supplier invoice. NEVER invent or guess missing values; use null when absent.
Return strictly valid JSON with this structure:
{
  "invoice": {
    "supplier_name": string|null,
    "supplier_gstin": string|null,
    "invoice_number": string|null,
    "invoice_date": "YYYY-MM-DD"|null,
    "po_number": string|null,
    "subtotal": number|null,
    "discount_amount": number|null,
    "gst_amount": number|null,
    "grand_total": number|null
  },
  "items": [
    {
      "medicine_name": string,
      "brand": string|null,
      "strength": string|null,
      "dosage_form": string|null,
      "batch_number": string|null,
      "hsn_code": string|null,
      "quantity": integer|null,
      "free_quantity": integer|null,
      "purchase_rate": number|null,
      "mrp": number|null,
      "selling_price": number|null,
      "discount_percent": number|null,
      "gst_percent": number|null,
      "mfg_date": "YYYY-MM-DD"|null,
      "expiry_date": "YYYY-MM-DD"|null,
      "confidence": number
    }
  ]
}"""


@lru_cache(maxsize=1)
def _get_rapid_ocr():
    try:
        from rapidocr_onnxruntime import RapidOCR

        return RapidOCR()
    except Exception:
        return None


def is_local_ocr_available() -> bool:
    return _get_rapid_ocr() is not None or bool(shutil.which("tesseract"))


def _group_ocr_boxes_into_lines(ocr_result: List[Any], y_threshold: float = 14.0) -> Tuple[str, Optional[float]]:
    """Group RapidOCR bounding-box detections into reading-order lines and compute mean confidence."""
    if not ocr_result:
        return "", None

    items = []
    confs: List[float] = []
    for entry in ocr_result:
        box, text, score = entry[0], str(entry[1]).strip(), float(entry[2])
        if not text:
            continue
        ys = [pt[1] for pt in box]
        xs = [pt[0] for pt in box]
        y_center = sum(ys) / len(ys)
        x_left = min(xs)
        items.append((y_center, x_left, text))
        confs.append(score)

    if not items:
        return "", None

    items.sort(key=lambda t: (t[0], t[1]))
    lines: List[List[Tuple[float, str]]] = []
    line_ys: List[float] = []

    for y_c, x_l, text in items:
        placed = False
        for idx, ref_y in enumerate(line_ys):
            if abs(y_c - ref_y) <= y_threshold:
                lines[idx].append((x_l, text))
                placed = True
                break
        if not placed:
            line_ys.append(y_c)
            lines.append([(x_l, text)])

    formatted_lines = []
    for row in lines:
        row.sort(key=lambda x: x[0])
        formatted_lines.append(" ".join(txt for _, txt in row))

    avg_conf = round(sum(confs) / len(confs), 2) if confs else None
    return "\n".join(formatted_lines), avg_conf


def _run_rapidocr_on_image(image_input: Any) -> Tuple[str, Optional[float]]:
    ocr = _get_rapid_ocr()
    if ocr is None:
        return "", None
    result, _elapse = ocr(image_input)
    if not result:
        return "", 0.0
    return _group_ocr_boxes_into_lines(result)


def _extract_pdf_text(file_path: Path) -> str:
    chunks = []
    try:
        with pdfplumber.open(file_path) as pdf:
            for page in pdf.pages:
                tables = page.extract_tables() or []
                for tbl in tables:
                    for row in tbl:
                        cleaned = [str(c).replace("\n", " ").strip() if c else "" for c in row]
                        if any(cleaned):
                            chunks.append(" | ".join(cleaned))
                txt = page.extract_text() or ""
                if txt.strip():
                    chunks.append(txt)
    except Exception:
        pass

    if not chunks:
        try:
            reader = PdfReader(str(file_path))
            for page in reader.pages:
                txt = page.extract_text() or ""
                if txt.strip():
                    chunks.append(txt)
        except Exception:
            pass
    return "\n".join(chunks).strip()


def _extract_scanned_pdf_with_rapidocr(file_path: Path) -> Tuple[str, Optional[float]]:
    try:
        import numpy as np
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(file_path))
        all_lines: List[str] = []
        confs: List[float] = []
        for i in range(min(len(pdf), 5)):
            page = pdf[i]
            bitmap = page.render(scale=2.0)
            pil_img = bitmap.to_pil()
            txt, conf = _run_rapidocr_on_image(np.array(pil_img))
            if txt:
                all_lines.append(txt)
            if conf is not None:
                confs.append(conf)
        avg = round(sum(confs) / len(confs), 2) if confs else None
        return "\n".join(all_lines), avg
    except Exception:
        return "", None


def _extract_with_gemini(
    file_path: Path, mime_type: str, text_hint: str, api_key: str, model: str
) -> Dict[str, Any]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    parts: list[Dict[str, Any]] = [{"text": AI_SYSTEM_PROMPT}]
    if text_hint:
        parts.append({"text": f"Extracted PDF text:\n{text_hint}"})
    else:
        b64 = base64.b64encode(file_path.read_bytes()).decode("ascii")
        parts.append({"inline_data": {"mime_type": mime_type, "data": b64}})

    resp = httpx.post(
        url,
        json={
            "contents": [{"parts": parts}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
        },
        timeout=45.0,
    )
    resp.raise_for_status()
    data = resp.json()
    raw_json_str = data["candidates"][0]["content"]["parts"][0]["text"]
    parsed = json.loads(raw_json_str)
    return _postprocess_ai_payload(parsed)


def _extract_with_openai_compatible(
    file_path: Path, mime_type: str, text_hint: str, api_key: str, model: str, base_url: str
) -> Dict[str, Any]:
    endpoint = (base_url.rstrip("/") if base_url else "https://api.openai.com/v1") + "/chat/completions"
    user_content: Any
    if text_hint:
        user_content = f"Extract invoice fields from:\n{text_hint}"
    else:
        b64 = base64.b64encode(file_path.read_bytes()).decode("ascii")
        user_content = [
            {"type": "text", "text": "Extract invoice fields from this supplier invoice image."},
            {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64}"}},
        ]

    resp = httpx.post(
        endpoint,
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": model or "gpt-4o-mini",
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
            "messages": [
                {"role": "system", "content": AI_SYSTEM_PROMPT},
                {"role": "user", "content": user_content},
            ],
        },
        timeout=45.0,
    )
    resp.raise_for_status()
    content = resp.json()["choices"][0]["message"]["content"]
    return _postprocess_ai_payload(json.loads(content))


def _postprocess_ai_payload(parsed: Dict[str, Any]) -> Dict[str, Any]:
    inv = parsed.get("invoice") or {}
    if inv.get("invoice_date"):
        inv["invoice_date"] = _parse_date_str(str(inv["invoice_date"])) or inv["invoice_date"]
    items = []
    for raw_it in parsed.get("items") or []:
        if raw_it.get("expiry_date"):
            raw_it["expiry_date"] = _parse_date_str(str(raw_it["expiry_date"])) or raw_it["expiry_date"]
        if raw_it.get("mfg_date"):
            raw_it["mfg_date"] = _parse_date_str(str(raw_it["mfg_date"])) or raw_it["mfg_date"]
        items.append(_normalize_item(raw_it))
    return {"invoice": inv, "items": items, "warnings": parsed.get("warnings") or []}


def run_invoice_extraction(
    file_path: Path, mime_type: str
) -> Tuple[Dict[str, Any], str, Optional[float], str]:
    """
    Returns (structured_payload, provider_used, overall_confidence, raw_text).
    Never invents missing values; uses external AI when AI_API_KEY is configured,
    local PDF text/table parsing for digital PDFs, RapidOCR (PaddleOCR ONNX) for images/scanned PDFs,
    and falls back cleanly to manual verification if no text is detected.
    """
    settings = get_settings()
    raw_text = ""
    if mime_type == "application/pdf":
        raw_text = _extract_pdf_text(file_path)

    provider = (settings.AI_PROVIDER or "auto").lower()
    api_key = (settings.AI_API_KEY or "").strip()

    # 1. Try external AI provider if API key configured
    if api_key and provider in ("auto", "gemini", "openai_compatible"):
        try:
            if provider == "openai_compatible" or (provider == "auto" and settings.AI_BASE_URL):
                result = _extract_with_openai_compatible(
                    file_path, mime_type, raw_text, api_key, settings.AI_MODEL, settings.AI_BASE_URL
                )
                return result, "ai_openai_compatible", 0.9, raw_text
            else:
                result = _extract_with_gemini(
                    file_path, mime_type, raw_text, api_key, settings.AI_MODEL or "gemini-2.5-flash"
                )
                return result, "ai_gemini", 0.9, raw_text
        except Exception as exc:
            fallback = parse_invoice_text(raw_text) if raw_text else {"invoice": {}, "items": [], "warnings": []}
            fallback.setdefault("warnings", []).append(
                f"External AI extraction failed ({type(exc).__name__}); using local fallback."
            )
            return fallback, "local_fallback", 0.5 if raw_text else 0.0, raw_text

    # 2. Local PDF text/table extraction
    if mime_type == "application/pdf" and raw_text:
        parsed = parse_invoice_text(raw_text)
        confs = [it["confidence"] for it in parsed["items"] if it.get("confidence") is not None]
        avg_conf = round(sum(confs) / len(confs), 2) if confs else 0.6
        return parsed, "pdf_local_parser", avg_conf, raw_text

    # 3. Scanned PDF via RapidOCR
    if mime_type == "application/pdf" and not raw_text:
        ocr_txt, ocr_conf = _extract_scanned_pdf_with_rapidocr(file_path)
        if ocr_txt.strip():
            parsed = parse_invoice_text(ocr_txt)
            return parsed, "rapidocr_local", ocr_conf, ocr_txt

    # 4. JPG / PNG Image via RapidOCR (PaddleOCR ONNX)
    if mime_type.startswith("image/"):
        ocr_txt, ocr_conf = _run_rapidocr_on_image(str(file_path))
        if ocr_txt.strip():
            parsed = parse_invoice_text(ocr_txt)
            if ocr_conf is not None and ocr_conf < 0.75:
                parsed.setdefault("warnings", []).append(
                    f"Low OCR confidence ({int(ocr_conf * 100)}%). Verify all quantities, rates, batches, and expiry dates carefully."
                )
            return parsed, "rapidocr_local", ocr_conf, ocr_txt

    # 5. Local Tesseract OCR fallback if installed
    if mime_type.startswith("image/") and shutil.which("tesseract"):
        try:
            import subprocess

            proc = subprocess.run(
                ["tesseract", str(file_path), "stdout", "--psm", "6"],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                raw_text = proc.stdout.strip()
                parsed = parse_invoice_text(raw_text)
                return parsed, "tesseract_local", 0.65, raw_text
        except Exception:
            pass

    # 6. Safe manual-verification fallback (never invents data)
    return (
        {
            "invoice": {
                "supplier_name": None,
                "supplier_gstin": None,
                "invoice_number": None,
                "invoice_date": None,
                "po_number": None,
                "subtotal": None,
                "discount_amount": 0.0,
                "gst_amount": None,
                "grand_total": None,
            },
            "items": [],
            "warnings": [
                "No readable text was detected by local OCR (configure AI_API_KEY in backend/.env for LLM vision extraction on complex invoices). Enter or verify items manually using the invoice preview."
            ],
        },
        "manual_verification_required",
        0.0,
        raw_text,
    )

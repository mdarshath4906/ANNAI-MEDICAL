from datetime import date, timedelta
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfWriter
from pypdf._writer import PageObject
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from tests.helpers import api_request, run_async


def _admin_token() -> str:
    res = run_async(
        api_request(
            "POST",
            "/api/v1/auth/bootstrap",
            json={
                "shop_name": "ANNAI MEDICAL",
                "full_name": "Admin",
                "username": "admin",
                "email": "admin@annaimedical.in",
                "password": "AdminPassword123",
            },
        )
    )
    return res.json()["access_token"]


def _build_pdf_with_text(lines: list[str]) -> bytes:
    writer = PdfWriter()
    page = PageObject.create_blank_page(width=612, height=792)
    font_dict = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font_dict)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
    )

    commands = ["BT", "/F1 10 Tf", "40 740 Td", "14 TL"]
    for ln in lines:
        safe = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        commands.append(f"({safe}) Tj T*")
    commands.append("ET")
    stream = DecodedStreamObject()
    stream.set_data("\n".join(commands).encode("latin-1"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    writer.add_page(page)

    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_ai_invoice_upload_matching_verification_and_confirm():
    token = _admin_token()

    # Create supplier & existing Dolo 650 mg Tablet (must NOT auto-merge with Dolo 500 mg!)
    sup = run_async(
        api_request(
            "POST",
            "/api/v1/suppliers",
            token=token,
            json={
                "company_name": "Apex Pharma Agencies",
                "gstin": "33APEXA1234B1Z9",
                "phone": "9999900000",
            },
        )
    ).json()

    dolo_650 = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={
                "name": "Dolo",
                "brand_name": "Dolo",
                "strength": "650 mg",
                "dosage_form": "Tablet",
            },
        )
    ).json()

    # Invalid spoofed file must be rejected
    bad_upload = run_async(
        api_request(
            "POST",
            "/api/v1/invoices/upload",
            token=token,
            files={"file": ("malware.pdf", b"NOT_A_PDF", "application/pdf")},
        )
    )
    assert bad_upload.status_code == 400

    exp_date = (date.today() + timedelta(days=365)).isoformat()
    pdf_bytes = _build_pdf_with_text(
        [
            "Apex Pharma Agencies",
            "GSTIN: 33APEXA1234B1Z9",
            "Invoice No: APX-2026-55",
            f"Invoice Date: {date.today().isoformat()}",
            f"Dolo | Tablet | 650 mg | B650 | {exp_date} | 3004 | 10 | 2 | 20.00 | 32.00 | 12",
            f"Dolo | Tablet | 500 mg | B500 | {exp_date} | 3004 | 5 | 0 | 15.00 | 25.00 | 12",
            "Grand Total: 308.00",
        ]
    )

    up_res = run_async(
        api_request(
            "POST",
            "/api/v1/invoices/upload",
            token=token,
            files={"file": ("apx_invoice.pdf", pdf_bytes, "application/pdf")},
        )
    )
    assert up_res.status_code == 201
    inv = up_res.json()
    assert inv["status"] == "pending_verification"
    assert inv["supplier_id"] == sup["id"]
    assert len(inv["items"]) == 2

    # 650 mg should match dolo_650; 500 mg MUST stay unknown (never merge different strengths!)
    assert inv["items"][0]["matched_medicine_id"] == dolo_650["id"]
    assert inv["items"][1]["matched_medicine_id"] is None
    assert inv["items"][1]["match_status"] == "unknown"

    # Verify inventory was NOT updated on upload!
    med_before = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{dolo_650['id']}", token=token)
    ).json()
    assert med_before["total_available"] == 0

    # Create Dolo 500 mg Tablet for the second row and confirm purchase
    dolo_500 = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={
                "name": "Dolo",
                "brand_name": "Dolo",
                "strength": "500 mg",
                "dosage_form": "Tablet",
            },
        )
    ).json()

    items_payload = inv["items"]
    items_payload[1]["matched_medicine_id"] = dolo_500["id"]

    confirm_res = run_async(
        api_request(
            "POST",
            f"/api/v1/invoices/{inv['id']}/confirm",
            token=token,
            json={
                "supplier_id": sup["id"],
                "invoice_number": "APX-2026-55",
                "invoice_date": date.today().isoformat(),
                "paid_amount": 0.0,
                "invoice": inv["invoice_data"],
                "items": items_payload,
            },
        )
    )
    assert confirm_res.status_code == 200

    # Now stock must reflect 10 + 2 free = 12 for Dolo 650 mg and 5 for Dolo 500 mg
    med_650_after = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{dolo_650['id']}", token=token)
    ).json()
    med_500_after = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{dolo_500['id']}", token=token)
    ).json()
    assert med_650_after["total_available"] == 12
    assert med_500_after["total_available"] == 5

    # Re-confirming same invoice must fail (409)
    reconfirm = run_async(
        api_request(
            "POST",
            f"/api/v1/invoices/{inv['id']}/confirm",
            token=token,
            json={
                "supplier_id": sup["id"],
                "invoice_number": "APX-2026-55",
                "invoice_date": date.today().isoformat(),
                "paid_amount": 0.0,
                "invoice": inv["invoice_data"],
                "items": items_payload,
            },
        )
    )
    assert reconfirm.status_code == 409


def test_space_separated_pdf_parser_and_png_manual_fallback():
    token = _admin_token()
    pdf_space = _build_pdf_with_text(
        [
            "Chennai Medical Distributors",
            "Invoice No: CMD-404",
            "Paracetamol 500mg B909 12/2027 15 12.50 12",
        ]
    )
    up_pdf = run_async(
        api_request(
            "POST",
            "/api/v1/invoices/upload",
            token=token,
            files={"file": ("cmd_space.pdf", pdf_space, "application/pdf")},
        )
    )
    assert up_pdf.status_code == 201
    data = up_pdf.json()
    assert data["ocr_provider"] == "pdf_local_parser"
    assert len(data["items"]) == 1
    assert data["items"][0]["batch_number"] == "B909"
    assert data["items"][0]["quantity"] == 15

    # Blank 1x1 valid PNG -> RapidOCR finds no text, must fall back honestly with 0 mock rows
    minimal_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`\x00\x00"
        b"\x00\x02\x00\x01\xe2!\xbc3\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    up_png = run_async(
        api_request(
            "POST",
            "/api/v1/invoices/upload",
            token=token,
            files={"file": ("blank_scan.png", minimal_png, "image/png")},
        )
    )
    assert up_png.status_code == 201
    png_data = up_png.json()
    assert png_data["ocr_provider"] == "manual_verification_required"
    assert png_data["items"] == []
    assert len(png_data["warnings"]) >= 1


def test_real_rapidocr_on_rendered_jpg_invoice():
    token = _admin_token()
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 22)
    except OSError:
        font = ImageFont.load_default()

    img = Image.new("RGB", (1200, 420), "white")
    d = ImageDraw.Draw(img)
    d.text((30, 30), "Apex Pharma Distributors", fill="black", font=font)
    d.text((30, 70), "GSTIN: 33APEXA1234B1Z9   Invoice No: JPG-701   Invoice Date: 01-12-2026", fill="black", font=font)
    d.text((30, 140), "Dolo 650mg", fill="black", font=font)
    d.text((330, 140), "B701", fill="black", font=font)
    d.text((480, 140), "12/2027", fill="black", font=font)
    d.text((640, 140), "10", fill="black", font=font)
    d.text((730, 140), "2", fill="black", font=font)
    d.text((810, 140), "25.00", fill="black", font=font)
    d.text((940, 140), "12", fill="black", font=font)
    d.text((30, 220), "Grand Total: 280.00", fill="black", font=font)

    buf = BytesIO()
    img.save(buf, format="JPEG")
    up_jpg = run_async(
        api_request(
            "POST",
            "/api/v1/invoices/upload",
            token=token,
            files={"file": ("printed_bill.jpg", buf.getvalue(), "image/jpeg")},
        )
    )
    assert up_jpg.status_code == 201
    res = up_jpg.json()
    assert res["ocr_provider"] == "rapidocr_local"
    assert res["ocr_confidence"] is not None and res["ocr_confidence"] > 0.5
    assert len(res["items"]) == 1
    row = res["items"][0]
    assert row["batch_number"] == "B701"
    assert row["quantity"] == 10
    assert row["free_quantity"] == 2
    assert row["purchase_rate"] == 25.0
    assert row["gst_percent"] == 12.0
    assert row["expiry_date"] == "2027-12-28"

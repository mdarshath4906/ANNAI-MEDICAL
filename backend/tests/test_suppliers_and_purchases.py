from datetime import date, timedelta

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


def test_supplier_manual_purchase_duplicate_guard_and_payment():
    token = _admin_token()

    sup_res = run_async(
        api_request(
            "POST",
            "/api/v1/suppliers",
            token=token,
            json={
                "company_name": "MedPlus Distributors",
                "contact_person": "Karthik",
                "phone": "9888877777",
                "gstin": "33MEDPL1234F1Z2",
            },
        )
    )
    assert sup_res.status_code == 201
    sup_id = sup_res.json()["id"]

    med_res = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={"name": "Azithral 500", "strength": "500 mg", "dosage_form": "Tablet"},
        )
    )
    med_id = med_res.json()["id"]
    exp = (date.today() + timedelta(days=400)).isoformat()

    # Manual purchase with free quantity
    pur_res = run_async(
        api_request(
            "POST",
            "/api/v1/purchases/manual",
            token=token,
            json={
                "supplier_id": sup_id,
                "invoice_number": "SUP-INV-100",
                "invoice_date": date.today().isoformat(),
                "paid_amount": 500.0,
                "items": [
                    {
                        "medicine_id": med_id,
                        "batch_number": "AZ-99",
                        "expiry_date": exp,
                        "quantity": 10,
                        "free_quantity": 2,
                        "purchase_rate": 100.0,
                        "selling_price": 135.0,
                        "gst_percent": 12.0,
                    }
                ],
            },
        )
    )
    assert pur_res.status_code == 201
    # 10 * 100 * 1.12 = 1120.00
    assert pur_res.json()["grand_total"] == 1120.0

    # Verify batch has 10 + 2 free = 12 units
    med_after = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{med_id}", token=token)
    ).json()
    assert med_after["total_available"] == 12

    # Duplicate invoice for same supplier must fail with 409
    dup_res = run_async(
        api_request(
            "POST",
            "/api/v1/purchases/manual",
            token=token,
            json={
                "supplier_id": sup_id,
                "invoice_number": "SUP-INV-100",
                "invoice_date": date.today().isoformat(),
                "items": [
                    {
                        "medicine_id": med_id,
                        "batch_number": "AZ-100",
                        "expiry_date": exp,
                        "quantity": 5,
                        "purchase_rate": 100.0,
                        "selling_price": 135.0,
                    }
                ],
            },
        )
    )
    assert dup_res.status_code == 409

    # Supplier balance should be 1120 - 500 = 620; pay remaining 620
    ledger = run_async(api_request("GET", f"/api/v1/suppliers/{sup_id}/ledger", token=token)).json()
    assert ledger["supplier"]["outstanding_balance"] == 620.0

    pay_res = run_async(
        api_request(
            "POST",
            f"/api/v1/suppliers/{sup_id}/payments",
            token=token,
            json={"amount": 620.0, "payment_method": "upi", "reference_number": "UPI-888"},
        )
    )
    assert pay_res.status_code == 200
    assert pay_res.json()["outstanding_balance"] == 0.0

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
    assert res.status_code == 201
    return res.json()["access_token"]


def test_medicine_batches_barcode_and_stock_adjustment():
    token = _admin_token()
    future_1 = (date.today() + timedelta(days=365)).isoformat()
    future_2 = (date.today() + timedelta(days=540)).isoformat()

    # Create medicine with initial batch
    create_res = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={
                "name": "Dolo 650",
                "brand_name": "Dolo",
                "generic_name": "Paracetamol",
                "category": "Analgesic",
                "manufacturer": "Micro Labs",
                "strength": "650 mg",
                "dosage_form": "Tablet",
                "barcode": "8901234567890",
                "default_gst_percent": 12,
                "min_stock_level": 20,
                "initial_batch": {
                    "batch_number": "DL-101",
                    "expiry_date": future_1,
                    "purchase_price": 20.0,
                    "mrp": 32.0,
                    "selling_price": 30.0,
                    "quantity_received": 15,
                },
            },
        )
    )
    assert create_res.status_code == 201
    med = create_res.json()
    med_id = med["id"]
    batch_1_id = med["batches"][0]["id"]
    assert med["total_available"] == 15
    assert med["is_low_stock"] is True

    # Add second batch with different expiry -> must remain separate
    b2_res = run_async(
        api_request(
            "POST",
            f"/api/v1/inventory/medicines/{med_id}/batches",
            token=token,
            json={
                "batch_number": "DL-102",
                "expiry_date": future_2,
                "purchase_price": 21.0,
                "mrp": 33.0,
                "selling_price": 31.0,
                "quantity_received": 25,
            },
        )
    )
    assert b2_res.status_code == 201

    # Barcode lookup
    bc_res = run_async(api_request("GET", "/api/v1/inventory/barcode/8901234567890", token=token))
    assert bc_res.status_code == 200
    bc_med = bc_res.json()
    assert bc_med["batch_count"] == 2
    assert bc_med["total_available"] == 40
    assert bc_med["is_low_stock"] is False

    # Stock adjustment: cannot deduct more than batch stock
    bad_adj = run_async(
        api_request(
            "POST",
            f"/api/v1/inventory/batches/{batch_1_id}/adjust",
            token=token,
            json={"direction": "out", "quantity": 99, "reason": "Test over-deduction"},
        )
    )
    assert bad_adj.status_code == 400

    # Valid deduction
    ok_adj = run_async(
        api_request(
            "POST",
            f"/api/v1/inventory/batches/{batch_1_id}/adjust",
            token=token,
            json={"direction": "out", "quantity": 5, "reason": "Damaged strip"},
        )
    )
    assert ok_adj.status_code == 200
    assert ok_adj.json()["quantity_available"] == 10

    # Verify stock movements
    mv_res = run_async(api_request("GET", f"/api/v1/inventory/movements?medicine_id={med_id}", token=token))
    assert mv_res.status_code == 200
    assert len(mv_res.json()["items"]) == 3

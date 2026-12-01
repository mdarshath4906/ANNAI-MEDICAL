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


def test_pos_blocks_expired_and_overstock_deducts_once_and_supports_returns():
    token = _admin_token()
    expired_dt = (date.today() - timedelta(days=5)).isoformat()
    valid_dt = (date.today() + timedelta(days=180)).isoformat()

    med = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={
                "name": "Metformin",
                "strength": "500 mg",
                "dosage_form": "Tablet",
                "initial_batch": {
                    "batch_number": "MET-EXP",
                    "expiry_date": expired_dt,
                    "purchase_price": 10.0,
                    "selling_price": 18.0,
                    "quantity_received": 50,
                },
            },
        )
    ).json()
    med_id = med["id"]
    exp_batch_id = med["batches"][0]["id"]

    valid_batch = run_async(
        api_request(
            "POST",
            f"/api/v1/inventory/medicines/{med_id}/batches",
            token=token,
            json={
                "batch_number": "MET-OK",
                "expiry_date": valid_dt,
                "purchase_price": 12.0,
                "selling_price": 20.0,
                "gst_percent": 12.0,
                "quantity_received": 10,
            },
        )
    ).json()
    ok_batch_id = valid_batch["id"]

    # POS search must exclude expired batch
    pos_search = run_async(api_request("GET", "/api/v1/sales/pos-search?q=Metformin", token=token)).json()
    assert len(pos_search["items"]) == 1
    assert pos_search["items"][0]["batch_id"] == ok_batch_id

    # Attempting to bill expired batch must fail (400)
    bad_exp = run_async(
        api_request(
            "POST",
            "/api/v1/sales",
            token=token,
            json={"items": [{"batch_id": exp_batch_id, "quantity": 1}]},
        )
    )
    assert bad_exp.status_code == 400

    # Attempting to bill beyond available stock (10) must fail (400)
    bad_qty = run_async(
        api_request(
            "POST",
            "/api/v1/sales",
            token=token,
            json={"items": [{"batch_id": ok_batch_id, "quantity": 11}]},
        )
    )
    assert bad_qty.status_code == 400

    # Valid sale of 4 units (4 * 20 * 1.12 = 89.60)
    sale_res = run_async(
        api_request(
            "POST",
            "/api/v1/sales",
            token=token,
            json={
                "customer_name": "Ramesh",
                "customer_phone": "9123456789",
                "payment_method": "upi",
                "payment_reference": "UPI-123",
                "items": [{"batch_id": ok_batch_id, "quantity": 4}],
            },
        )
    )
    assert sale_res.status_code == 201
    sale = sale_res.json()
    assert sale["grand_total"] == 89.6
    sale_item_id = sale["items"][0]["id"]

    # Stock must be 10 - 4 = 6
    med_after = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{med_id}", token=token)
    ).json()
    assert med_after["total_available"] == 6

    # Return 2 units -> stock restored to 8
    ret_res = run_async(
        api_request(
            "POST",
            f"/api/v1/sales/{sale['id']}/return",
            token=token,
            json={
                "refund_method": "cash",
                "reason": "Doctor changed dosage",
                "items": [{"sale_item_id": sale_item_id, "quantity": 2}],
            },
        )
    )
    assert ret_res.status_code == 200
    assert ret_res.json()["status"] == "partially_returned"

    med_restored = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{med_id}", token=token)
    ).json()
    assert med_restored["total_available"] == 8

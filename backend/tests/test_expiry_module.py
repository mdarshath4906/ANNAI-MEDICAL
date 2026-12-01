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


def test_expiry_tracking_warning_config_and_disposal():
    token = _admin_token()
    expired_date = (date.today() - timedelta(days=10)).isoformat()
    near_date = (date.today() + timedelta(days=30)).isoformat()

    med_res = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={
                "name": "Amoxicillin",
                "strength": "500 mg",
                "dosage_form": "Capsule",
                "initial_batch": {
                    "batch_number": "EXP-01",
                    "expiry_date": expired_date,
                    "purchase_price": 40.0,
                    "selling_price": 55.0,
                    "quantity_received": 10,
                },
            },
        )
    )
    assert med_res.status_code == 201
    med_id = med_res.json()["id"]
    exp_batch_id = med_res.json()["batches"][0]["id"]

    # Add near-expiry batch
    run_async(
        api_request(
            "POST",
            f"/api/v1/inventory/medicines/{med_id}/batches",
            token=token,
            json={
                "batch_number": "NEAR-02",
                "expiry_date": near_date,
                "purchase_price": 42.0,
                "selling_price": 58.0,
                "quantity_received": 12,
            },
        )
    )

    ov = run_async(api_request("GET", "/api/v1/expiry/overview", token=token)).json()
    assert ov["summary"]["expired_count"] == 1
    assert ov["summary"]["near_expiry_count"] == 1

    # Dispose expired batch
    act = run_async(
        api_request(
            "POST",
            f"/api/v1/expiry/batches/{exp_batch_id}/action",
            token=token,
            json={"action_type": "disposed", "quantity": 10, "notes": "Destroyed safely"},
        )
    )
    assert act.status_code == 200
    assert act.json()["remaining_quantity"] == 0

    hist = run_async(api_request("GET", "/api/v1/expiry/history", token=token))
    assert hist.status_code == 200
    assert len(hist.json()["items"]) == 1

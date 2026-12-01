from tests.helpers import api_request, run_async


def _bootstrap_admin():
    res = run_async(
        api_request(
            "POST",
            "/api/v1/auth/bootstrap",
            json={
                "shop_name": "ANNAI MEDICAL",
                "full_name": "Admin User",
                "username": "admin",
                "email": "admin@annaimedical.in",
                "password": "AdminPassword123",
            },
        )
    )
    assert res.status_code == 201
    return res.json()["access_token"]


def test_pharmacy_profile_staff_rbac_and_audit():
    admin_token = _bootstrap_admin()

    # Update pharmacy profile
    prof_res = run_async(
        api_request(
            "PUT",
            "/api/v1/pharmacy/profile",
            token=admin_token,
            json={
                "shop_name": "ANNAI MEDICAL",
                "tagline": "24x7 Care",
                "address": "12 Gandhi Road",
                "city": "Chennai",
                "state": "Tamil Nadu",
                "pincode": "600001",
                "phone": "9876543210",
                "email": "care@annaimedical.in",
                "gstin": "33ABCDE1234F1Z5",
                "dl_number_1": "TN-20B-1001",
                "dl_number_2": "TN-21B-1002",
                "invoice_prefix": "AM",
                "invoice_footer": "Get well soon",
                "default_gst_percent": 12.0,
                "expiry_warning_days": 60,
                "low_stock_alert_enabled": True,
                "expiry_alert_enabled": True,
            },
        )
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["gstin"] == "33ABCDE1234F1Z5"
    assert prof_res.json()["expiry_warning_days"] == 60

    # List roles & create pharmacist + staff
    roles = run_async(api_request("GET", "/api/v1/pharmacy/roles", token=admin_token)).json()
    role_map = {r["name"]: r["id"] for r in roles}

    ph_res = run_async(
        api_request(
            "POST",
            "/api/v1/pharmacy/staff",
            token=admin_token,
            json={
                "full_name": "Priya Pharmacist",
                "username": "priya_rx",
                "email": "priya@annaimedical.in",
                "phone": "9000011111",
                "role_id": role_map["pharmacist"],
                "password": "PharmPassword123",
            },
        )
    )
    assert ph_res.status_code == 201
    ph_id = ph_res.json()["id"]

    # Pharmacist logs in and cannot access staff.manage
    ph_login = run_async(
        api_request(
            "POST",
            "/api/v1/auth/login",
            json={"username_or_email": "priya_rx", "password": "PharmPassword123"},
        )
    )
    assert ph_login.status_code == 200
    ph_token = ph_login.json()["access_token"]

    forbidden = run_async(
        api_request("GET", "/api/v1/pharmacy/staff", token=ph_token)
    )
    assert forbidden.status_code == 403

    # Admin deactivates pharmacist -> login fails with 403
    deact = run_async(
        api_request(
            "PUT",
            f"/api/v1/pharmacy/staff/{ph_id}",
            token=admin_token,
            json={"is_active": False},
        )
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False

    blocked_login = run_async(
        api_request(
            "POST",
            "/api/v1/auth/login",
            json={"username_or_email": "priya_rx", "password": "PharmPassword123"},
        )
    )
    assert blocked_login.status_code == 403

    # Audit logs recorded
    audits = run_async(api_request("GET", "/api/v1/pharmacy/audit-logs", token=admin_token))
    assert audits.status_code == 200
    actions = {item["action"] for item in audits.json()["items"]}
    assert {"pharmacy.profile_updated", "staff.created", "staff.updated"}.issubset(actions)

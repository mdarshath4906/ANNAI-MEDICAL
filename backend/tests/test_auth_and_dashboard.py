from tests.helpers import api_request, run_async


def test_bootstrap_login_me_and_dashboard():
    # 1. Initially needs setup
    res = run_async(api_request("GET", "/api/v1/auth/bootstrap-status"))
    assert res.status_code == 200
    assert res.json()["needs_setup"] is True

    # 2. Unauthorized dashboard access rejected
    res = run_async(api_request("GET", "/api/v1/dashboard/summary"))
    assert res.status_code == 401

    # 3. Bootstrap admin
    res = run_async(
        api_request(
            "POST",
            "/api/v1/auth/bootstrap",
            json={
                "shop_name": "ANNAI MEDICAL",
                "full_name": "Selvam Admin",
                "username": "admin",
                "email": "admin@annaimedical.in",
                "phone": "9876543210",
                "password": "StrongPassword123",
            },
        )
    )
    assert res.status_code == 201
    token = res.json()["access_token"]
    assert res.json()["user"]["role_name"] == "admin"

    # 4. Second bootstrap must fail with 409
    res2 = run_async(
        api_request(
            "POST",
            "/api/v1/auth/bootstrap",
            json={
                "shop_name": "ANNAI MEDICAL",
                "full_name": "Hacker",
                "username": "hacker",
                "email": "hacker@example.com",
                "password": "StrongPassword123",
            },
        )
    )
    assert res2.status_code == 409

    # 5. Bootstrap status is now false
    status_res = run_async(api_request("GET", "/api/v1/auth/bootstrap-status"))
    assert status_res.json()["needs_setup"] is False

    # 6. Login works with username or email
    login_res = run_async(
        api_request(
            "POST",
            "/api/v1/auth/login",
            json={"username_or_email": "admin", "password": "StrongPassword123"},
        )
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]

    # 7. Wrong password rejected
    bad_login = run_async(
        api_request(
            "POST",
            "/api/v1/auth/login",
            json={"username_or_email": "admin", "password": "WrongPassword"},
        )
    )
    assert bad_login.status_code == 401

    # 8. Dashboard summary, notifications, and search work with token
    dash_res = run_async(api_request("GET", "/api/v1/dashboard/summary", token=token))
    assert dash_res.status_code == 200
    dash = dash_res.json()
    assert dash["kpis"]["total_medicines"] == 0
    assert len(dash["sales_overview"]) == 14
    assert len(dash["monthly_revenue"]) == 6

    notif_res = run_async(api_request("GET", "/api/v1/dashboard/notifications", token=token))
    assert notif_res.status_code == 200

    search_res = run_async(api_request("GET", "/api/v1/dashboard/search?q=para", token=token))
    assert search_res.status_code == 200
    assert search_res.json()["items"] == []

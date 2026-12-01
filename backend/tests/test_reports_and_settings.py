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


def test_all_ten_reports_csv_and_settings():
    token = _admin_token()

    # Seed minimal supplier, medicine, purchase, and sale
    sup = run_async(
        api_request(
            "POST",
            "/api/v1/suppliers",
            token=token,
            json={"company_name": "Apollo Wholesale", "gstin": "33APOLO1234A1Z1"},
        )
    ).json()

    med = run_async(
        api_request(
            "POST",
            "/api/v1/inventory/medicines",
            token=token,
            json={"name": "Paracetamol", "strength": "500 mg", "min_stock_level": 15},
        )
    ).json()

    exp = (date.today() + timedelta(days=45)).isoformat()
    run_async(
        api_request(
            "POST",
            "/api/v1/purchases/manual",
            token=token,
            json={
                "supplier_id": sup["id"],
                "invoice_number": "INV-RPT-1",
                "invoice_date": date.today().isoformat(),
                "items": [
                    {
                        "medicine_id": med["id"],
                        "batch_number": "P500-1",
                        "expiry_date": exp,
                        "quantity": 10,
                        "purchase_rate": 10.0,
                        "selling_price": 20.0,
                        "gst_percent": 12.0,
                    }
                ],
            },
        )
    )

    med_detail = run_async(
        api_request("GET", f"/api/v1/inventory/medicines/{med['id']}", token=token)
    ).json()
    batch_id = med_detail["batches"][0]["id"]

    run_async(
        api_request(
            "POST",
            "/api/v1/sales",
            token=token,
            json={"items": [{"batch_id": batch_id, "quantity": 2}]},
        )
    )

    report_types = [
        "daily_sales",
        "weekly_sales",
        "monthly_sales",
        "profit_loss",
        "stock_valuation",
        "low_stock",
        "expiry",
        "supplier_purchase",
        "purchase_history",
        "gst_summary",
    ]
    for rt in report_types:
        r = run_async(api_request("GET", f"/api/v1/reports/{rt}", token=token))
        assert r.status_code == 200, f"Report {rt} failed: {r.text}"
        body = r.json()
        assert "columns" in body and "rows" in body

    csv_res = run_async(api_request("GET", "/api/v1/reports/gst_summary/export-csv", token=token))
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers.get("content-type", "")
    assert "Output GST" in csv_res.text

    sys_res = run_async(api_request("GET", "/api/v1/settings/system-info", token=token))
    assert sys_res.status_code == 200
    assert "ai_provider" in sys_res.json()

    # Verify sales return adjusts daily_sales, profit_loss, and gst_summary net amounts
    sales_list = run_async(api_request("GET", "/api/v1/sales", token=token)).json()["items"]
    sale_id = sales_list[0]["id"]
    sale_detail = run_async(api_request("GET", f"/api/v1/sales/{sale_id}", token=token)).json()
    sale_item_id = sale_detail["items"][0]["id"]
    # Original sale: 2 * 20 * 1.12 = 44.80; return 1 unit -> net should be 22.40
    ret = run_async(
        api_request(
            "POST",
            f"/api/v1/sales/{sale_id}/return",
            token=token,
            json={"refund_method": "cash", "reason": "Test return", "items": [{"sale_item_id": sale_item_id, "quantity": 1}]},
        )
    )
    assert ret.status_code == 200

    daily = run_async(api_request("GET", "/api/v1/reports/daily_sales", token=token)).json()
    assert daily["summary"]["total_revenue"] == 22.4
    pnl = run_async(api_request("GET", "/api/v1/reports/profit_loss", token=token)).json()
    assert pnl["summary"]["net_revenue"] == 20.0
    assert pnl["summary"]["total_cogs"] == 10.0
    assert pnl["summary"]["gross_profit"] == 10.0

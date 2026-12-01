from sqlalchemy import inspect, select

from app.models import Permission, Pharmacy, Role
from tests.helpers import TestingSessionLocal, api_request, run_async, test_engine


def test_health_endpoint_and_schema():
    res = run_async(api_request("GET", "/api/v1/health"))
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["app"] == "ANNAI MEDICAL"
    assert body["database"] == "connected"

    with test_engine.connect() as conn:
        tables = set(inspect(conn).get_table_names())
    expected_tables = {
        "roles",
        "permissions",
        "role_permissions",
        "users",
        "pharmacy",
        "medicines",
        "medicine_batches",
        "suppliers",
        "purchase_orders",
        "purchase_order_items",
        "supplier_invoices",
        "invoice_extraction_results",
        "purchases",
        "purchase_items",
        "customers",
        "sales",
        "sale_items",
        "sale_returns",
        "sale_return_items",
        "payments",
        "stock_movements",
        "expiry_records",
        "audit_logs",
    }
    assert expected_tables.issubset(tables)

    with TestingSessionLocal() as db:
        roles = {r.name for r in db.scalars(select(Role)).all()}
        assert {"admin", "pharmacist", "staff"}.issubset(roles)
        perms = db.scalars(select(Permission)).all()
        assert len(perms) >= 15
        pharmacy = db.scalar(select(Pharmacy).limit(1))
        assert pharmacy is not None
        assert pharmacy.shop_name == "ANNAI MEDICAL"

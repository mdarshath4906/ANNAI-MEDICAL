"""
Isolated Demo Mode Seeder for ANNAI MEDICAL.
Only run explicitly (`python scripts/seed_demo.py`) in a demo/staging environment.
Never mixes with live data automatically; all seeded records are tagged `is_demo=True`.
"""
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select  # noqa: E402

from app.core.security import hash_password  # noqa: E402
from app.db.init_db import init_db  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    Medicine,
    MedicineBatch,
    Pharmacy,
    Role,
    Sale,
    SaleItem,
    StockMovement,
    Supplier,
    User,
)


def seed_demo() -> None:
    with SessionLocal() as db:
        init_db(db)

        existing_demo = db.scalar(select(Medicine).where(Medicine.is_demo.is_(True)).limit(1))
        if existing_demo:
            print("Demo records already exist. Skipping duplicate seed.")
            return

        admin_role = db.scalar(select(Role).where(Role.name == "admin"))
        if db.scalar(select(User).limit(1)) is None and admin_role:
            db.add(
                User(
                    full_name="Demo Pharmacist Admin",
                    username="demo_admin",
                    email="demo@annaimedical.in",
                    hashed_password=hash_password("DemoPass#2026"),
                    role_id=admin_role.id,
                    is_active=True,
                    is_demo=True,
                )
            )
            db.flush()

        pharmacy = db.scalar(select(Pharmacy).limit(1))
        if pharmacy:
            pharmacy.gstin = pharmacy.gstin or "33DEMO0000A1Z5"
            pharmacy.city = pharmacy.city or "Chennai"
            pharmacy.phone = pharmacy.phone or "9876543210"

        sup = Supplier(
            company_name="Sri Murugan Pharma Distributors (DEMO)",
            contact_person="Arun Kumar",
            phone="9840012345",
            email="orders@srimuruganpharma.in",
            address="45 Anna Salai, Chennai",
            gstin="33DEMOS1234B1Z2",
            outstanding_balance=4200.0,
            is_demo=True,
        )
        db.add(sup)
        db.flush()

        today = date.today()
        meds_spec = [
            ("Dolo 650", "Dolo", "Paracetamol", "Analgesic", "Micro Labs", "650 mg", "Tablet", "8901100001", 25, "DL-650A", today + timedelta(days=360), 18.0, 30.0, 40),
            ("Augmentin 625 Duo", "Augmentin", "Amoxicillin + Clavulanic Acid", "Antibiotic", "GSK", "625 mg", "Tablet", "8901100002", 15, "AUG-22", today + timedelta(days=45), 140.0, 210.0, 12),
            ("Pan 40", "Pan", "Pantoprazole", "Gastro", "Alkem", "40 mg", "Tablet", "8901100003", 20, "PN-409", today + timedelta(days=270), 95.0, 155.0, 35),
            ("Benadryl Cough Formula", "Benadryl", "Diphenhydramine", "Respiratory", "Johnson & Johnson", "150 ml", "Syrup", "8901100004", 10, "BN-01", today - timedelta(days=15), 85.0, 128.0, 5),
        ]

        created_batches = []
        for name, brand, gen, cat, mfg, strg, form, bc, min_lvl, bno, exp, p_price, s_price, qty in meds_spec:
            med = Medicine(
                name=name,
                brand_name=brand,
                generic_name=gen,
                category=cat,
                manufacturer=mfg,
                strength=strg,
                dosage_form=form,
                hsn_code="3004",
                barcode=bc,
                min_stock_level=min_lvl,
                is_demo=True,
            )
            db.add(med)
            db.flush()

            batch = MedicineBatch(
                medicine_id=med.id,
                supplier_id=sup.id,
                batch_number=bno,
                expiry_date=exp,
                purchase_price=p_price,
                mrp=s_price,
                selling_price=s_price,
                gst_percent=12.0,
                quantity_received=qty,
                quantity_available=qty,
                status="expired" if exp < today else "active",
                is_demo=True,
            )
            db.add(batch)
            db.flush()
            created_batches.append((med, batch))

            db.add(
                StockMovement(
                    medicine_id=med.id,
                    batch_id=batch.id,
                    movement_type="adjustment_in",
                    quantity_change=qty,
                    balance_after=qty,
                    reason="Demo initial stock",
                    is_demo=True,
                )
            )

        # Sample sale on first valid batch
        med0, batch0 = created_batches[0]
        sale = Sale(
            invoice_number="DEMO-INV-0001",
            customer_name="Walk-in Demo Customer",
            subtotal=60.0,
            discount_percent=0.0,
            discount_amount=0.0,
            gst_amount=7.2,
            grand_total=67.2,
            payment_method="upi",
            amount_paid=67.2,
            change_given=0.0,
            status="completed",
            is_demo=True,
            created_at=datetime.now(timezone.utc),
        )
        db.add(sale)
        db.flush()
        db.add(
            SaleItem(
                sale_id=sale.id,
                medicine_id=med0.id,
                batch_id=batch0.id,
                quantity=2,
                unit_price=30.0,
                purchase_price_snapshot=18.0,
                gst_percent=12.0,
                gst_amount=7.2,
                line_total=67.2,
            )
        )
        batch0.quantity_available -= 2

        db.commit()
        print("Demo data seeded successfully (demo_admin / DemoPass#2026).")


if __name__ == "__main__":
    seed_demo()

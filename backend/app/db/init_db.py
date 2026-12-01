from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.base import Base
from app.db.session import engine
from app.models import (  # noqa: F401
    Permission,
    Pharmacy,
    Role,
    RolePermission,
)

DEFAULT_PERMISSIONS = [
    ("pharmacy.view", "View Pharmacy Profile", "pharmacy"),
    ("pharmacy.manage", "Manage Pharmacy Profile & Settings", "pharmacy"),
    ("staff.view", "View Staff Members", "staff"),
    ("staff.manage", "Manage Staff & Roles", "staff"),
    ("inventory.view", "View Medicine Inventory", "inventory"),
    ("inventory.manage", "Add/Edit Medicines & Adjust Stock", "inventory"),
    ("expiry.view", "View Expiry Alerts & History", "expiry"),
    ("expiry.manage", "Manage Expired Stock & Returns", "expiry"),
    ("pos.sell", "Create Sales & Billing Invoices", "billing"),
    ("pos.return", "Process Sales Returns", "billing"),
    ("suppliers.view", "View Suppliers", "suppliers"),
    ("suppliers.manage", "Manage Suppliers & Payments", "suppliers"),
    ("purchases.view", "View Purchases & Orders", "purchases"),
    ("purchases.manage", "Create Purchase Orders & Purchases", "purchases"),
    ("invoices.upload", "Upload Supplier Invoices", "invoices"),
    ("invoices.verify", "Verify & Confirm Supplier Invoices", "invoices"),
    ("reports.view", "View & Export Reports", "reports"),
    ("settings.manage", "Manage System & Business Settings", "settings"),
    ("audit.view", "View Audit Logs", "audit"),
]

ROLE_PERMISSION_MAP = {
    "admin": [code for code, _, _ in DEFAULT_PERMISSIONS],
    "pharmacist": [
        "pharmacy.view",
        "inventory.view",
        "inventory.manage",
        "expiry.view",
        "expiry.manage",
        "pos.sell",
        "pos.return",
        "suppliers.view",
        "suppliers.manage",
        "purchases.view",
        "purchases.manage",
        "invoices.upload",
        "invoices.verify",
        "reports.view",
    ],
    "staff": [
        "pharmacy.view",
        "inventory.view",
        "expiry.view",
        "pos.sell",
        "suppliers.view",
        "purchases.view",
        "invoices.upload",
    ],
}

ROLE_DESCRIPTIONS = {
    "admin": "Full pharmacy, staff, financial, inventory, and system control",
    "pharmacist": "Inventory, expiry, purchasing, invoice verification, billing, and reports",
    "staff": "Front-desk billing, inventory lookup, and invoice upload",
}


def init_db(db: Session) -> None:
    """Create tables if needed and seed baseline roles, permissions, and pharmacy profile."""
    Base.metadata.create_all(bind=engine)
    settings = get_settings()

    # Seed permissions
    existing_perms = {
        p.code: p for p in db.scalars(select(Permission)).all()
    }
    for code, name, module in DEFAULT_PERMISSIONS:
        if code not in existing_perms:
            perm = Permission(code=code, name=name, module=module)
            db.add(perm)
            db.flush()
            existing_perms[code] = perm

    # Seed roles and role_permissions
    existing_roles = {r.name: r for r in db.scalars(select(Role)).all()}
    for role_name, perm_codes in ROLE_PERMISSION_MAP.items():
        role = existing_roles.get(role_name)
        if role is None:
            role = Role(
                name=role_name,
                description=ROLE_DESCRIPTIONS.get(role_name, ""),
                is_system=True,
            )
            db.add(role)
            db.flush()
            existing_roles[role_name] = role

        current_perm_ids = {
            rp.permission_id
            for rp in db.scalars(
                select(RolePermission).where(RolePermission.role_id == role.id)
            ).all()
        }
        for code in perm_codes:
            perm = existing_perms[code]
            if perm.id not in current_perm_ids:
                db.add(RolePermission(role_id=role.id, permission_id=perm.id))

    # Ensure default pharmacy record exists
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    if pharmacy is None:
        db.add(
            Pharmacy(
                shop_name=settings.APP_NAME,
                default_gst_percent=settings.DEFAULT_GST_PERCENT,
                expiry_warning_days=settings.DEFAULT_EXPIRY_WARNING_DAYS,
            )
        )

    db.commit()

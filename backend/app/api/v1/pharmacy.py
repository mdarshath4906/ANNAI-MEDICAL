from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user, require_permissions
from app.core.security import hash_password
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.auth import Permission, Role, RolePermission, User
from app.models.pharmacy import Pharmacy
from app.schemas.pharmacy import (
    PermissionOut,
    PharmacyProfileOut,
    PharmacyProfileUpdate,
    RoleOut,
    RolePermissionsUpdate,
    StaffCreate,
    StaffOut,
    StaffUpdate,
)
from app.utils.audit import log_audit

router = APIRouter(prefix="/pharmacy", tags=["Pharmacy Management"])


def _staff_to_out(u: User) -> StaffOut:
    return StaffOut(
        id=u.id,
        full_name=u.full_name,
        username=u.username,
        email=u.email,
        phone=u.phone,
        role_id=u.role_id,
        role_name=u.role.name if u.role else "staff",
        is_active=u.is_active,
        last_login_at=u.last_login_at,
        created_at=u.created_at,
    )


@router.get("/profile", response_model=PharmacyProfileOut)
def get_pharmacy_profile(
    _current_user: User = Depends(require_permissions("pharmacy.view")),
    db: Session = Depends(get_db),
):
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    if pharmacy is None:
        pharmacy = Pharmacy(shop_name="ANNAI MEDICAL")
        db.add(pharmacy)
        db.commit()
        db.refresh(pharmacy)
    return pharmacy


@router.put("/profile", response_model=PharmacyProfileOut)
def update_pharmacy_profile(
    payload: PharmacyProfileUpdate,
    request: Request,
    current_user: User = Depends(require_permissions("pharmacy.manage")),
    db: Session = Depends(get_db),
):
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    if pharmacy is None:
        pharmacy = Pharmacy()
        db.add(pharmacy)

    for field, value in payload.model_dump().items():
        setattr(pharmacy, field, value.strip() if isinstance(value, str) else value)

    log_audit(
        db,
        user=current_user,
        action="pharmacy.profile_updated",
        entity_type="pharmacy",
        entity_id=pharmacy.id,
        details={"shop_name": pharmacy.shop_name, "gstin": pharmacy.gstin},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(pharmacy)
    return pharmacy


@router.get("/staff", response_model=list[StaffOut])
def list_staff(
    search: str | None = Query(default=None),
    role: str | None = Query(default=None),
    active_only: bool = Query(default=False),
    _current_user: User = Depends(require_permissions("staff.view")),
    db: Session = Depends(get_db),
):
    stmt = select(User).options(joinedload(User.role)).order_by(User.created_at.desc())
    if search and search.strip():
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                User.full_name.ilike(term),
                User.username.ilike(term),
                User.email.ilike(term),
            )
        )
    if active_only:
        stmt = stmt.where(User.is_active.is_(True))
    users = db.scalars(stmt).all()
    if role and role.strip():
        users = [u for u in users if u.role and u.role.name == role.strip().lower()]
    return [_staff_to_out(u) for u in users]


@router.post("/staff", response_model=StaffOut, status_code=status.HTTP_201_CREATED)
def create_staff(
    payload: StaffCreate,
    request: Request,
    current_user: User = Depends(require_permissions("staff.manage")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, payload.role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Selected role not found")

    uname = payload.username.strip().lower()
    email = payload.email.strip().lower()
    existing = db.scalar(
        select(User).where(
            or_(func.lower(User.username) == uname, func.lower(User.email) == email)
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A staff account with this username or email already exists",
        )

    staff = User(
        full_name=payload.full_name.strip(),
        username=uname,
        email=email,
        phone=payload.phone.strip() if payload.phone else None,
        hashed_password=hash_password(payload.password),
        role_id=role.id,
        is_active=True,
    )
    db.add(staff)
    db.flush()

    log_audit(
        db,
        user=current_user,
        action="staff.created",
        entity_type="user",
        entity_id=staff.id,
        details={"username": staff.username, "role": role.name},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    staff = db.scalar(select(User).options(joinedload(User.role)).where(User.id == staff.id))
    return _staff_to_out(staff)


@router.put("/staff/{staff_id}", response_model=StaffOut)
def update_staff(
    staff_id: int,
    payload: StaffUpdate,
    request: Request,
    current_user: User = Depends(require_permissions("staff.manage")),
    db: Session = Depends(get_db),
):
    staff = db.scalar(select(User).options(joinedload(User.role)).where(User.id == staff_id))
    if staff is None:
        raise HTTPException(status_code=404, detail="Staff member not found")

    if payload.is_active is False and staff.id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate your own active admin account",
        )

    if payload.email is not None:
        new_email = payload.email.strip().lower()
        dup = db.scalar(
            select(User).where(func.lower(User.email) == new_email, User.id != staff.id)
        )
        if dup:
            raise HTTPException(status_code=409, detail="Email is already used by another user")
        staff.email = new_email

    if payload.full_name is not None:
        staff.full_name = payload.full_name.strip()
    if payload.phone is not None:
        staff.phone = payload.phone.strip() or None
    if payload.role_id is not None:
        role = db.get(Role, payload.role_id)
        if role is None:
            raise HTTPException(status_code=404, detail="Role not found")
        if staff.id == current_user.id and role.name != "admin":
            raise HTTPException(
                status_code=400, detail="You cannot demote your own admin role"
            )
        staff.role_id = role.id
    if payload.is_active is not None:
        staff.is_active = payload.is_active
    if payload.new_password:
        staff.hashed_password = hash_password(payload.new_password)

    log_audit(
        db,
        user=current_user,
        action="staff.updated",
        entity_type="user",
        entity_id=staff.id,
        details={"is_active": staff.is_active, "role_id": staff.role_id},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    staff = db.scalar(select(User).options(joinedload(User.role)).where(User.id == staff.id))
    return _staff_to_out(staff)


@router.get("/permissions", response_model=list[PermissionOut])
def list_permissions(
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return db.scalars(select(Permission).order_by(Permission.module, Permission.code)).all()


@router.get("/roles", response_model=list[RoleOut])
def list_roles(
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    roles = db.scalars(
        select(Role)
        .options(joinedload(Role.role_permissions).joinedload(RolePermission.permission))
        .order_by(Role.id)
    ).unique().all()
    return [
        RoleOut(
            id=r.id,
            name=r.name,
            description=r.description,
            is_system=r.is_system,
            permission_codes=sorted(
                rp.permission.code for rp in r.role_permissions if rp.permission
            ),
        )
        for r in roles
    ]


@router.put("/roles/{role_id}/permissions", response_model=RoleOut)
def update_role_permissions(
    role_id: int,
    payload: RolePermissionsUpdate,
    request: Request,
    current_user: User = Depends(require_permissions("staff.manage")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    if role.name == "admin":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Admin role retains full system permissions and cannot be restricted",
        )

    perms = db.scalars(
        select(Permission).where(Permission.code.in_(payload.permission_codes))
    ).all()
    found_codes = {p.code for p in perms}
    unknown = set(payload.permission_codes) - found_codes
    if unknown:
        raise HTTPException(
            status_code=400, detail=f"Unknown permission codes: {', '.join(sorted(unknown))}"
        )

    existing_rps = db.scalars(
        select(RolePermission).where(RolePermission.role_id == role.id)
    ).all()
    for rp in existing_rps:
        db.delete(rp)
    db.flush()

    for perm in perms:
        db.add(RolePermission(role_id=role.id, permission_id=perm.id))

    log_audit(
        db,
        user=current_user,
        action="role.permissions_updated",
        entity_type="role",
        entity_id=role.id,
        details={"role": role.name, "permissions": sorted(found_codes)},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    return RoleOut(
        id=role.id,
        name=role.name,
        description=role.description,
        is_system=role.is_system,
        permission_codes=sorted(found_codes),
    )


@router.get("/audit-logs")
def list_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    _current_user: User = Depends(require_permissions("audit.view")),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    ).all()
    return {
        "items": [
            {
                "id": a.id,
                "username": a.username,
                "action": a.action,
                "entity_type": a.entity_type,
                "entity_id": a.entity_id,
                "details": a.details_json,
                "created_at": a.created_at.isoformat(),
            }
            for a in rows
        ]
    }

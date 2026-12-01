from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user, get_user_permissions
from app.core.security import create_access_token, hash_password, verify_password
from app.db.session import get_db
from app.models.auth import Role, User
from app.models.pharmacy import Pharmacy
from app.schemas.auth import (
    BootstrapAdminRequest,
    BootstrapStatusResponse,
    ChangePasswordRequest,
    LoginRequest,
    TokenResponse,
    UserOut,
)
from app.utils.audit import log_audit

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _build_user_out(db: Session, user: User) -> UserOut:
    perms = sorted(get_user_permissions(db, user))
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        username=user.username,
        email=user.email,
        phone=user.phone,
        role_id=user.role_id,
        role_name=user.role.name if user.role else "staff",
        permissions=perms,
        is_active=user.is_active,
        last_login_at=user.last_login_at,
    )


@router.get("/bootstrap-status", response_model=BootstrapStatusResponse)
def get_bootstrap_status(db: Session = Depends(get_db)):
    user_count = db.scalar(select(func.count(User.id))) or 0
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    return BootstrapStatusResponse(
        needs_setup=user_count == 0,
        shop_name=pharmacy.shop_name if pharmacy else "ANNAI MEDICAL",
    )


@router.post("/bootstrap", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def bootstrap_admin(
    payload: BootstrapAdminRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    user_count = db.scalar(select(func.count(User.id))) or 0
    if user_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Initial admin setup is already completed. Please sign in.",
        )

    admin_role = db.scalar(select(Role).where(Role.name == "admin"))
    if admin_role is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="System admin role is not initialized.",
        )

    pharmacy = db.scalar(select(Pharmacy).limit(1))
    if pharmacy:
        pharmacy.shop_name = payload.shop_name.strip()

    user = User(
        full_name=payload.full_name.strip(),
        username=payload.username.strip().lower(),
        email=payload.email.strip().lower(),
        phone=payload.phone.strip() if payload.phone else None,
        hashed_password=hash_password(payload.password),
        role_id=admin_role.id,
        is_active=True,
        last_login_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.flush()

    log_audit(
        db,
        user=user,
        action="admin.bootstrap",
        entity_type="user",
        entity_id=user.id,
        details={"username": user.username, "shop_name": payload.shop_name},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(user)
    user = db.scalar(select(User).options(joinedload(User.role)).where(User.id == user.id))

    token = create_access_token(str(user.id), {"role": user.role.name})
    return TokenResponse(access_token=token, user=_build_user_out(db, user))


@router.post("/login", response_model=TokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    identifier = payload.username_or_email.strip().lower()
    user = db.scalar(
        select(User)
        .options(joinedload(User.role))
        .where(
            or_(
                func.lower(User.username) == identifier,
                func.lower(User.email) == identifier,
            )
        )
    )
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username/email or password",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been deactivated. Contact your pharmacy administrator.",
        )

    user.last_login_at = datetime.now(timezone.utc)
    log_audit(
        db,
        user=user,
        action="user.login",
        entity_type="user",
        entity_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(user)

    token = create_access_token(str(user.id), {"role": user.role.name})
    return TokenResponse(access_token=token, user=_build_user_out(db, user))


@router.get("/me", response_model=UserOut)
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _build_user_out(db, current_user)


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    current_user.hashed_password = hash_password(payload.new_password)
    log_audit(
        db,
        user=current_user,
        action="user.password_changed",
        entity_type="user",
        entity_id=current_user.id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"message": "Password updated successfully"}

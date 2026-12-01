import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BASE_DIR, get_settings
from app.core.deps import require_permissions
from app.db.session import engine, get_db
from app.models.auth import User
from app.models.pharmacy import Pharmacy
from app.services.invoice_ocr.extractor import is_local_ocr_available
from app.utils.audit import log_audit

router = APIRouter(prefix="/settings", tags=["Settings & Backups"])


class RestoreBackupRequest(BaseModel):
    filename: str


def _resolve_sqlite_path(database_url: str) -> Path:
    if not database_url.startswith("sqlite:///"):
        raise HTTPException(
            status_code=400,
            detail="For PostgreSQL deployments, use pg_dump / pg_restore on your database server.",
        )
    raw = database_url.replace("sqlite:///", "", 1)
    p = Path(raw)
    return p if p.is_absolute() else (BASE_DIR / p).resolve()


@router.get("/system-info")
def get_system_info(
    _current_user: User = Depends(require_permissions("settings.manage")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    pharmacy = db.scalar(select(Pharmacy).limit(1))
    settings.backup_path.mkdir(parents=True, exist_ok=True)
    backups = sorted(
        [
            {
                "filename": p.name,
                "size_bytes": p.stat().st_size,
                "created_at": datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc).isoformat(),
            }
            for p in settings.backup_path.glob("*.db")
        ],
        key=lambda x: x["created_at"],
        reverse=True,
    )
    return {
        "ai_provider": settings.AI_PROVIDER,
        "ai_key_configured": bool(settings.AI_API_KEY.strip()),
        "local_ocr_available": is_local_ocr_available(),
        "ai_model": settings.AI_MODEL,
        "database_dialect": db.bind.dialect.name if db.bind else "unknown",
        "max_upload_size_mb": settings.MAX_UPLOAD_SIZE_MB,
        "pharmacy": {
            "shop_name": pharmacy.shop_name if pharmacy else "ANNAI MEDICAL",
            "default_gst_percent": pharmacy.default_gst_percent if pharmacy else 12.0,
            "expiry_warning_days": pharmacy.expiry_warning_days if pharmacy else 90,
        },
        "backups": backups,
    }


@router.post("/backup")
def create_database_backup(
    request: Request,
    current_user: User = Depends(require_permissions("settings.manage")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    db_path = _resolve_sqlite_path(settings.DATABASE_URL)
    if not db_path.exists():
        raise HTTPException(status_code=404, detail="SQLite database file not found")

    settings.backup_path.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    backup_file = settings.backup_path / f"annai_medical_backup_{stamp}.db"

    # Use SQLite's online backup API so WAL transactions are cleanly captured
    src_conn = sqlite3.connect(str(db_path))
    dst_conn = sqlite3.connect(str(backup_file))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    log_audit(
        db,
        user=current_user,
        action="system.backup_created",
        entity_type="database",
        entity_id=backup_file.name,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {
        "message": "Database backup created successfully",
        "filename": backup_file.name,
        "size_bytes": backup_file.stat().st_size,
    }


@router.get("/backups/{filename}")
def download_backup(
    filename: str,
    _current_user: User = Depends(require_permissions("settings.manage")),
):
    settings = get_settings()
    safe_name = Path(filename).name
    target = (settings.backup_path / safe_name).resolve()
    if not str(target).startswith(str(settings.backup_path.resolve())) or not target.exists():
        raise HTTPException(status_code=404, detail="Backup file not found")
    return FileResponse(path=target, media_type="application/octet-stream", filename=safe_name)


@router.post("/restore")
def restore_database_backup(
    payload: RestoreBackupRequest,
    request: Request,
    current_user: User = Depends(require_permissions("settings.manage")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    db_path = _resolve_sqlite_path(settings.DATABASE_URL)
    safe_name = Path(payload.filename).name
    backup_file = (settings.backup_path / safe_name).resolve()
    if not str(backup_file).startswith(str(settings.backup_path.resolve())) or not backup_file.exists():
        raise HTTPException(status_code=404, detail="Selected backup file not found")

    # Verify backup SQLite integrity and schema before restoring
    check_conn = sqlite3.connect(str(backup_file))
    try:
        integrity = check_conn.execute("PRAGMA integrity_check;").fetchone()
        if not integrity or integrity[0] != "ok":
            raise HTTPException(status_code=400, detail="Backup file failed SQLite integrity check")
        tables = {
            row[0]
            for row in check_conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table';"
            ).fetchall()
        }
        if not {"users", "pharmacy", "medicines"}.issubset(tables):
            raise HTTPException(status_code=400, detail="Backup file does not contain ANNAI MEDICAL tables")
    finally:
        check_conn.close()

    # Close active SQLAlchemy session & pool connections before restoring
    db.close()
    engine.dispose()

    src_conn = sqlite3.connect(str(backup_file))
    dst_conn = sqlite3.connect(str(db_path))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    # Log audit on restored DB via fresh session
    from app.db.session import SessionLocal

    with SessionLocal() as fresh_db:
        log_audit(
            fresh_db,
            user=current_user,
            action="system.backup_restored",
            entity_type="database",
            entity_id=safe_name,
            ip_address=request.client.host if request.client else None,
        )
        fresh_db.commit()

    return {"message": f"Database restored from {safe_name}"}

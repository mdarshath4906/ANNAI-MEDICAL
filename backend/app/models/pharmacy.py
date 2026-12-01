from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Pharmacy(Base):
    __tablename__ = "pharmacy"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    shop_name: Mapped[str] = mapped_column(String(160), default="ANNAI MEDICAL", nullable=False)
    tagline: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    address: Mapped[str] = mapped_column(Text, default="", nullable=False)
    city: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    state: Mapped[str] = mapped_column(String(80), default="Tamil Nadu", nullable=False)
    pincode: Mapped[str] = mapped_column(String(15), default="", nullable=False)
    phone: Mapped[str] = mapped_column(String(25), default="", nullable=False)
    email: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    gstin: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    dl_number_1: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    dl_number_2: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    invoice_prefix: Mapped[str] = mapped_column(String(20), default="AM-INV", nullable=False)
    invoice_footer: Mapped[str] = mapped_column(
        Text,
        default="Thank you for choosing ANNAI MEDICAL. Get well soon!",
        nullable=False,
    )
    default_gst_percent: Mapped[float] = mapped_column(Float, default=12.0, nullable=False)
    expiry_warning_days: Mapped[int] = mapped_column(Integer, default=90, nullable=False)
    low_stock_alert_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    expiry_alert_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

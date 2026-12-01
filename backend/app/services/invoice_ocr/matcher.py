import re
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.inventory import Medicine
from app.models.supplier import Supplier


def _norm(val: Optional[str]) -> str:
    if not val:
        return ""
    return re.sub(r"[^a-z0-9]", "", val.lower())


def match_supplier(db: Session, supplier_name: Optional[str], supplier_gstin: Optional[str]) -> Optional[int]:
    if supplier_gstin:
        gst_clean = supplier_gstin.strip().upper()
        sup = db.scalar(select(Supplier).where(Supplier.gstin == gst_clean, Supplier.is_active.is_(True)))
        if sup:
            return sup.id
    if supplier_name:
        target = _norm(supplier_name)
        for sup in db.scalars(select(Supplier).where(Supplier.is_active.is_(True))).all():
            sname = _norm(sup.company_name)
            if target and (target == sname or target in sname or sname in target):
                return sup.id
    return None


def match_invoice_items_with_inventory(
    db: Session, items: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """
    Match extracted medicine rows against existing inventory.
    CRITICAL RULE: Never automatically merge different strengths or dosage forms.
    """
    medicines = db.scalars(select(Medicine).where(Medicine.is_active.is_(True))).all()

    enriched: List[Dict[str, Any]] = []
    for item in items:
        ext_name = _norm(item.get("medicine_name"))
        ext_brand = _norm(item.get("brand"))
        ext_strength = _norm(item.get("strength"))
        ext_form = _norm(item.get("dosage_form"))

        exact_match_id: Optional[int] = None
        possible_matches: List[Dict[str, Any]] = []

        for med in medicines:
            m_name = _norm(med.name)
            m_brand = _norm(med.brand_name)
            m_generic = _norm(med.generic_name)
            m_strength = _norm(med.strength)
            m_form = _norm(med.dosage_form)

            name_hit = bool(
                ext_name
                and (
                    ext_name == m_name
                    or ext_name in m_name
                    or m_name in ext_name
                    or (m_brand and ext_name == m_brand)
                    or (m_generic and ext_name == m_generic)
                )
            )
            brand_hit = bool(ext_brand and m_brand and ext_brand == m_brand)

            if not (name_hit or brand_hit):
                continue

            # Check strict strength & dosage form compatibility
            strength_conflict = bool(ext_strength and m_strength and ext_strength != m_strength)
            form_conflict = bool(ext_form and m_form and ext_form != m_form)

            score = 0.0
            if ext_name == m_name:
                score += 0.55
            elif name_hit:
                score += 0.35
            if brand_hit:
                score += 0.15
            if ext_strength and m_strength and ext_strength == m_strength:
                score += 0.2
            if ext_form and m_form and ext_form == m_form:
                score += 0.1

            possible_matches.append(
                {
                    "medicine_id": med.id,
                    "name": med.name,
                    "brand_name": med.brand_name,
                    "strength": med.strength,
                    "dosage_form": med.dosage_form,
                    "manufacturer": med.manufacturer,
                    "score": round(score, 2),
                    "strength_conflict": strength_conflict,
                    "form_conflict": form_conflict,
                }
            )

            # Auto-select ONLY if no strength/dosage form conflict and strong name/strength match
            if not strength_conflict and not form_conflict and exact_match_id is None:
                if ext_name == m_name or (name_hit and (not ext_strength or ext_strength == m_strength)):
                    exact_match_id = med.id

        possible_matches.sort(key=lambda x: x["score"], reverse=True)

        enriched.append(
            {
                **item,
                "matched_medicine_id": exact_match_id,
                "match_status": "matched" if exact_match_id is not None else "unknown",
                "possible_matches": possible_matches[:5],
            }
        )
    return enriched

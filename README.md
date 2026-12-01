# ANNAI MEDICAL — Smart Pharmacy Management System

A full-stack pharmacy management system built for real-world retail medical shops.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Lucide Icons, Recharts
- **Backend**: Python FastAPI, SQLAlchemy 2.0, Pydantic v2, PyJWT, bcrypt
- **Database**: PostgreSQL-compatible SQLAlchemy ORM (`DATABASE_URL`), defaulting to local SQLite (`annai_medical.db`) out of the box
- **AI Invoice Scanner**: Modular extraction pipeline supporting digital PDF parsing (`pdfplumber` / `pypdf`), configurable external AI vision/LLM (`AI_PROVIDER`, `AI_API_KEY`), or local Tesseract OCR, with mandatory human verification before any stock update

## Modules Implemented
1. **Dashboard**: Live KPIs, 14-day sales overview, 6-month revenue vs purchases, low-stock & near-expiry alerts, recent sales/purchases/invoices, quick actions
2. **Pharmacy Management**: Shop profile, GSTIN, drug licenses, staff CRUD, activation/deactivation, role & permission matrix, audit logs
3. **Medicine Inventory**: Catalog CRUD, strictly separated batch + expiry records, barcode lookup, stock adjustments & movement history
4. **Expiry Management**: Configurable warning windows, near-expiry & expired dashboards, supplier returns & disposals, automatic POS expiry blocking
5. **Smart Billing & POS**: FEFO batch search, barcode scan, stock-cap & expiry validation, configurable GST & discounts, Cash/UPI/Card, printable GST invoice, sales history & returns
6. **Supplier & Purchase Management**: Suppliers, purchase orders, manual purchase entry, supplier payments & ledgers, duplicate invoice protection
7. **AI Supplier Invoice Scanner**: Drag-and-drop/camera PDF/JPG/PNG upload, private preview, OCR extraction, strict medicine matching (never auto-merges strengths/forms), editable review screen, atomic purchase confirmation
8. **Reports**: 10 date-filtered reports with search, sorting, CSV export, and print view
9. **Settings**: GST, invoice prefix/footer, alert toggles, password update, AI status, and SQLite database backups

## Quick Start

### 1. Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 2. Frontend
```powershell
cd frontend
npm.cmd run dev
```
Open `http://localhost:5173` and complete the **First-Time Pharmacy Admin Setup** wizard (no hardcoded default passwords).

### Optional: Isolated Demo Mode
To populate sample medicines, batches, supplier, and a sample sale in an isolated demo database (`is_demo=True`):
```powershell
backend\.venv\Scripts\python.exe scripts\seed_demo.py
```

### Running Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

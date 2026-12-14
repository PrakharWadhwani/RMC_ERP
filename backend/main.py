from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import os
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

from database import engine, Base, SessionLocal, start_csv_sync_worker, stop_and_flush_csv_sync
from db_sync import sync_csv_to_db
import models
from inventory_batches import prune_orphan_sale_batch_allocations
# Correct imports for your separated structure
from routers import inventory, sales, purchase, dashboard, customers, vendors, finances, salary, search, repayments, exchanges
import auth

# Ensure tables exist (do NOT drop existing data in SQLite mode)
Base.metadata.create_all(bind=engine)

app = FastAPI(title="RMC ERP - Master")

# Standard Global CORS configuration
origins = [
    "https://rmc-erp.vercel.app",  # Your production Vercel frontend
    "http://localhost:3000",       # Local development frontend if you use it
    "http://127.0.0.1:3000"
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,          # FIXED: Swapped "*" for explicit trusted domains
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"], # Explicitly call out methods
    allow_headers=["Content-Type", "Authorization", "Accept", "Origin"], # Standard web headers
    expose_headers=["*"] 
)

@app.get("/")
def health_check():
    return {"status": "RMC ERP Backend is Running"}

# Serve uploaded product images
_IMAGES_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploaded_images")
os.makedirs(_IMAGES_DIR, exist_ok=True)
app.mount("/uploaded_images", StaticFiles(directory=_IMAGES_DIR), name="uploaded_images")

# Serve uploaded purchase bills
_BILLS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploaded_bills")
os.makedirs(_BILLS_DIR, exist_ok=True)
app.mount("/uploaded_bills", StaticFiles(directory=_BILLS_DIR), name="uploaded_bills")

# Register all logic modules
app.include_router(inventory.router)
app.include_router(sales.router)
app.include_router(sales.transactions_router)
app.include_router(purchase.router)
app.include_router(dashboard.router)
app.include_router(customers.router)
app.include_router(vendors.router)
app.include_router(finances.router)
app.include_router(search.router)
app.include_router(auth.router)
app.include_router(salary.router)
app.include_router(repayments.router)
app.include_router(exchanges.router)

from drive_sync import sync_to_cloud
@app.post("/api/sync/cloud")
def sync_cloud_endpoint():
    result = sync_to_cloud()
    if result.get("status") == "success":
        return {"message": result["message"]}
    else:
        from fastapi import HTTPException
        raise HTTPException(status_code=500, detail=result.get("message", "Unknown error"))


@app.on_event("startup")
def startup_restore_from_csv():
    auth.ensure_user_phone_column()
    auth.ensure_system_settings_columns()

    # Ensure salary_advances has the employee_id column (migration for existing DBs)
    try:
        from sqlalchemy import text
        with engine.begin() as conn:
            columns = conn.execute(text("PRAGMA table_info(salary_advances)")).fetchall()
            if not any(row[1] == "employee_id" for row in columns):
                conn.execute(text("ALTER TABLE salary_advances ADD COLUMN employee_id INTEGER"))
                print("[STARTUP] Added employee_id column to salary_advances table")
    except Exception as e:
        print(f"[STARTUP] salary_advances migration skipped: {e}")

    # Ensure products has the added_date column (migration for existing DBs)
    try:
        from sqlalchemy import text
        with engine.begin() as conn:
            columns = conn.execute(text("PRAGMA table_info(products)")).fetchall()
            if not any(row[1] == "added_date" for row in columns):
                conn.execute(text("ALTER TABLE products ADD COLUMN added_date DATETIME"))
                print("[STARTUP] Added added_date column to products table")
    except Exception as e:
        print(f"[STARTUP] products migration skipped: {e}")

    # Ensure transactions has cash_paid and online_paid columns + backfill legacy rows
    try:
        from sqlalchemy import text
        with engine.begin() as conn:
            columns = conn.execute(text("PRAGMA table_info(transactions)")).fetchall()
            col_names = {row[1] for row in columns}
            if "cash_paid" not in col_names:
                conn.execute(text("ALTER TABLE transactions ADD COLUMN cash_paid FLOAT DEFAULT 0.0"))
                print("[STARTUP] Added cash_paid column to transactions table")
            if "online_paid" not in col_names:
                conn.execute(text("ALTER TABLE transactions ADD COLUMN online_paid FLOAT DEFAULT 0.0"))
                print("[STARTUP] Added online_paid column to transactions table")
            conn.execute(text("""
                UPDATE transactions
                SET cash_paid = paid_amount
                WHERE UPPER(COALESCE(payment_mode, 'CASH')) = 'CASH'
                  AND COALESCE(cash_paid, 0.0) = 0.0
                  AND COALESCE(online_paid, 0.0) = 0.0
                  AND COALESCE(paid_amount, 0.0) > 0.0
            """))
            conn.execute(text("""
                UPDATE transactions
                SET online_paid = paid_amount
                WHERE UPPER(COALESCE(payment_mode, '')) = 'ONLINE'
                  AND COALESCE(cash_paid, 0.0) = 0.0
                  AND COALESCE(online_paid, 0.0) = 0.0
                  AND COALESCE(paid_amount, 0.0) > 0.0
            """))
    except Exception as e:
        print(f"[STARTUP] transactions migration skipped: {e}")

    # Ensure existing exchange bill rows can retain their selected stock batch.
    try:
        from sqlalchemy import text
        with engine.begin() as conn:
            columns = conn.execute(text("PRAGMA table_info(exchange_bill_items)")).fetchall()
            if columns and not any(row[1] == "batch_id" for row in columns):
                conn.execute(text("ALTER TABLE exchange_bill_items ADD COLUMN batch_id INTEGER"))
                print("[STARTUP] Added batch_id column to exchange_bill_items table")
    except Exception as e:
        print(f"[STARTUP] exchange bill batch migration skipped: {e}")

    db = SessionLocal()
    try:
        sync_csv_to_db(db)
        orphan_allocation_count = prune_orphan_sale_batch_allocations(db)
        if orphan_allocation_count:
            print(f"[STARTUP] Removed {orphan_allocation_count} orphan sale batch allocation(s)")
        db.commit()
        finances.refresh_stock_value_cache(db)
        print("[STARTUP] Stock value cache initialized")
    except Exception as e:
        print(f"[SYNC ENGINE LOG] Startup restore skipped: {e}")
    finally:
        db.close()

    start_csv_sync_worker()


@app.on_event("shutdown")
def shutdown_flush_csv():
    stop_and_flush_csv_sync()
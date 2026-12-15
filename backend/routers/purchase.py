import os
import shutil
import json
import datetime
import uuid
import math
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import List, Optional
import models, database, auth, schemas
from inventory_batches import ensure_inventory_batches

# NOTICE: To easily display files in the frontend, remember to mount this local directory
# in your main app file (e.g. main.py) using the following line:
# app.mount("/static/bills", StaticFiles(directory="uploaded_bills"), name="bills")

router = APIRouter(prefix="/purchases", tags=["purchases"])

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.normpath(os.path.join(BASE_DIR, "..", "uploaded_bills"))
os.makedirs(UPLOAD_DIR, exist_ok=True)

@router.post("/")
def make_bulk_purchase(
    vendor_id: int = Form(...),
    bill_no: Optional[str] = Form(None),
    total_amount: float = Form(...),
    paid_amount: float = Form(...),
    payment_mode: str = Form(...),
    cash_paid: Optional[float] = Form(None),
    online_paid: Optional[float] = Form(None),
    items_json: str = Form(...), # Sent as a JSON string from frontend
    purchase_date: Optional[str] = Form(None), # YYYY-MM-DD or ISO
    file: UploadFile = File(None), # Optional digital copy
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    bill_no = bill_no.strip() if bill_no and bill_no.strip() else None

    # Parse purchase date if provided
    parsed_date = datetime.datetime.utcnow()
    if purchase_date and purchase_date.strip():
        try:
            # Handle YYYY-MM-DD or full ISO
            if "T" in purchase_date:
                parsed_date = datetime.datetime.fromisoformat(purchase_date.replace("Z", "+00:00")).replace(tzinfo=None)
            else:
                parsed_date = datetime.datetime.strptime(purchase_date.strip(), "%Y-%m-%d")
        except Exception:
            parsed_date = datetime.datetime.utcnow()

    # 1. Prevent duplicate Bill Numbers
    if bill_no:
        existing_bill = db.query(models.PurchaseBill).filter(models.PurchaseBill.bill_no == bill_no).first()
        if existing_bill:
            raise HTTPException(status_code=400, detail="This Bill Number is already recorded.")

    # 2. Handle File Upload
    saved_path = None
    if file:
        file_ext = file.filename.split(".")[-1]
        bill_ref = bill_no or uuid.uuid4().hex
        file_name = f"vendor_{vendor_id}_bill_{bill_ref}.{file_ext}"
        saved_path = os.path.join(UPLOAD_DIR, file_name)
        with open(saved_path, "wb+") as buffer:
            shutil.copyfileobj(file.file, buffer)

    # 3. Create Master Transaction
    pmode = (payment_mode or "CASH").upper()
    if not math.isfinite(total_amount) or not math.isfinite(paid_amount):
        raise HTTPException(status_code=400, detail="Purchase amounts must be valid numbers.")
    if paid_amount < 0 or paid_amount > total_amount + 0.01:
        raise HTTPException(status_code=400, detail="Paid amount must be between zero and the purchase total.")
    if cash_paid is not None or online_paid is not None:
        if (
            (cash_paid is not None and not math.isfinite(cash_paid))
            or (online_paid is not None and not math.isfinite(online_paid))
        ):
            raise HTTPException(status_code=400, detail="Cash and online amounts must be valid numbers.")
        cash_amt = round(cash_paid or 0.0, 2)
        online_amt = round(online_paid or 0.0, 2)
        if cash_amt < 0 or online_amt < 0:
            raise HTTPException(status_code=400, detail="Cash and online amounts cannot be negative.")
        if abs(cash_amt + online_amt - paid_amount) > 0.01:
            raise HTTPException(status_code=400, detail="Cash and online amounts must add up to the paid amount.")
        if cash_amt + online_amt > total_amount + 0.01:
            raise HTTPException(status_code=400, detail="Cash and online amounts cannot exceed the purchase total.")
        pmode = "MIXED" if cash_amt > 0 and online_amt > 0 else "ONLINE" if online_amt > 0 else "CASH"
    else:
        cash_amt = paid_amount if pmode == "CASH" else 0.0
        online_amt = paid_amount if pmode == "ONLINE" else 0.0

    new_transaction = models.Transaction(
        stakeholder_id=vendor_id,
        type="PURCHASE",
        total_amount=total_amount,
        paid_amount=paid_amount,
        cash_paid=cash_amt,
        online_paid=online_amt,
        payment_mode=pmode,
        user_id=current_user.id,
        created_at=parsed_date
    )
    db.add(new_transaction)
    db.flush()

    # 4. Create the Physical Bill Record linked with Transaction
    new_bill = models.PurchaseBill(
        vendor_id=vendor_id,
        bill_no=bill_no,
        total_amount=total_amount,
        file_path=f"/uploaded_bills/{file_name}" if file else None,
        transaction_id=new_transaction.id,
        date=parsed_date
    )
    db.add(new_bill)

    # 5. Process Stock Items
    items = json.loads(items_json)
    ensure_inventory_batches(db, [item["product_id"] for item in items])
    for item in items:
        product = db.query(models.Product).filter(models.Product.id == item['product_id']).first()
        if not product: continue

        product.current_stock += item['quantity']
        product.cost_price = item['unit_cost']

        db.add(models.TransactionItem(
            transaction_id=new_transaction.id,
            product_id=product.id,
            quantity=item['quantity'],
            unit_price=item['unit_cost']
        ))
        db.add(models.ProductBatch(
            product_id=product.id,
            purchase_transaction_id=new_transaction.id,
            received_at=parsed_date,
            unit_cost=item['unit_cost'],
            quantity_received=item['quantity'],
            quantity_remaining=item['quantity'],
            source="PURCHASE",
        ))

        db.add(models.StockLog(
            product_id=product.id,
            change_amount=item['quantity'],
            reason=f"PURCHASE: Bill {bill_no}" if bill_no else "PURCHASE"
        ))

    # 6. Update Vendor Udhaar (Balance)
    debt = total_amount - paid_amount
    vendor = db.query(models.Stakeholder).filter(models.Stakeholder.id == vendor_id).first()
    if vendor:
        vendor.balance -= debt

    # 7. Update System Balances (Cash/Bank)
    balance = db.query(models.SystemBalance).first()
    if not balance:
        balance = models.SystemBalance(cash_balance=0.0, bank_balance=0.0)
        db.add(balance)
        
    if cash_amt > 0:
        balance.cash_balance -= cash_amt
    if online_amt > 0:
        balance.bank_balance -= online_amt

    db.commit()

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Stock and Bill successfully recorded", "bill_id": new_bill.id}


@router.get("/", response_model=List[schemas.PurchaseBillResponse])
def get_all_purchase_bills(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    """
    Fetches all registered vendor purchase bills and packages them 
    with their vendor details and attached inventory list items.
    """
    bills = db.query(models.PurchaseBill).order_by(models.PurchaseBill.date.desc()).all()
    response_list = []

    for bill in bills:
        # Build list items array matching schemas.BillItemResponse
        item_details = []
        if bill.transaction and bill.transaction.items:
            for item in bill.transaction.items:
                prod = item.product
                item_details.append({
                    "product_id": item.product_id,
                    "brand": prod.brand if prod else None,
                    "model_name": prod.model_name if prod else "Unknown",
                    "model_no": prod.model_no if prod else "N/A",
                    "quantity": item.quantity,
                    "unit_price": item.unit_price,
                    "total_price": item.quantity * item.unit_price
                })

        # Use the clean uploaded_bills URL already stored in the bill record
        web_file_path = bill.file_path  # already stored as clean /uploaded_bills/filename

        response_list.append({
            "id": bill.id,
            "transaction_id": bill.transaction_id,
            "vendor_id": bill.vendor_id,
            "vendor_name": bill.vendor.name if bill.vendor else "Unknown Vendor",
            "bill_no": bill.bill_no,
            "total_amount": bill.total_amount,
            "file_path": web_file_path,
            "date": bill.date,
            "items": item_details
        })

    return response_list


@router.put("/{bill_id}")
def update_purchase_bill(
    bill_id: int,
    bill_no: Optional[str] = Form(None),
    total_amount: Optional[float] = Form(None),
    paid_amount: Optional[float] = Form(None),
    payment_mode: Optional[str] = Form(None),
    purchase_date: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    bill = db.query(models.PurchaseBill).filter(models.PurchaseBill.id == bill_id).first()
    if not bill:
        raise HTTPException(status_code=404, detail="Purchase bill not found")

    txn = bill.transaction
    parsed_purchase_date = None
    if purchase_date and purchase_date.strip():
        try:
            if "T" in purchase_date:
                parsed_purchase_date = datetime.datetime.fromisoformat(
                    purchase_date.replace("Z", "+00:00")
                ).replace(tzinfo=None)
            else:
                parsed_purchase_date = datetime.datetime.strptime(
                    purchase_date.strip(), "%Y-%m-%d"
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Purchase date must be a valid date.") from exc

    # Update bill number if provided and not clashing
    if bill_no and bill_no.strip() and bill_no.strip() != bill.bill_no:
        existing = db.query(models.PurchaseBill).filter(
            models.PurchaseBill.bill_no == bill_no.strip(),
            models.PurchaseBill.id != bill_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail="This bill number is already used by another record.")
        bill.bill_no = bill_no.strip()

    # Update date
    if parsed_purchase_date:
        bill.date = parsed_purchase_date
        if txn:
            txn.created_at = parsed_purchase_date
            db.query(models.ProductBatch).filter(
                models.ProductBatch.purchase_transaction_id == txn.id
            ).update(
                {models.ProductBatch.received_at: parsed_purchase_date},
                synchronize_session="fetch",
            )

    # Update payment mode
    if payment_mode and txn:
        txn.payment_mode = payment_mode

    # Update amounts & balance differences
    if total_amount is not None or paid_amount is not None:
        new_total = total_amount if total_amount is not None else bill.total_amount
        new_paid = paid_amount if paid_amount is not None else (txn.paid_amount if txn else new_total)

        old_total = bill.total_amount
        old_paid = txn.paid_amount if txn else old_total

        old_debt = old_total - old_paid
        new_debt = new_total - new_paid
        debt_diff = new_debt - old_debt

        # Update vendor balance
        if debt_diff != 0 and bill.vendor:
            bill.vendor.balance -= debt_diff

        # Update system cash/bank balance
        paid_diff = new_paid - old_paid
        if paid_diff != 0:
            sys_bal = db.query(models.SystemBalance).first()
            if sys_bal:
                mode = (payment_mode or (txn.payment_mode if txn else "ONLINE")).upper()
                if mode == "CASH":
                    sys_bal.cash_balance -= paid_diff
                else:
                    sys_bal.bank_balance -= paid_diff

        bill.total_amount = new_total
        if txn:
            txn.total_amount = new_total
            txn.paid_amount = new_paid

    # Handle file replacement if a new file is uploaded
    if file and file.filename:
        file_ext = file.filename.split(".")[-1]
        file_name = f"vendor_{bill.vendor_id}_bill_{bill.bill_no}.{file_ext}"
        saved_path = os.path.join(UPLOAD_DIR, file_name)
        with open(saved_path, "wb+") as buffer:
            shutil.copyfileobj(file.file, buffer)
        bill.file_path = f"/uploaded_bills/{file_name}"

    db.commit()
    db.refresh(bill)

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Purchase bill updated successfully", "bill_id": bill.id}


@router.get("/{bill_id}/download")
def download_purchase_bill(
    bill_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    bill = db.query(models.PurchaseBill).filter(models.PurchaseBill.id == bill_id).first()
    if not bill or not bill.file_path:
        raise HTTPException(status_code=404, detail="Bill file not found")

    filename = os.path.basename(bill.file_path)
    abs_path = os.path.join(UPLOAD_DIR, filename)
    if not os.path.exists(abs_path):
        raise HTTPException(status_code=404, detail="Uploaded bill file is missing")

    return FileResponse(abs_path, media_type="application/octet-stream", filename=filename)
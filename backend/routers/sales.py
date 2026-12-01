from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
import datetime
import models, database, schemas, auth
from typing import List, Optional

sales_router = APIRouter(prefix="/sales", tags=["sales"])
transactions_router = APIRouter(prefix="/transactions", tags=["transactions"])
router = sales_router


def _build_transaction_payload(transaction: models.Transaction, db: Session):
    item_rows = (
        db.query(models.TransactionItem, models.Product.model_name)
        .outerjoin(models.Product, models.Product.id == models.TransactionItem.product_id)
        .filter(models.TransactionItem.transaction_id == transaction.id)
        .all()
    )

    items = []
    for item, product_name in item_rows:
        items.append({
            "product_id": item.product_id,
            "product_name": product_name,
            "quantity": item.quantity,
            "unit_price": item.unit_price,
        })

    return {
        "id": transaction.id,
        "stakeholder_id": transaction.stakeholder_id,
        "user_id": transaction.user_id,
        "type": transaction.type,
        "total_amount": transaction.total_amount,
        "paid_amount": transaction.paid_amount,
        "payment_mode": transaction.payment_mode,
        "created_at": transaction.created_at,
        "items": items,
    }


@sales_router.post("/")
def create_sale(
    sale_data: schemas.TransactionCreate, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    """
    Handles sales. If stakeholder_id is missing, it defaults to 'Retail' (ID 1).
    """
    
    # 1. DEFAULT LOGIC: Use ID 1 if no customer is selected (Retail Sale)
    customer_id = sale_data.stakeholder_id if sale_data.stakeholder_id else 1
    
    customer = db.query(models.Stakeholder).filter(
        models.Stakeholder.id == customer_id
    ).first()
    
    if not customer:
        raise HTTPException(
            status_code=404, 
            detail="The Retail Customer record (ID 1) is missing from the database."
        )

    # 2. Create the Master Transaction Record
    new_transaction = models.Transaction(
        stakeholder_id=customer_id,
        user_id=current_user.id,
        type="SALE",
        total_amount=sale_data.total_amount,
        paid_amount=sale_data.paid_amount,
        payment_mode=sale_data.payment_mode,
    )
    db.add(new_transaction)
    db.flush() # Secure the ID before moving to items

    # 3. Process Items
    for item in sale_data.items:
        product = db.query(models.Product).filter(models.Product.id == item.product_id).first()
        
        if not product:
            db.rollback()
            raise HTTPException(status_code=404, detail=f"Product ID {item.product_id} not found")

        # A. Stock Check
        if product.current_stock < item.quantity:
            db.rollback()
            raise HTTPException(status_code=400, detail=f"Insufficient stock for {product.model_name}")

        # B. Loss Prevention Warning (Console only, doesn't stop the sale)
        if item.unit_price < product.min_selling_price:
            print(f"⚠️ LOSS WARNING: {product.model_name} sold below min price by {current_user.username}")

        # C. Update Stock Level
        product.current_stock -= item.quantity

        # D. Record Sale Item with cost snapshot for true profit calculation
        db.add(models.TransactionItem(
            transaction_id=new_transaction.id,
            product_id=item.product_id,
            quantity=item.quantity,
            unit_price=item.unit_price,
            cost_price_at_sale=product.cost_price 
        ))

        # E. Audit Trail (Stock Log)
        db.add(models.StockLog(
            product_id=item.product_id,
            change_amount=-item.quantity,
            reason=f"SALE: Bill #{new_transaction.id} to {customer.name}"
        ))

    # 4. Update Balance (Debt/Udhaar Logic)
    # Retail customers usually pay full, but if they don't, it tracks against ID 1
    balance_due = sale_data.total_amount - sale_data.paid_amount
    if balance_due > 0:
        customer.balance += balance_due

    # 5. Update System Balances (Cash/Bank)
    balance = db.query(models.SystemBalance).first()
    if not balance:
        balance = models.SystemBalance(cash_balance=0.0, bank_balance=0.0)
        db.add(balance)
        
    if sale_data.paid_amount > 0:
        if sale_data.payment_mode.upper() == "CASH":
            balance.cash_balance += sale_data.paid_amount
        elif sale_data.payment_mode.upper() == "ONLINE":
            balance.bank_balance += sale_data.paid_amount

    db.commit()

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Sale completed successfully", "invoice_id": new_transaction.id}


@sales_router.get("/history", response_model=List[schemas.TransactionHistoryResponse])
def get_sale_history(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    """Returns all sales recorded in the system."""
    transactions = db.query(models.Transaction).filter(models.Transaction.type == "SALE").order_by(models.Transaction.created_at.desc()).all()
    return [_build_transaction_payload(txn, db) for txn in transactions]


@transactions_router.post("/")
def create_transaction(
    sale_data: schemas.TransactionCreate, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    return create_sale(sale_data, db, current_user)


@transactions_router.put("/{transaction_id}")
def update_transaction(
    transaction_id: int,
    payload: schemas.TransactionUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    txn = db.query(models.Transaction).filter(models.Transaction.id == transaction_id).first()
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found")

    old_total = txn.total_amount
    old_paid = txn.paid_amount
    old_debt = old_total - old_paid

    if payload.payment_mode:
        txn.payment_mode = payload.payment_mode

    if payload.created_at:
        txn.created_at = payload.created_at

    new_total = payload.total_amount if payload.total_amount is not None else old_total
    new_paid = payload.paid_amount if payload.paid_amount is not None else old_paid
    new_debt = new_total - new_paid

    debt_diff = new_debt - old_debt
    paid_diff = new_paid - old_paid

    txn.total_amount = new_total
    txn.paid_amount = new_paid

    # Also check if this transaction has a linked PurchaseBill
    bill = db.query(models.PurchaseBill).filter(models.PurchaseBill.transaction_id == transaction_id).first()
    if bill:
        bill.total_amount = new_total
        if payload.bill_no and payload.bill_no.strip():
            bill.bill_no = payload.bill_no.strip()
        if payload.created_at:
            bill.date = payload.created_at

    # Update stakeholder balance
    if debt_diff != 0 and txn.stakeholder:
        if txn.type == "SALE":
            txn.stakeholder.balance += debt_diff
        elif txn.type == "PURCHASE":
            txn.stakeholder.balance -= debt_diff

    # Update system balances
    if paid_diff != 0:
        balance = db.query(models.SystemBalance).first()
        if balance:
            mode = (txn.payment_mode or "CASH").upper()
            multiplier = 1 if txn.type == "SALE" else -1
            if mode == "CASH":
                balance.cash_balance += (paid_diff * multiplier)
            else:
                balance.bank_balance += (paid_diff * multiplier)

    db.commit()
    db.refresh(txn)

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Transaction updated successfully", "transaction_id": txn.id}


@transactions_router.get("/filtered")
def get_filtered_bills_and_transactions(
    period_type: str = Query("day", regex="^(day|month|year|all)$"),
    date_val: Optional[str] = Query(None), # YYYY-MM-DD or YYYY-MM or YYYY
    type_filter: Optional[str] = Query(None), # 'SALE', 'PURCHASE', or None for both
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    """
    Fast day-wise, month-wise, or year-wise bills and transactions ledger endpoint.
    Only loads data for the selected period to ensure instant performance.
    """
    query = db.query(models.Transaction)

    if type_filter and type_filter.upper() in ("SALE", "PURCHASE"):
        query = query.filter(models.Transaction.type == type_filter.upper())

    # Date range calculations
    now = datetime.datetime.utcnow()
    target_date = now

    if date_val and date_val.strip():
        try:
            parts = [int(p) for p in date_val.strip().split("-")]
            if len(parts) == 3:
                target_date = datetime.datetime(parts[0], parts[1], parts[2])
            elif len(parts) == 2:
                target_date = datetime.datetime(parts[0], parts[1], 1)
            elif len(parts) == 1:
                target_date = datetime.datetime(parts[0], 1, 1)
        except Exception:
            target_date = now

    if period_type == "day":
        start_dt = datetime.datetime(target_date.year, target_date.month, target_date.day, 0, 0, 0)
        end_dt = start_dt + datetime.timedelta(days=1)
        query = query.filter(models.Transaction.created_at >= start_dt, models.Transaction.created_at < end_dt)
    elif period_type == "month":
        start_dt = datetime.datetime(target_date.year, target_date.month, 1, 0, 0, 0)
        if target_date.month == 12:
            end_dt = datetime.datetime(target_date.year + 1, 1, 1, 0, 0, 0)
        else:
            end_dt = datetime.datetime(target_date.year, target_date.month + 1, 1, 0, 0, 0)
        query = query.filter(models.Transaction.created_at >= start_dt, models.Transaction.created_at < end_dt)
    elif period_type == "year":
        start_dt = datetime.datetime(target_date.year, 1, 1, 0, 0, 0)
        end_dt = datetime.datetime(target_date.year + 1, 1, 1, 0, 0, 0)
        query = query.filter(models.Transaction.created_at >= start_dt, models.Transaction.created_at < end_dt)

    transactions = query.order_by(models.Transaction.created_at.desc()).all()

    # Pre-fetch attached purchase bills to attach bill numbers
    txn_ids = [t.id for t in transactions]
    bills = db.query(models.PurchaseBill).filter(models.PurchaseBill.transaction_id.in_(txn_ids)).all()
    bill_no_map = {b.transaction_id: b.bill_no for b in bills}

    result = []
    total_inflow = 0.0
    total_outflow = 0.0

    for txn in transactions:
        payload = _build_transaction_payload(txn, db)
        payload["bill_no"] = bill_no_map.get(txn.id) or f"INV-TXN-{txn.id}"
        payload["stakeholder_name"] = txn.stakeholder.name if txn.stakeholder else "Walk-in"
        result.append(payload)

        if txn.type == "SALE":
            total_inflow += txn.total_amount
        elif txn.type == "PURCHASE":
            total_outflow += txn.total_amount

    return {
        "period_type": period_type,
        "date_val": date_val or target_date.strftime("%Y-%m-%d"),
        "total_records": len(result),
        "total_inflow": total_inflow,
        "total_outflow": total_outflow,
        "records": result
    }


@transactions_router.get("/history", response_model=List[schemas.TransactionHistoryResponse])
def get_transaction_history(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    return get_sale_history(db, current_user)

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
import datetime
import models, database, schemas, auth
from typing import List, Optional
from inventory_batches import ensure_inventory_batches

sales_router = APIRouter(prefix="/sales", tags=["sales"])
transactions_router = APIRouter(prefix="/transactions", tags=["transactions"])
router = sales_router


def _resolve_payment_split(
    paid_amount: Optional[float],
    payment_mode: Optional[str],
    cash_paid: Optional[float],
    online_paid: Optional[float],
):
    if cash_paid is not None or online_paid is not None:
        cash_val = round(max(0.0, float(cash_paid or 0.0)), 2)
        online_val = round(max(0.0, float(online_paid or 0.0)), 2)
        total_val = round(cash_val + online_val, 2)
        if cash_val > 0 and online_val > 0:
            mode = "MIXED"
        elif online_val > 0:
            mode = "ONLINE"
        elif cash_val > 0:
            mode = "CASH"
        else:
            mode = (payment_mode or "CASH").upper()
        return total_val, cash_val, online_val, mode

    mode = (payment_mode or "CASH").upper()
    total_val = round(max(0.0, float(paid_amount or 0.0)), 2)
    if mode == "ONLINE":
        return total_val, 0.0, total_val, "ONLINE"
    return total_val, total_val, 0.0, "CASH"


def _extract_txn_split(txn: models.Transaction):
    cash_val = float(txn.cash_paid or 0.0)
    online_val = float(txn.online_paid or 0.0)
    if cash_val == 0.0 and online_val == 0.0 and (txn.paid_amount or 0.0) > 0:
        if (txn.payment_mode or "CASH").upper() == "ONLINE":
            online_val = float(txn.paid_amount)
        else:
            cash_val = float(txn.paid_amount)
    return cash_val, online_val


def _build_transaction_payload(transaction: models.Transaction, db: Session):
    item_rows = (
        db.query(
            models.TransactionItem,
            models.Product.model_name,
            models.ProductBatch.id,
            models.ProductBatch.received_at,
            models.ProductBatch.unit_cost,
        )
        .outerjoin(models.Product, models.Product.id == models.TransactionItem.product_id)
        .outerjoin(
            models.SaleBatchAllocation,
            models.SaleBatchAllocation.transaction_item_id == models.TransactionItem.id,
        )
        .outerjoin(models.ProductBatch, models.ProductBatch.id == models.SaleBatchAllocation.batch_id)
        .filter(models.TransactionItem.transaction_id == transaction.id)
        .all()
    )

    items = []
    for item, product_name, batch_id, received_at, batch_unit_cost in item_rows:
        items.append({
            "product_id": item.product_id,
            "product_name": product_name,
            "quantity": item.quantity,
            "unit_price": item.unit_price,
            "batch_id": batch_id,
            "batch_label": (
                f"Received {received_at.strftime('%Y-%m-%d')} · Cost ₹{batch_unit_cost:,.2f}"
                if received_at and batch_unit_cost is not None
                else None
            ),
        })

    exchange_details = None
    if transaction.type == "EXCHANGE":
        from routers.exchanges import serialize_exchange

        exchange = db.query(models.ExchangeBill).filter(
            models.ExchangeBill.transaction_id == transaction.id
        ).first()
        if exchange:
            exchange_details = serialize_exchange(exchange)
            items = [
                {
                    "id": item["id"],
                    "product_id": item["product_id"],
                    "product_name": item["product_name"],
                    "model_no": item["model_no"],
                    "quantity": item["quantity"],
                    "unit_price": item["unit_price"],
                    "total_price": item["total_price"],
                    "exchange_side": item["direction"],
                    "batch_label": (
                        f"Received {item['batch_received_at'][:10]} · Cost ₹{item['cost_price']:,.2f}"
                        if item["batch_received_at"]
                        else None
                    ),
                }
                for item in exchange_details["returned_items"] + exchange_details["given_items"]
            ]

    cash_val, online_val = _extract_txn_split(transaction)

    payload = {
        "id": transaction.id,
        "stakeholder_id": transaction.stakeholder_id,
        "user_id": transaction.user_id,
        "type": transaction.type,
        "total_amount": transaction.total_amount,
        "paid_amount": transaction.paid_amount,
        "cash_paid": cash_val,
        "online_paid": online_val,
        "payment_mode": transaction.payment_mode,
        "created_at": transaction.created_at,
        "items": items,
    }
    if exchange_details:
        payload["exchange_details"] = exchange_details
    return payload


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

    if not sale_data.items:
        raise HTTPException(status_code=400, detail="Add at least one item before recording a sale.")
    ensure_inventory_batches(db, [item.product_id for item in sale_data.items])

    resolved_paid, cash_amt, online_amt, resolved_mode = _resolve_payment_split(
        sale_data.paid_amount if sale_data.paid_amount is not None else sale_data.total_amount,
        sale_data.payment_mode,
        sale_data.cash_paid,
        sale_data.online_paid,
    )

    # 2. Create the Master Transaction Record
    new_transaction = models.Transaction(
        stakeholder_id=customer_id,
        user_id=current_user.id,
        type="SALE",
        total_amount=sale_data.total_amount,
        paid_amount=resolved_paid,
        cash_paid=cash_amt,
        online_paid=online_amt,
        payment_mode=resolved_mode,
        created_at=sale_data.created_at or datetime.datetime.utcnow(),
    )
    db.add(new_transaction)
    db.flush() # Secure the ID before moving to items

    # 3. Process Items
    for item in sale_data.items:
        product = db.query(models.Product).filter(models.Product.id == item.product_id).first()
        
        if not product:
            db.rollback()
            raise HTTPException(status_code=404, detail=f"Product ID {item.product_id} not found")
        if item.quantity <= 0:
            db.rollback()
            raise HTTPException(status_code=400, detail="Sale item quantities must be greater than zero.")
        if item.batch_id is None:
            db.rollback()
            raise HTTPException(status_code=400, detail=f"Select a stock batch for {product.model_name}.")
        batch = db.query(models.ProductBatch).filter(
            models.ProductBatch.id == item.batch_id,
            models.ProductBatch.product_id == product.id,
        ).first()
        if not batch:
            db.rollback()
            raise HTTPException(status_code=404, detail=f"Selected stock batch for {product.model_name} was not found.")

        # A. Stock Check
        if product.current_stock < item.quantity:
            db.rollback()
            raise HTTPException(status_code=400, detail=f"Insufficient stock for {product.model_name}")
        if batch.quantity_remaining < item.quantity:
            db.rollback()
            raise HTTPException(
                status_code=400,
                detail=f"Only {batch.quantity_remaining} unit(s) remain in the selected {product.model_name} batch.",
            )

        # B. Loss Prevention Warning (Console only, doesn't stop the sale)
        if item.unit_price < product.min_selling_price:
            print(f"⚠️ LOSS WARNING: {product.model_name} sold below min price by {current_user.username}")

        # C. Update Stock Level
        product.current_stock -= item.quantity
        batch.quantity_remaining -= item.quantity

        # D. Record Sale Item with cost snapshot for true profit calculation
        sale_item = models.TransactionItem(
            transaction_id=new_transaction.id,
            product_id=item.product_id,
            quantity=item.quantity,
            unit_price=item.unit_price,
            cost_price_at_sale=batch.unit_cost,
        )
        db.add(sale_item)
        db.flush()
        db.add(models.SaleBatchAllocation(
            transaction_item_id=sale_item.id,
            batch_id=batch.id,
            quantity=item.quantity,
        ))

        # E. Audit Trail (Stock Log)
        db.add(models.StockLog(
            product_id=item.product_id,
            change_amount=-item.quantity,
            reason=f"SALE: Bill #{new_transaction.id} to {customer.name}"
        ))

    # 4. Update Balance (Debt/Udhaar Logic)
    # Retail customers usually pay full, but if they don't, it tracks against ID 1
    balance_due = sale_data.total_amount - resolved_paid
    if balance_due > 0:
        customer.balance += balance_due

    # 5. Update System Balances (Cash/Bank)
    balance = db.query(models.SystemBalance).first()
    if not balance:
        balance = models.SystemBalance(cash_balance=0.0, bank_balance=0.0)
        db.add(balance)

    if cash_amt > 0:
        balance.cash_balance += cash_amt
    if online_amt > 0:
        balance.bank_balance += online_amt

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
    old_cash, old_online = _extract_txn_split(txn)
    old_debt = old_total - old_paid

    if payload.created_at:
        txn.created_at = payload.created_at

    new_total = payload.total_amount if payload.total_amount is not None else old_total
    if payload.cash_paid is not None or payload.online_paid is not None:
        new_paid, new_cash, new_online, new_mode = _resolve_payment_split(
            payload.paid_amount,
            payload.payment_mode or txn.payment_mode,
            payload.cash_paid if payload.cash_paid is not None else old_cash,
            payload.online_paid if payload.online_paid is not None else old_online,
        )
    else:
        new_paid, new_cash, new_online, new_mode = _resolve_payment_split(
            payload.paid_amount if payload.paid_amount is not None else old_paid,
            payload.payment_mode or txn.payment_mode,
            None,
            None,
        )

    new_debt = new_total - new_paid

    debt_diff = new_debt - old_debt

    txn.total_amount = new_total
    txn.paid_amount = new_paid
    txn.cash_paid = new_cash
    txn.online_paid = new_online
    txn.payment_mode = new_mode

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

    # Update system balances accurately for Cash & Online split changes
    cash_diff = new_cash - old_cash
    online_diff = new_online - old_online
    if cash_diff != 0 or online_diff != 0:
        balance = db.query(models.SystemBalance).first()
        if balance:
            multiplier = 1 if txn.type == "SALE" else -1
            balance.cash_balance += cash_diff * multiplier
            balance.bank_balance += online_diff * multiplier

    db.commit()
    db.refresh(txn)

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Transaction updated successfully", "transaction_id": txn.id}


@transactions_router.delete("/{transaction_id}")
def delete_transaction(
    transaction_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    txn = db.query(models.Transaction).filter(models.Transaction.id == transaction_id).first()
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found")

    # 1. Reverse stock for all items in this transaction
    items = db.query(models.TransactionItem).filter(models.TransactionItem.transaction_id == transaction_id).all()
    for item in items:
        product = db.query(models.Product).filter(models.Product.id == item.product_id).first()
        if product:
            if txn.type == "SALE":
                product.current_stock += item.quantity
                db.add(models.StockLog(
                    product_id=product.id,
                    change_amount=item.quantity,
                    reason=f"DELETED SALE #{txn.id} by {current_user.username}",
                ))
            elif txn.type == "PURCHASE":
                product.current_stock = max(0, product.current_stock - item.quantity)
                db.add(models.StockLog(
                    product_id=product.id,
                    change_amount=-item.quantity,
                    reason=f"DELETED PURCHASE #{txn.id} by {current_user.username}",
                ))
        db.delete(item)

    # 2. Reverse stakeholder balance
    debt = (txn.total_amount or 0.0) - (txn.paid_amount or 0.0)
    if debt != 0 and txn.stakeholder:
        if txn.type == "SALE":
            txn.stakeholder.balance = round(txn.stakeholder.balance - debt, 2)
        elif txn.type == "PURCHASE":
            txn.stakeholder.balance = round(txn.stakeholder.balance + debt, 2)

    # 3. Reverse system cash/bank balances
    cash_val, online_val = _extract_txn_split(txn)
    if cash_val != 0 or online_val != 0:
        balance = db.query(models.SystemBalance).first()
        if balance:
            multiplier = 1 if txn.type == "SALE" else -1
            balance.cash_balance -= cash_val * multiplier
            balance.bank_balance -= online_val * multiplier

    # 4. Remove linked PurchaseBill record if present
    db.query(models.PurchaseBill).filter(models.PurchaseBill.transaction_id == transaction_id).delete()

    # 5. Delete transaction
    db.delete(txn)
    db.commit()

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Transaction deleted and stock/balances reversed", "transaction_id": transaction_id}


def _reverse_transaction_balances(db: Session, txn: models.Transaction):
    balance = db.query(models.SystemBalance).first()
    if txn.type == "EXCHANGE":
        if balance:
            balance.cash_balance -= float(txn.cash_paid or 0.0)
        return

    cash_paid, online_paid = _extract_txn_split(txn)
    if balance:
        if txn.type == "SALE":
            balance.cash_balance -= cash_paid
            balance.bank_balance -= online_paid
        else:
            balance.cash_balance += cash_paid
            balance.bank_balance += online_paid

    if txn.stakeholder:
        debt = float(txn.total_amount or 0.0) - float(txn.paid_amount or 0.0)
        if txn.type == "SALE":
            txn.stakeholder.balance -= debt
        else:
            txn.stakeholder.balance += debt


@transactions_router.delete("/{transaction_id}")
def delete_transaction(
    transaction_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    txn = db.query(models.Transaction).filter(
        models.Transaction.id == transaction_id
    ).first()
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    transaction_type = txn.type

    if txn.type == "SALE":
        linked_exchange = db.query(models.ExchangeBill.id).filter(
            models.ExchangeBill.original_transaction_id == txn.id
        ).first()
        if linked_exchange:
            raise HTTPException(
                status_code=409,
                detail="Cannot delete a sale with linked exchange records.",
            )

        items = db.query(models.TransactionItem).filter(
            models.TransactionItem.transaction_id == txn.id
        ).all()
        ensure_inventory_batches(db, list({item.product_id for item in items}))
        db.flush()

        for item in items:
            product = db.query(models.Product).filter(
                models.Product.id == item.product_id
            ).first()
            if not product:
                raise HTTPException(status_code=409, detail="A sold product no longer exists.")

            allocation = db.query(models.SaleBatchAllocation).filter(
                models.SaleBatchAllocation.transaction_item_id == item.id
            ).first()
            if allocation:
                if allocation.quantity != item.quantity:
                    raise HTTPException(
                        status_code=409,
                        detail="Cannot safely restore stock for a sale with mismatched batch allocation.",
                    )
                batch = db.query(models.ProductBatch).filter(
                    models.ProductBatch.id == allocation.batch_id
                ).first()
                if not batch:
                    raise HTTPException(status_code=409, detail="The sale's stock batch no longer exists.")
                batch.quantity_remaining += item.quantity
                db.delete(allocation)
            else:
                db.add(models.ProductBatch(
                    product_id=product.id,
                    received_at=txn.created_at or datetime.datetime.utcnow(),
                    unit_cost=item.cost_price_at_sale or 0.0,
                    quantity_received=item.quantity,
                    quantity_remaining=item.quantity,
                    source="SALE_REVERSAL",
                ))

            product.current_stock += item.quantity
            db.add(models.StockLog(
                product_id=product.id,
                change_amount=item.quantity,
                reason=f"DELETE SALE #{txn.id}",
            ))

    elif txn.type == "PURCHASE":
        batches = db.query(models.ProductBatch).filter(
            models.ProductBatch.purchase_transaction_id == txn.id
        ).all()
        items = db.query(models.TransactionItem).filter(
            models.TransactionItem.transaction_id == txn.id
        ).all()
        if items and not batches:
            raise HTTPException(
                status_code=409,
                detail="Cannot safely delete this purchase because its stock batches are not recorded.",
            )

        for batch in batches:
            if batch.quantity_remaining != batch.quantity_received:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete this purchase because some of its stock has changed or been used.",
                )
            if db.query(models.SaleBatchAllocation.id).filter(
                models.SaleBatchAllocation.batch_id == batch.id
            ).first():
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete this purchase because its stock is referenced by a sale.",
                )
            if db.query(models.ExchangeBillItem.id).filter(
                models.ExchangeBillItem.batch_id == batch.id
            ).first():
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete this purchase because its stock is referenced by an exchange.",
                )
            product = db.query(models.Product).filter(
                models.Product.id == batch.product_id
            ).first()
            if not product or product.current_stock < batch.quantity_remaining:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot safely reverse the stock for this purchase.",
                )

        for batch in batches:
            product = db.query(models.Product).filter(
                models.Product.id == batch.product_id
            ).first()
            product.current_stock -= batch.quantity_remaining
            db.add(models.StockLog(
                product_id=product.id,
                change_amount=-batch.quantity_remaining,
                reason=f"DELETE PURCHASE #{txn.id}",
            ))
            db.delete(batch)

        bill = db.query(models.PurchaseBill).filter(
            models.PurchaseBill.transaction_id == txn.id
        ).first()
        if bill:
            db.delete(bill)

    elif txn.type == "EXCHANGE":
        exchange = db.query(models.ExchangeBill).filter(
            models.ExchangeBill.transaction_id == txn.id
        ).first()
        if not exchange:
            raise HTTPException(status_code=409, detail="Exchange details are missing.")

        exchange_items = list(exchange.items)
        for item in exchange_items:
            if not item.batch_id or not item.batch or not item.product:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot safely reverse this exchange because a stock batch is missing.",
                )
            if item.direction not in {"GIVEN", "RETURNED"}:
                raise HTTPException(status_code=409, detail="Exchange has an unsupported stock movement.")

        for item in exchange_items:
            if item.direction != "GIVEN":
                continue
            item.batch.quantity_remaining += item.quantity
            item.product.current_stock += item.quantity
            db.add(models.StockLog(
                product_id=item.product_id,
                change_amount=item.quantity,
                reason=f"DELETE EXCHANGE #{exchange.id}: GIVEN",
            ))

        for item in exchange_items:
            if item.direction != "RETURNED":
                continue
            if (
                item.batch.quantity_remaining < item.quantity
                or item.product.current_stock < item.quantity
            ):
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete this exchange because returned stock has since been used.",
                )
            item.batch.quantity_remaining -= item.quantity
            item.product.current_stock -= item.quantity
            db.add(models.StockLog(
                product_id=item.product_id,
                change_amount=-item.quantity,
                reason=f"DELETE EXCHANGE #{exchange.id}: RETURNED",
            ))

        db.delete(exchange)

    else:
        raise HTTPException(
            status_code=409,
            detail=f"Deleting transactions of type {txn.type} is not supported.",
        )

    _reverse_transaction_balances(db, txn)
    db.query(models.TransactionItem).filter(
        models.TransactionItem.transaction_id == txn.id
    ).delete(synchronize_session=False)
    db.delete(txn)
    db.commit()

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as exc:
        print(f"Failed to refresh stock cache after transaction deletion: {exc}")

    return {"message": f"{transaction_type.title()} transaction deleted and balances reversed."}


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

    if type_filter and type_filter.upper() in ("SALE", "PURCHASE", "EXCHANGE"):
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
    exchange_bills = db.query(models.ExchangeBill).filter(
        models.ExchangeBill.transaction_id.in_(txn_ids)
    ).all()
    exchange_bill_no_map = {b.transaction_id: f"EXCH-{b.id}" for b in exchange_bills}

    result = []
    total_inflow = 0.0
    total_outflow = 0.0

    for txn in transactions:
        payload = _build_transaction_payload(txn, db)
        payload["bill_no"] = (
            exchange_bill_no_map.get(txn.id)
            if txn.type == "EXCHANGE"
            else bill_no_map.get(txn.id) or f"INV-TXN-{txn.id}"
        )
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

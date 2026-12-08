import datetime
import math
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

import auth, database, models, schemas
from inventory_batches import ensure_inventory_batches

router = APIRouter(prefix="/exchanges", tags=["exchanges"])


def _parse_exchange_date(value: str) -> datetime.datetime:
    try:
        return datetime.datetime.strptime(value.strip(), "%Y-%m-%d")
    except (AttributeError, ValueError):
        raise HTTPException(status_code=400, detail="Exchange date must use YYYY-MM-DD format.")


def _sale_bill_no(transaction_id: int) -> str:
    return f"INV-TXN-{transaction_id}"


def serialize_exchange(exchange: models.ExchangeBill) -> dict:
    original = exchange.original_transaction
    returned_items = []
    given_items = []
    returned_total = returned_cost_total = 0.0
    given_total = given_cost_total = 0.0

    for item in exchange.items:
        item_total = round(item.unit_price * item.quantity, 2)
        serialized_item = {
            "id": item.id,
            "product_id": item.product_id,
            "product_name": item.product.model_name if item.product else f"Product {item.product_id}",
            "model_no": item.product.model_no if item.product else None,
            "direction": item.direction,
            "batch_id": item.batch_id,
            "batch_received_at": item.batch.received_at.isoformat() if item.batch else None,
            "quantity": item.quantity,
            "unit_price": round(item.unit_price, 2),
            "cost_price": round(item.cost_price, 2),
            "total_price": item_total,
            "original_transaction_item_id": item.original_transaction_item_id,
        }
        if item.direction == "RETURNED":
            returned_items.append(serialized_item)
            returned_total += item_total
            returned_cost_total += item.cost_price * item.quantity
        else:
            given_items.append(serialized_item)
            given_total += item_total
            given_cost_total += item.cost_price * item.quantity

    cash_taken = round(exchange.cash_taken or 0.0, 2)
    cash_given = round(exchange.cash_given or 0.0, 2)
    customer_side_total = round(returned_total + cash_taken, 2)
    shop_side_total = round(given_total + cash_given, 2)
    cash_net = round(cash_taken - cash_given, 2)

    return {
        "id": exchange.id,
        "transaction_id": exchange.transaction_id,
        "bill_no": f"EXCH-{exchange.id}",
        "original_transaction_id": exchange.original_transaction_id,
        "original_bill_no": _sale_bill_no(exchange.original_transaction_id),
        "original_sale_date": original.created_at.isoformat() if original and original.created_at else None,
        "customer_id": exchange.customer_id,
        "customer_name": exchange.customer.name if exchange.customer else "Walk-in Customer",
        "exchange_date": exchange.exchange_date.isoformat(),
        "cash_taken": cash_taken,
        "cash_given": cash_given,
        "cash_net": cash_net,
        "returned_items": returned_items,
        "given_items": given_items,
        "returned_total": round(returned_total, 2),
        "given_total": round(given_total, 2),
        "customer_side_total": customer_side_total,
        "shop_side_total": shop_side_total,
        "difference_to_balance": round(shop_side_total - customer_side_total, 2),
        "profit_adjustment": round(cash_net + returned_cost_total - given_cost_total, 2),
        "note": exchange.note,
    }


@router.get("/eligible-sales")
def list_eligible_sales(
    date: str = Query(..., description="Sale date in YYYY-MM-DD format"),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    start_date = _parse_exchange_date(date)
    end_date = start_date + datetime.timedelta(days=1)
    sales = (
        db.query(models.Transaction)
        .options(joinedload(models.Transaction.items), joinedload(models.Transaction.stakeholder))
        .filter(
            models.Transaction.type == "SALE",
            models.Transaction.created_at >= start_date,
            models.Transaction.created_at < end_date,
        )
        .order_by(models.Transaction.created_at.desc(), models.Transaction.id.desc())
        .all()
    )
    if not sales:
        return []

    item_ids = [item.id for sale in sales for item in sale.items]
    returned_quantities = {}
    if item_ids:
        returned_quantities = dict(
            db.query(
                models.ExchangeBillItem.original_transaction_item_id,
                func.sum(models.ExchangeBillItem.quantity),
            )
            .filter(
                models.ExchangeBillItem.direction == "RETURNED",
                models.ExchangeBillItem.original_transaction_item_id.in_(item_ids),
            )
            .group_by(models.ExchangeBillItem.original_transaction_item_id)
            .all()
        )
    batch_by_item_id = {}
    if item_ids:
        batch_by_item_id = {
            allocation.transaction_item_id: batch
            for allocation, batch in db.query(models.SaleBatchAllocation, models.ProductBatch)
            .join(models.ProductBatch, models.ProductBatch.id == models.SaleBatchAllocation.batch_id)
            .filter(models.SaleBatchAllocation.transaction_item_id.in_(item_ids))
            .all()
        }

    result = []
    for sale in sales:
        items = []
        for item in sale.items:
            remaining_quantity = item.quantity - int(returned_quantities.get(item.id, 0) or 0)
            if remaining_quantity <= 0:
                continue
            product = item.product
            batch = batch_by_item_id.get(item.id)
            items.append({
                "id": item.id,
                "product_id": item.product_id,
                "product_name": product.model_name if product else f"Product {item.product_id}",
                "model_no": product.model_no if product else None,
                "quantity": item.quantity,
                "remaining_quantity": remaining_quantity,
                "unit_price": round(item.unit_price, 2),
                "cost_price_at_sale": round(item.cost_price_at_sale or 0.0, 2),
                "batch_id": batch.id if batch else None,
                "batch_received_at": batch.received_at.isoformat() if batch else None,
                "batch_unit_cost": round(batch.unit_cost, 2) if batch else None,
                "batch_quantity_remaining": batch.quantity_remaining if batch else 0,
            })
        if items:
            result.append({
                "id": sale.id,
                "bill_no": _sale_bill_no(sale.id),
                "sale_date": sale.created_at.isoformat(),
                "customer_id": sale.stakeholder_id,
                "customer_name": sale.stakeholder.name if sale.stakeholder else "Walk-in Customer",
                "items": items,
            })
    return result


@router.get("/")
def list_exchanges(
    date: Optional[str] = Query(None, description="Exchange date in YYYY-MM-DD format"),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    query = db.query(models.ExchangeBill).options(
        joinedload(models.ExchangeBill.original_transaction),
        joinedload(models.ExchangeBill.customer),
        joinedload(models.ExchangeBill.items).joinedload(models.ExchangeBillItem.product),
        joinedload(models.ExchangeBill.items).joinedload(models.ExchangeBillItem.batch),
    )
    if date:
        start_date = _parse_exchange_date(date)
        query = query.filter(
            models.ExchangeBill.exchange_date >= start_date,
            models.ExchangeBill.exchange_date < start_date + datetime.timedelta(days=1),
        )
    exchanges = query.order_by(
        models.ExchangeBill.exchange_date.desc(),
        models.ExchangeBill.id.desc(),
    ).all()
    return [serialize_exchange(exchange) for exchange in exchanges]


@router.post("/")
def record_exchange(
    payload: schemas.ExchangeCreate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    if not payload.returned_items or not payload.given_items:
        raise HTTPException(status_code=400, detail="Add at least one returned item and one replacement item.")
    if not math.isfinite(payload.cash_taken) or not math.isfinite(payload.cash_given):
        raise HTTPException(status_code=400, detail="Cash amounts must be valid numbers.")
    if payload.cash_taken < 0 or payload.cash_given < 0:
        raise HTTPException(status_code=400, detail="Cash amounts cannot be negative.")

    original_sale = db.query(models.Transaction).filter(
        models.Transaction.id == payload.original_transaction_id,
        models.Transaction.type == "SALE",
    ).first()
    if not original_sale:
        raise HTTPException(status_code=404, detail="Original sale bill not found.")
    if not original_sale.stakeholder_id:
        raise HTTPException(status_code=400, detail="The original sale does not have a customer.")

    exchange_date = _parse_exchange_date(payload.exchange_date)
    original_items = {
        item.id: item
        for item in db.query(models.TransactionItem)
        .filter(models.TransactionItem.transaction_id == original_sale.id)
        .all()
    }
    ensure_inventory_batches(db, [item.product_id for item in original_items.values()])

    requested_return_quantities = {}
    for item in payload.returned_items:
        if item.quantity <= 0:
            raise HTTPException(status_code=400, detail="Returned item quantities must be greater than zero.")
        if item.original_transaction_item_id not in original_items:
            raise HTTPException(status_code=400, detail="Every returned item must belong to the selected sale bill.")
        requested_return_quantities[item.original_transaction_item_id] = (
            requested_return_quantities.get(item.original_transaction_item_id, 0) + item.quantity
        )

    already_returned = {}
    if requested_return_quantities:
        already_returned = dict(
            db.query(
                models.ExchangeBillItem.original_transaction_item_id,
                func.sum(models.ExchangeBillItem.quantity),
            )
            .filter(
                models.ExchangeBillItem.direction == "RETURNED",
                models.ExchangeBillItem.original_transaction_item_id.in_(requested_return_quantities),
            )
            .group_by(models.ExchangeBillItem.original_transaction_item_id)
            .all()
        )

    for original_item_id, requested_quantity in requested_return_quantities.items():
        sale_item = original_items[original_item_id]
        remaining_quantity = sale_item.quantity - int(already_returned.get(original_item_id, 0) or 0)
        if requested_quantity > remaining_quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Only {remaining_quantity} unit(s) remain eligible to return for sale item #{original_item_id}.",
            )

    returned_quantities_by_product = {}
    returned_quantities_by_batch = {}
    returned_products = {}
    return_allocations = {}
    if requested_return_quantities:
        return_allocations = {
            allocation.transaction_item_id: allocation
            for allocation in db.query(models.SaleBatchAllocation)
            .filter(models.SaleBatchAllocation.transaction_item_id.in_(requested_return_quantities))
            .all()
        }
    for original_item_id, quantity in requested_return_quantities.items():
        sale_item = original_items[original_item_id]
        allocation = return_allocations.get(original_item_id)
        if allocation:
            returned_quantities_by_batch[allocation.batch_id] = (
                returned_quantities_by_batch.get(allocation.batch_id, 0) + quantity
            )
        product = returned_products.get(sale_item.product_id)
        if product is None:
            product = db.query(models.Product).filter(models.Product.id == sale_item.product_id).first()
            if not product:
                raise HTTPException(status_code=404, detail=f"Returned product #{sale_item.product_id} not found.")
            returned_products[sale_item.product_id] = product
        returned_quantities_by_product[sale_item.product_id] = (
            returned_quantities_by_product.get(sale_item.product_id, 0) + quantity
        )

    products = {}
    given_batches = {}
    given_quantities = {}
    given_batch_quantities = {}
    for item in payload.given_items:
        if item.quantity <= 0:
            raise HTTPException(status_code=400, detail="Replacement item quantities must be greater than zero.")
        if not math.isfinite(item.unit_price) or item.unit_price < 0:
            raise HTTPException(status_code=400, detail="Replacement item prices must be valid and non-negative.")
        product = products.get(item.product_id)
        if product is None:
            product = db.query(models.Product).filter(models.Product.id == item.product_id).first()
            if not product:
                raise HTTPException(status_code=404, detail=f"Replacement product #{item.product_id} not found.")
            products[item.product_id] = product
        given_quantities[item.product_id] = given_quantities.get(item.product_id, 0) + item.quantity
        batch = db.query(models.ProductBatch).filter(
            models.ProductBatch.id == item.batch_id,
            models.ProductBatch.product_id == item.product_id,
        ).first()
        if not batch:
            raise HTTPException(status_code=404, detail=f"Selected batch for {product.model_name} was not found.")
        given_batches[item.batch_id] = batch
        given_batch_quantities[item.batch_id] = given_batch_quantities.get(item.batch_id, 0) + item.quantity

    for product_id, requested_quantity in given_quantities.items():
        product = products[product_id]
        available_quantity = product.current_stock + returned_quantities_by_product.get(product_id, 0)
        if available_quantity < requested_quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock for {product.model_name}; only {available_quantity} unit(s) available.",
            )

    for batch_id, requested_quantity in given_batch_quantities.items():
        batch = given_batches[batch_id]
        available_quantity = batch.quantity_remaining + returned_quantities_by_batch.get(batch_id, 0)
        if available_quantity < requested_quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Only {available_quantity} unit(s) remain in the selected {batch.product.model_name} batch.",
            )

    cash_taken = round(payload.cash_taken, 2)
    cash_given = round(payload.cash_given, 2)
    cash_net = round(cash_taken - cash_given, 2)
    given_value = sum(item.unit_price * item.quantity for item in payload.given_items)
    shop_side_total = round(given_value + cash_given, 2)
    transaction = models.Transaction(
        stakeholder_id=original_sale.stakeholder_id,
        user_id=current_user.id,
        type="EXCHANGE",
        total_amount=shop_side_total,
        paid_amount=shop_side_total,
        cash_paid=cash_net,
        online_paid=0.0,
        payment_mode="CASH",
        created_at=exchange_date,
    )
    db.add(transaction)
    db.flush()

    exchange = models.ExchangeBill(
        transaction_id=transaction.id,
        original_transaction_id=original_sale.id,
        customer_id=original_sale.stakeholder_id,
        exchange_date=exchange_date,
        cash_taken=cash_taken,
        cash_given=cash_given,
        note=payload.note.strip() if payload.note and payload.note.strip() else None,
    )
    db.add(exchange)
    db.flush()

    for original_item_id, quantity in requested_return_quantities.items():
        sale_item = original_items[original_item_id]
        product = returned_products[sale_item.product_id]
        allocation = return_allocations.get(original_item_id)
        if allocation:
            batch = db.query(models.ProductBatch).filter(
                models.ProductBatch.id == allocation.batch_id
            ).first()
        else:
            batch = models.ProductBatch(
                product_id=product.id,
                received_at=exchange_date,
                unit_cost=round(sale_item.cost_price_at_sale or 0.0, 2),
                quantity_received=sale_item.quantity,
                quantity_remaining=0,
                source="EXCHANGE_RETURN",
            )
            db.add(batch)
            db.flush()
            db.add(models.SaleBatchAllocation(
                transaction_item_id=sale_item.id,
                batch_id=batch.id,
                quantity=sale_item.quantity,
            ))
        if not batch:
            raise HTTPException(status_code=404, detail="The original stock batch for this returned item was not found.")
        batch.quantity_remaining += quantity
        product.current_stock += quantity
        db.add(models.ExchangeBillItem(
            exchange_id=exchange.id,
            original_transaction_item_id=sale_item.id,
            product_id=product.id,
            batch_id=batch.id,
            direction="RETURNED",
            quantity=quantity,
            unit_price=round(sale_item.unit_price, 2),
            cost_price=round(sale_item.cost_price_at_sale or 0.0, 2),
        ))
        db.add(models.StockLog(
            product_id=product.id,
            change_amount=quantity,
            reason=f"EXCHANGE #{exchange.id}: RETURNED",
            timestamp=exchange_date,
        ))

    for item in payload.given_items:
        product = products[item.product_id]
        batch = given_batches[item.batch_id]
        batch.quantity_remaining -= item.quantity
        product.current_stock -= item.quantity
        db.add(models.ExchangeBillItem(
            exchange_id=exchange.id,
            product_id=product.id,
            batch_id=batch.id,
            direction="GIVEN",
            quantity=item.quantity,
            unit_price=round(item.unit_price, 2),
            cost_price=round(batch.unit_cost, 2),
        ))
        db.add(models.StockLog(
            product_id=product.id,
            change_amount=-item.quantity,
            reason=f"EXCHANGE #{exchange.id}: GIVEN",
            timestamp=exchange_date,
        ))

    balance = db.query(models.SystemBalance).first()
    if not balance:
        settings = db.query(models.SystemSettings).first()
        balance = models.SystemBalance(
            cash_balance=(settings.initial_cash_balance or 0.0) if settings else 0.0,
            bank_balance=(settings.initial_online_balance or 0.0) if settings else 0.0,
        )
        db.add(balance)
    balance.cash_balance += cash_net

    db.commit()
    db.refresh(exchange)

    from routers.finances import refresh_stock_value_cache
    refresh_stock_value_cache(db, [exchange_date])

    return serialize_exchange(exchange)

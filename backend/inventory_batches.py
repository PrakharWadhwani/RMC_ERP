import datetime
from typing import Optional, Sequence

from sqlalchemy import func
from sqlalchemy.orm import Session

import models


def _create_batch(
    db: Session,
    product: models.Product,
    quantity: int,
    unit_cost: float,
    received_at: datetime.datetime,
    source: str,
    purchase_transaction_id: Optional[int] = None,
    remaining_quantity: Optional[int] = None,
) -> models.ProductBatch:
    batch = models.ProductBatch(
        product_id=product.id,
        purchase_transaction_id=purchase_transaction_id,
        received_at=received_at,
        unit_cost=unit_cost,
        quantity_received=quantity,
        quantity_remaining=quantity if remaining_quantity is None else remaining_quantity,
        source=source,
    )
    db.add(batch)
    return batch


def prune_orphan_sale_batch_allocations(db: Session) -> int:
    orphan_allocations = (
        db.query(models.SaleBatchAllocation)
        .outerjoin(
            models.TransactionItem,
            models.TransactionItem.id == models.SaleBatchAllocation.transaction_item_id,
        )
        .filter(models.TransactionItem.id.is_(None))
        .all()
    )
    for allocation in orphan_allocations:
        db.delete(allocation)
    return len(orphan_allocations)


def ensure_inventory_batches(db: Session, product_ids: Optional[Sequence[int]] = None) -> None:
    legacy_sales = (
        db.query(models.TransactionItem, models.Transaction.created_at)
        .join(models.Transaction, models.TransactionItem.transaction_id == models.Transaction.id)
        .outerjoin(
            models.SaleBatchAllocation,
            models.SaleBatchAllocation.transaction_item_id == models.TransactionItem.id,
        )
        .filter(
            models.Transaction.type == "SALE",
            models.SaleBatchAllocation.id.is_(None),
        )
    )
    if product_ids is not None:
        legacy_sales = legacy_sales.filter(models.TransactionItem.product_id.in_(product_ids))

    for sale_item, sale_date in legacy_sales.all():
        legacy_batch = _create_batch(
            db,
            sale_item.product,
            sale_item.quantity,
            sale_item.cost_price_at_sale or 0.0,
            sale_date or datetime.datetime.utcnow(),
            "LEGACY_SALE_RECONCILED",
            remaining_quantity=0,
        )
        db.flush()
        db.add(models.SaleBatchAllocation(
            transaction_item_id=sale_item.id,
            batch_id=legacy_batch.id,
            quantity=sale_item.quantity,
        ))

    # Older startup backfills mistakenly left sold legacy quantities available.
    # Reclassify them once, then reconcile the true on-hand quantity below.
    legacy_batch_query = db.query(models.ProductBatch).filter(
        models.ProductBatch.source == "LEGACY_SALE"
    )
    if product_ids is not None:
        legacy_batch_query = legacy_batch_query.filter(
            models.ProductBatch.product_id.in_(product_ids)
        )
    legacy_batches = legacy_batch_query.all()
    for batch in legacy_batches:
        batch.quantity_remaining = 0
        batch.source = "LEGACY_SALE_RECONCILED"

    db.flush()
    products = db.query(models.Product)
    if product_ids is not None:
        products = products.filter(models.Product.id.in_(product_ids))
    for product in products.all():
        batch_quantity = db.query(
            func.coalesce(func.sum(models.ProductBatch.quantity_remaining), 0)
        ).filter(models.ProductBatch.product_id == product.id).scalar()
        difference = product.current_stock - int(batch_quantity or 0)
        if difference > 0:
            has_available_batch = db.query(models.ProductBatch.id).filter(
                models.ProductBatch.product_id == product.id,
                models.ProductBatch.quantity_remaining > 0,
            ).first() is not None
            source = "STOCK_ADJUSTMENT" if has_available_batch else "OPENING"
            received_at = datetime.datetime.utcnow()
            if source == "OPENING" and product.added_date:
                received_at = product.added_date
            _create_batch(
                db,
                product,
                difference,
                product.cost_price or 0.0,
                received_at,
                source,
            )
        elif difference < 0:
            remaining_to_remove = -difference
            batches = (
                db.query(models.ProductBatch)
                .filter(
                    models.ProductBatch.product_id == product.id,
                    models.ProductBatch.quantity_remaining > 0,
                )
                .order_by(models.ProductBatch.received_at.asc(), models.ProductBatch.id.asc())
                .all()
            )
            for batch in batches:
                removed = min(batch.quantity_remaining, remaining_to_remove)
                batch.quantity_remaining -= removed
                remaining_to_remove -= removed
                if remaining_to_remove == 0:
                    break
    db.flush()


def adjust_product_stock(
    db: Session,
    product: models.Product,
    target_stock: int,
    source: str = "MANUAL_ADJUSTMENT",
) -> int:
    ensure_inventory_batches(db, [product.id])
    difference = target_stock - product.current_stock
    if difference > 0:
        _create_batch(
            db,
            product,
            difference,
            product.cost_price or 0.0,
            datetime.datetime.utcnow(),
            source,
        )
    elif difference < 0:
        remaining_to_remove = -difference
        batches = (
            db.query(models.ProductBatch)
            .filter(
                models.ProductBatch.product_id == product.id,
                models.ProductBatch.quantity_remaining > 0,
            )
            .order_by(models.ProductBatch.received_at.asc(), models.ProductBatch.id.asc())
            .all()
        )
        for batch in batches:
            removed = min(batch.quantity_remaining, remaining_to_remove)
            batch.quantity_remaining -= removed
            remaining_to_remove -= removed
            if remaining_to_remove == 0:
                break
        if remaining_to_remove > 0:
            raise ValueError("The requested stock correction exceeds available batch quantities.")

    product.current_stock = target_stock
    return difference

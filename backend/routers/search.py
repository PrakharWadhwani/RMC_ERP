from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import or_, String, cast, case
import models, database, auth

router = APIRouter(prefix="/search", tags=["search"])


def _product_payload(product: models.Product, category_name: str | None = None):
    return {
        "id": product.id,
        "brand": product.brand,
        "model_name": product.model_name,
        "model_no": product.model_no,
        "current_stock": product.current_stock,
        "cost_price": product.cost_price,
        "min_selling_price": product.min_selling_price,
        "category_id": product.category_id,
        "category_name": category_name,
        "image_url": product.image_url,
        "added_date": product.added_date,
    }


def _stakeholder_payload(stakeholder: models.Stakeholder):
    return {
        "id": stakeholder.id,
        "name": stakeholder.name,
        "phone_no": stakeholder.phone_no,
        "type": stakeholder.type,
        "is_wholesale": stakeholder.is_wholesale,
        "balance": stakeholder.balance,
    }


def _transaction_payload(transaction: models.Transaction):
    return {
        "id": transaction.id,
        "stakeholder_id": transaction.stakeholder_id,
        "stakeholder_name": transaction.stakeholder.name if transaction.stakeholder else None,
        "user_id": transaction.user_id,
        "type": transaction.type,
        "total_amount": transaction.total_amount,
        "paid_amount": transaction.paid_amount,
        "cash_paid": transaction.cash_paid or 0.0,
        "online_paid": transaction.online_paid or 0.0,
        "payment_mode": transaction.payment_mode,
        "cash_flow_direction": transaction.cash_flow_direction,
        "created_at": transaction.created_at.isoformat() if transaction.created_at else None,
    }


def _serialize_bill_items(transaction_id: int, db: Session):
    rows = (
        db.query(models.TransactionItem, models.Product.brand, models.Product.model_name, models.Product.model_no)
        .join(models.Product, models.TransactionItem.product_id == models.Product.id)
        .filter(models.TransactionItem.transaction_id == transaction_id)
        .all()
    )

    items = []
    for item, brand, model_name, model_no in rows:
        items.append({
            "product_id": item.product_id,
            "product_name": f"{brand} {model_name} {model_no}",
            "quantity": item.quantity,
            "unit_price": item.unit_price,
        })
    return items


def _purchase_bill_payload(bill: models.PurchaseBill, db: Session):
    transaction = (
        db.query(models.Transaction)
        .filter(
            models.Transaction.stakeholder_id == bill.vendor_id,
            models.Transaction.type == "PURCHASE",
            models.Transaction.total_amount == bill.total_amount
        )
        .order_by(models.Transaction.created_at.desc())
        .first()
    )

    items = []
    if transaction:
        items = _serialize_bill_items(transaction.id, db)

    return {
        "id": bill.id,
        "vendor_id": bill.vendor_id,
        "vendor_name": bill.vendor.name if bill.vendor else None,
        "bill_no": bill.bill_no,
        "total_amount": bill.total_amount,
        "file_path": bill.file_path,
        "date": bill.date.isoformat() if bill.date else None,
        "items": items,
    }


@router.get("/suggestions")
def search_suggestions(
    query: str = "",
    limit: int = 5,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    clean_query = query.strip()
    if not clean_query or len(clean_query) < 2:
        return {"products": [], "stakeholders": [], "purchase_bills": []}

    search_term = f"%{clean_query}%"
    prefix_term = f"{clean_query}%"

    # 1. Products: match brand, model_name, model_no; prioritize in-stock and prefix matches
    product_rows = (
        db.query(models.Product, models.Category.name.label("category_name"))
        .outerjoin(models.Category, models.Product.category_id == models.Category.id)
        .filter(
            or_(
                models.Product.brand.ilike(search_term),
                models.Product.model_name.ilike(search_term),
                models.Product.model_no.ilike(search_term),
                models.Category.name.ilike(search_term),
            )
        )
        .order_by(
            case((models.Product.current_stock > 0, 0), else_=1),
            case((models.Product.model_name.ilike(prefix_term), 0), else_=1),
            models.Product.id.desc(),
        )
        .limit(limit)
        .all()
    )

    # 2. Stakeholders: match name, phone_no; prioritize prefix match
    stakeholders = (
        db.query(models.Stakeholder)
        .filter(
            or_(
                models.Stakeholder.name.ilike(search_term),
                models.Stakeholder.phone_no.ilike(search_term),
            )
        )
        .order_by(
            case((models.Stakeholder.name.ilike(prefix_term), 0), else_=1),
            models.Stakeholder.name.asc(),
        )
        .limit(limit)
        .all()
    )

    # 3. Purchase Bills: match bill_no or vendor name, latest date first
    purchase_bills = (
        db.query(models.PurchaseBill)
        .join(models.Stakeholder, models.PurchaseBill.vendor)
        .filter(
            or_(
                models.PurchaseBill.bill_no.ilike(search_term),
                models.Stakeholder.name.ilike(search_term),
            )
        )
        .order_by(models.PurchaseBill.date.desc())
        .limit(limit)
        .all()
    )

    return {
        "products": [_product_payload(p, cat_name) for p, cat_name in product_rows],
        "stakeholders": [_stakeholder_payload(s) for s in stakeholders],
        "purchase_bills": [
            {
                "id": pb.id,
                "bill_no": pb.bill_no,
                "vendor_name": pb.vendor.name if pb.vendor else None,
                "total_amount": pb.total_amount,
                "date": pb.date.isoformat() if pb.date else None,
            }
            for pb in purchase_bills
        ],
    }


@router.get("/global")
def global_search(
    query: str = "",
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    if not query:
        return {"stakeholders": [], "transactions": [], "purchase_bills": [], "products": []}

    search_term = f"%{query}%"

    products = (
        db.query(models.Product, models.Category.name.label("category_name"))
        .outerjoin(models.Category, models.Product.category_id == models.Category.id)
        .filter(
            or_(
                models.Product.brand.ilike(search_term),
                models.Product.model_name.ilike(search_term),
                models.Product.model_no.ilike(search_term),
                models.Category.name.ilike(search_term),
            )
        )
        .order_by(
            case((models.Product.current_stock > 0, 0), else_=1),
            models.Product.id.desc(),
        )
        .all()
    )

    stakeholders = db.query(models.Stakeholder).filter(
        models.Stakeholder.name.ilike(search_term)
    ).all()

    transactions = (
        db.query(models.Transaction)
        .join(models.Stakeholder, models.Transaction.stakeholder)
        .filter(
            or_(
                models.Transaction.type.ilike(search_term),
                models.Transaction.payment_mode.ilike(search_term),
                cast(models.Transaction.total_amount, String).ilike(search_term),
                cast(models.Transaction.paid_amount, String).ilike(search_term),
                models.Stakeholder.name.ilike(search_term),
            )
        )
        .all()
    )

    purchase_bills = (
        db.query(models.PurchaseBill)
        .join(models.Stakeholder, models.PurchaseBill.vendor)
        .filter(
            or_(
                models.PurchaseBill.bill_no.ilike(search_term),
                models.Stakeholder.name.ilike(search_term),
            )
        )
        .all()
    )

    return {
        "products": [_product_payload(p, cat_name) for p, cat_name in products],
        "stakeholders": [_stakeholder_payload(item) for item in stakeholders],
        "transactions": [_transaction_payload(txn) for txn in transactions],
        "purchase_bills": [_purchase_bill_payload(pb, db) for pb in purchase_bills],
    }

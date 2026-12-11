import os
import shutil
import uuid
import datetime
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from sqlalchemy.orm import Session
import models, database, schemas, auth
from typing import List, Optional
from inventory_batches import adjust_product_stock, ensure_inventory_batches

router = APIRouter(prefix="/inventory", tags=["inventory"])

# Define the local directory where images will be physically saved
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
IMAGE_UPLOAD_DIR = os.path.normpath(os.path.join(BASE_DIR, "..", "uploaded_images"))
os.makedirs(IMAGE_UPLOAD_DIR, exist_ok=True)


def _get_all_subcategory_ids(db: Session, parent_id: int) -> List[int]:
    """Recursively collect a category ID and all of its descendant subcategory IDs."""
    ids = [parent_id]
    direct_children = db.query(models.Category.id).filter(models.Category.parent_id == parent_id).all()
    for child in direct_children:
        ids.extend(_get_all_subcategory_ids(db, child.id))
    return ids


def _generate_fallback_model_no(brand: Optional[str], model_name: Optional[str]) -> str:
    """Generate a clean unique model number if the user did not provide one."""
    prefix = (brand or model_name or "ITEM").strip().upper()[:6]
    clean_prefix = "".join(c for c in prefix if c.isalnum()) or "ITEM"
    return f"{clean_prefix}-{uuid.uuid4().hex[:6].upper()}"


def _save_uploaded_image(file: UploadFile, model_no: str) -> str:
    file_ext = file.filename.split(".")[-1]
    safe_filename = f"prod_{model_no.replace(' ', '_').replace('/', '_').replace('\\', '_')}.{file_ext}"
    saved_image_path = os.path.join(IMAGE_UPLOAD_DIR, safe_filename)

    with open(saved_image_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return f"/uploaded_images/{safe_filename}"


# --- CATEGORY MANAGEMENT ---

def serialize_category(cat):
    return {
        "id": cat.id,
        "name": cat.name,
        "subcategories": [serialize_category(s) for s in cat.subcategories]
    }

@router.post("/categories/", response_model=schemas.CategoryResponse)
def create_category(
    category: schemas.CategoryCreate, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    if category.parent_id:
        parent = db.query(models.Category).filter(models.Category.id == category.parent_id).first()
        if not parent:
            raise HTTPException(status_code=404, detail="Parent category not found")
    
    new_category = models.Category(name=category.name, parent_id=category.parent_id)
    db.add(new_category)
    db.commit()
    db.refresh(new_category)
    return new_category

@router.get("/categories/tree")
def get_category_tree(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    roots = db.query(models.Category).filter(models.Category.parent_id == None).all()
    return [serialize_category(c) for c in roots]

@router.delete("/categories/{category_id}")
def delete_category(
    category_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    cat = db.query(models.Category).filter(models.Category.id == category_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")

    categories = db.query(models.Category).all()
    categories_by_id = {category.id: category for category in categories}
    children_by_parent = {}
    for category in categories:
        children_by_parent.setdefault(category.parent_id, []).append(category.id)

    category_ids = []
    pending_ids = [category_id]
    while pending_ids:
        current_id = pending_ids.pop()
        category_ids.append(current_id)
        pending_ids.extend(children_by_parent.get(current_id, []))

    target_category_id = cat.parent_id
    products = db.query(models.Product).filter(
        models.Product.category_id.in_(category_ids)
    )
    moved_product_count = products.count()
    products.update(
        {models.Product.category_id: cat.parent_id},
        synchronize_session=False,
    )

    for remove_id in reversed(category_ids):
        db.delete(categories_by_id[remove_id])

    db.commit()
    return {
        "message": "Category tree deleted",
        "deleted_category_ids": category_ids,
        "moved_product_count": moved_product_count,
        "target_category_id": target_category_id,
    }


@router.put("/products/category/bulk")
def bulk_update_product_category(
    payload: schemas.BulkProductCategoryUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    product_ids = list(dict.fromkeys(payload.product_ids))
    if not product_ids:
        raise HTTPException(status_code=400, detail="Select at least one product.")

    category = db.query(models.Category).filter(
        models.Category.id == payload.category_id
    ).first()
    if not category:
        raise HTTPException(status_code=404, detail="Target category not found.")

    products = db.query(models.Product).filter(
        models.Product.id.in_(product_ids)
    ).all()
    if len(products) != len(product_ids):
        raise HTTPException(status_code=404, detail="One or more selected products were not found.")

    for product in products:
        product.category_id = category.id

    db.commit()
    return {"updated_count": len(products), "category_id": category.id}

# --- PRODUCT MANAGEMENT & DIRECT MOBILE IMAGE UPLOADS ---

def _parse_added_date(date_str: Optional[str]) -> datetime.datetime:
    """Parse YYYY-MM-DD or ISO date string, falling back to current UTC time."""
    if date_str and date_str.strip():
        try:
            if "T" in date_str:
                return datetime.datetime.fromisoformat(date_str.replace("Z", "+00:00")).replace(tzinfo=None)
            return datetime.datetime.strptime(date_str.strip(), "%Y-%m-%d")
        except Exception:
            pass
    return datetime.datetime.utcnow()


@router.post("/products/", response_model=schemas.ProductResponse)
def create_product(
    brand: Optional[str] = Form(None),
    model_name: Optional[str] = Form(None),
    model_no: Optional[str] = Form(None),
    category_id: int = Form(...),
    current_stock: Optional[int] = Form(0),
    cost_price: Optional[float] = Form(0.0),
    min_selling_price: Optional[float] = Form(None),
    added_date: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    clean_brand = brand.strip() if brand and brand.strip() else None
    clean_name = model_name.strip() if model_name and model_name.strip() else None
    clean_no = model_no.strip() if model_no and model_no.strip() else None

    # At least ONE of brand, model_name, or model_no must be provided
    if not clean_brand and not clean_name and not clean_no:
        raise HTTPException(
            status_code=400,
            detail="Please provide at least an Item Name, Model Number, or Brand."
        )

    # If model_name is missing, fallback to model_no or brand
    final_name = clean_name or clean_no or clean_brand

    # If model_no is missing, auto-generate one
    final_no = clean_no or _generate_fallback_model_no(clean_brand, clean_name)

    # Check for existing duplicate model_no
    existing = db.query(models.Product).filter(models.Product.model_no == final_no).first()
    if existing:
        if clean_no:
            raise HTTPException(status_code=400, detail="Model number already exists in system")
        else:
            final_no = _generate_fallback_model_no(clean_brand, clean_name)

    # Fallbacks for Form data parameters
    stock_val = current_stock if current_stock is not None else 0
    cost_val = cost_price if cost_price is not None else 0.0
    min_sell_val = min_selling_price if min_selling_price is not None else cost_val

    image_url = None
    if file and file.filename:
        image_url = _save_uploaded_image(file, final_no)

    parsed_date = _parse_added_date(added_date)

    new_product = models.Product(
        brand=clean_brand,
        model_name=final_name,
        model_no=final_no,
        category_id=category_id,
        current_stock=stock_val,
        cost_price=cost_val,
        min_selling_price=min_sell_val,
        image_url=image_url,
        added_date=parsed_date
    )
    db.add(new_product)
    db.flush()

    if stock_val > 0:
        db.add(models.ProductBatch(
            product_id=new_product.id,
            received_at=parsed_date,
            unit_cost=cost_val,
            quantity_received=stock_val,
            quantity_remaining=stock_val,
            source="OPENING",
        ))

    log_entry = models.StockLog(
        product_id=new_product.id,
        change_amount=stock_val,
        reason="INITIAL_STOCK_ENTRY",
        timestamp=parsed_date
    )
    db.add(log_entry)
    
    db.commit()
    db.refresh(new_product)

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return new_product

@router.get("/laser-search", response_model=List[schemas.ProductResponse])
def laser_search(
    q: Optional[str] = Query(None),
    category_id: Optional[int] = Query(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    query = db.query(models.Product)

    if category_id:
        allowed_cat_ids = _get_all_subcategory_ids(db, category_id)
        query = query.filter(models.Product.category_id.in_(allowed_cat_ids))

    if q and q.strip():
        search_query = f"%{q.strip()}%"
        query = query.filter(
            (models.Product.model_no.ilike(search_query)) |
            (models.Product.brand.ilike(search_query)) |
            (models.Product.model_name.ilike(search_query))
        )

    return query.all()

@router.put("/products/{product_id}", response_model=schemas.ProductResponse)
def update_product_stock_or_price(
    product_id: int,
    brand: Optional[str] = Form(None),
    model_name: Optional[str] = Form(None),
    model_no: Optional[str] = Form(None),
    category_id: Optional[int] = Form(None),
    current_stock: Optional[int] = Form(None),
    cost_price: Optional[float] = Form(None),
    min_selling_price: Optional[float] = Form(None),
    added_date: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    product = db.query(models.Product).filter(models.Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    ensure_inventory_batches(db, [product.id])
    if brand is not None: product.brand = brand
    if model_name is not None: product.model_name = model_name
    if model_no is not None: product.model_no = model_no
    if category_id is not None: product.category_id = category_id
    if cost_price is not None: product.cost_price = cost_price
    if min_selling_price is not None: product.min_selling_price = min_selling_price
    if added_date is not None and added_date.strip():
        product.added_date = _parse_added_date(added_date)

    stock_change = 0
    if current_stock is not None:
        try:
            stock_change = adjust_product_stock(db, product, current_stock)
        except ValueError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(exc))
    
    if file and file.filename:
        product.image_url = _save_uploaded_image(file, product.model_no)
    
    log = models.StockLog(
        product_id=product.id,
        change_amount=stock_change,
        reason=f"Manual Correction by {current_user.username}"
    )
    db.add(log)
    db.commit()
    db.refresh(product)

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return product
@router.get("/products/by-model/{model_no}", response_model=schemas.ProductResponse)
def get_product_by_model(
    model_no: str, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    product = db.query(models.Product).filter(models.Product.model_no == model_no).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


@router.get("/products/{product_id}/batches")
def get_product_batches(
    product_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    product = db.query(models.Product).filter(models.Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    ensure_inventory_batches(db, [product.id])
    db.commit()
    batches = (
        db.query(models.ProductBatch)
        .filter(
            models.ProductBatch.product_id == product_id,
            models.ProductBatch.quantity_remaining > 0,
        )
        .order_by(models.ProductBatch.received_at.asc(), models.ProductBatch.id.asc())
        .all()
    )
    return [
        {
            "id": batch.id,
            "product_id": batch.product_id,
            "received_at": batch.received_at.isoformat(),
            "unit_cost": batch.unit_cost,
            "quantity_received": batch.quantity_received,
            "quantity_remaining": batch.quantity_remaining,
            "source": batch.source,
        }
        for batch in batches
    ]


@router.delete("/products/{product_id}")
def delete_product(
    product_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    product = db.query(models.Product).filter(models.Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    
    db.delete(product)
    db.commit()

    try:
        from routers.finances import refresh_stock_value_cache
        refresh_stock_value_cache(db)
    except Exception as e:
        print(f"Failed to refresh stock cache: {e}")

    return {"message": "Product deleted"}

# --- STOCK UTILITIES ---

@router.get("/low-stock", response_model=List[schemas.ProductResponse])
def get_low_stock_alerts(
    threshold: int = Query(5),
    category_id: Optional[int] = Query(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    query = db.query(models.Product).filter(models.Product.current_stock <= threshold)
    if category_id:
        allowed_cat_ids = _get_all_subcategory_ids(db, category_id)
        query = query.filter(models.Product.category_id.in_(allowed_cat_ids))
    return query.all()

@router.get("/stock-history/{product_id}")
def get_stock_history(
    product_id: int, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    return db.query(models.StockLog).filter(models.StockLog.product_id == product_id).all()

@router.get("/products/{product_id}/details")
def get_detailed_product_view(
    product_id: int, 
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    product = db.query(models.Product).filter(models.Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    logs = db.query(models.StockLog).filter(
        models.StockLog.product_id == product_id
    ).order_by(models.StockLog.timestamp.desc()).all()
    
    return {
        "details": product,
        "movement_history": logs
    }
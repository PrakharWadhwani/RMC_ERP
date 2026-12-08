from sqlalchemy import Column, Integer, String, ForeignKey, Float, DateTime, Boolean
from sqlalchemy.orm import relationship, column_property
from sqlalchemy.sql import select
from database import Base
import datetime

# --- 1. INVENTORY MODULE ---

class Category(Base):
    __tablename__ = "categories"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    parent_id = Column(Integer, ForeignKey("categories.id"), nullable=True)
    
    subcategories = relationship("Category", back_populates="parent", foreign_keys=[parent_id])
    parent = relationship("Category", back_populates="subcategories", remote_side=[id])

class Product(Base):
    __tablename__ = "products"
    id = Column(Integer, primary_key=True, index=True)
    category_id = Column(Integer, ForeignKey("categories.id"))
    brand = Column(String)
    model_name = Column(String)
    model_no = Column(String, unique=True, index=True)
    current_stock = Column(Integer, default=0)
    cost_price = Column(Float, default=0.0)
    # NEW: Safety feature to warn if selling too cheap
    min_selling_price = Column(Float, default=0.0)
    image_url = Column(String, nullable=True)
    added_date = Column(DateTime, default=datetime.datetime.utcnow, nullable=True)

    stock_logs = relationship("StockLog", back_populates="product")
    batches = relationship("ProductBatch", back_populates="product")

class StockLog(Base):
    __tablename__ = "stock_logs"
    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"))
    change_amount = Column(Integer) # + for purchase/return, - for sale
    reason = Column(String) # e.g., "SALE #101", "INITIAL_STOCK", "VENDOR PURCHASE"
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)

    product = relationship("Product", back_populates="stock_logs")

# --- 2. STAKEHOLDERS MODULE (Split Logic) ---

class Stakeholder(Base):
    """
    Unified table for Vendors and Customers. 
    Divided by 'type' for cleaner frontend handling.
    """
    __tablename__ = "stakeholders"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    phone_no = Column(String, unique=True, index=True, nullable=True)
    type = Column(String) # 'CUSTOMER' or 'VENDOR'
    
    # Wholesale specific fields
    is_wholesale = Column(Boolean, default=False)
    balance = Column(Float, default=0.0) # (+) They owe you, (-) You owe vendor
    
    transactions = relationship("Transaction", back_populates="stakeholder")
    purchase_bills = relationship("PurchaseBill", back_populates="vendor")
    repayments = relationship("DebtRepayment", back_populates="stakeholder")

# --- 3. AUTHENTICATION & STAFF MODULE ---

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True)
    email = Column(String, unique=True, index=True)
    phone_no = Column(String, unique=True, index=True, nullable=True)
    hashed_password = Column(String)
    status = Column(String, default="PENDING") # PENDING, APPROVED, REJECTED
    is_active = Column(Boolean, default=True)
    is_admin = Column(Boolean, default=False)
    
    # NEW: Salary feature
    base_salary = Column(Float, default=0.0)
    
    transactions = relationship("Transaction", back_populates="staff")

# --- 4. PURCHASE BILLS (Vendor Invoice Storage) ---

class PurchaseBill(Base):
    __tablename__ = "purchase_bills"
    id = Column(Integer, primary_key=True, index=True)
    vendor_id = Column(Integer, ForeignKey("stakeholders.id"))
    bill_no = Column(String, unique=True, index=True, nullable=True)
    total_amount = Column(Float)
    file_path = Column(String, nullable=True) # Digital copy path
    date = Column(DateTime, default=datetime.datetime.utcnow)
    transaction_id = Column(Integer, ForeignKey("transactions.id"), nullable=True)
    
    vendor = relationship("Stakeholder", back_populates="purchase_bills")
    transaction = relationship("Transaction")

# --- 5. TRANSACTION & FINANCIAL MODULE ---

class Transaction(Base):
    __tablename__ = "transactions"
    id = Column(Integer, primary_key=True, index=True)
    stakeholder_id = Column(Integer, ForeignKey("stakeholders.id"))
    user_id = Column(Integer, ForeignKey("users.id")) # Staff who made the entry
    type = Column(String) # 'SALE', 'PURCHASE', 'RETURN'
    total_amount = Column(Float, nullable=False)
    paid_amount = Column(Float, default=0.0)
    cash_paid = Column(Float, default=0.0)
    online_paid = Column(Float, default=0.0)
    payment_mode = Column(String) # 'CASH', 'ONLINE', 'MIXED'
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    stakeholder = relationship("Stakeholder", back_populates="transactions")
    staff = relationship("User", back_populates="transactions")
    items = relationship("TransactionItem", back_populates="transaction")

    @property
    def cash_flow_direction(self):
        if self.type == "EXCHANGE":
            return "INWARD" if (self.cash_paid or 0.0) >= 0 else "OUTWARD"
        return "INWARD" if self.type == "SALE" else "OUTWARD"

class TransactionItem(Base):
    __tablename__ = "transaction_items"
    id = Column(Integer, primary_key=True, index=True)
    transaction_id = Column(Integer, ForeignKey("transactions.id"))
    product_id = Column(Integer, ForeignKey("products.id"))
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Float, nullable=False)
    cost_price_at_sale = Column(Float, default=0.0)

    transaction = relationship("Transaction", back_populates="items")
    product = relationship("Product")


class ProductBatch(Base):
    __tablename__ = "product_batches"
    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False, index=True)
    purchase_transaction_id = Column(Integer, ForeignKey("transactions.id"), nullable=True)
    received_at = Column(DateTime, nullable=False, index=True)
    unit_cost = Column(Float, nullable=False)
    quantity_received = Column(Integer, nullable=False)
    quantity_remaining = Column(Integer, nullable=False)
    source = Column(String, nullable=False, default="PURCHASE")
    created_at = Column(DateTime, default=datetime.datetime.utcnow, nullable=False)

    product = relationship("Product", back_populates="batches")
    purchase_transaction = relationship("Transaction")
    allocations = relationship("SaleBatchAllocation", back_populates="batch")


class SaleBatchAllocation(Base):
    __tablename__ = "sale_batch_allocations"
    id = Column(Integer, primary_key=True, index=True)
    transaction_item_id = Column(Integer, ForeignKey("transaction_items.id"), unique=True, nullable=False)
    batch_id = Column(Integer, ForeignKey("product_batches.id"), nullable=False, index=True)
    quantity = Column(Integer, nullable=False)

    transaction_item = relationship("TransactionItem")
    batch = relationship("ProductBatch", back_populates="allocations")


class Expense(Base):
    __tablename__ = "expenses"
    id = Column(Integer, primary_key=True, index=True)
    item = Column(String, nullable=False)
    description = Column(String)
    amount = Column(Float, nullable=False)
    payment_mode = Column(String, default="CASH")
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)

    @property
    def cash_flow_direction(self):
        return "OUTWARD"

# --- 6. CASH/BANK BALANCES & SYSTEM SETTINGS ---
class SystemBalance(Base):
    __tablename__ = "system_balances"
    id = Column(Integer, primary_key=True, index=True)
    cash_balance = Column(Float, default=0.0)
    bank_balance = Column(Float, default=0.0)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

class SystemSettings(Base):
    __tablename__ = "system_settings"
    id = Column(Integer, primary_key=True, index=True)
    initial_cash_balance = Column(Float, default=0.0)
    initial_online_balance = Column(Float, default=0.0)
    low_stock_limit = Column(Integer, default=5)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

# --- 7. EMPLOYEE MANAGEMENT (Admin-controlled) ---
class Employee(Base):
    __tablename__ = "employees"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    phone_no = Column(String, nullable=True)
    role = Column(String, default="Staff")           # e.g. "Staff", "Manager", "Driver"
    base_salary = Column(Float, default=0.0)
    is_active = Column(Boolean, default=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)  # optional link to login account
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    user = relationship("User", foreign_keys=[user_id])
    salary_logs = relationship("SalaryLog", back_populates="employee")
    advances = relationship("SalaryAdvance", back_populates="employee")

class SalaryLog(Base):
    __tablename__ = "salary_logs"
    id = Column(Integer, primary_key=True, index=True)
    employee_id = Column(Integer, ForeignKey("employees.id"), nullable=False)
    old_salary = Column(Float, nullable=False)
    new_salary = Column(Float, nullable=False)
    changed_by = Column(String, nullable=False)      # admin username who made the change
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)

    employee = relationship("Employee", back_populates="salary_logs")

# --- 8. WORKER SALARY ADVANCES ---
class SalaryAdvance(Base):
    __tablename__ = "salary_advances"
    id = Column(Integer, primary_key=True, index=True)
    employee_id = Column(Integer, ForeignKey("employees.id"), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)  # kept for backward compat
    amount = Column(Float, nullable=False)
    month = Column(Integer) # 1-12
    year = Column(Integer)
    approved_by_admin = Column(Boolean, default=False)
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)

    @property
    def cash_flow_direction(self):
        return "OUTWARD"
    
    employee = relationship("Employee", back_populates="advances")
    user = relationship("User")

# --- 9. STOCK VALUE CACHE ---
class StockValueCache(Base):
    __tablename__ = "stock_value_cache"
    id = Column(Integer, primary_key=True, index=True)
    period_type = Column(String, index=True)              # 'day', 'month', 'year'
    period_key = Column(String, unique=True, index=True)  # 'YYYY-MM-DD', 'YYYY-MM', 'YYYY'
    total_value = Column(Float, default=0.0)             # Remaining batch cost value
    total_units = Column(Integer, default=0)             # Remaining batch units
    stock_sold_value = Column(Float, default=0.0)         # ₹ worth of stock sold in period
    stock_bought_value = Column(Float, default=0.0)       # ₹ worth of stock bought in period
    units_sold = Column(Integer, default=0)
    units_bought = Column(Integer, default=0)


# --- 10. DEBT REPAYMENTS ---
class DebtRepayment(Base):
    __tablename__ = "debt_repayments"
    id = Column(Integer, primary_key=True, index=True)
    stakeholder_id = Column(Integer, ForeignKey("stakeholders.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    direction = Column(String, nullable=False)  # 'RECEIVABLE_REPAID' (Customer->You) or 'PAYABLE_REPAID' (You->Vendor)
    amount = Column(Float, nullable=False)
    cash_amount = Column(Float, default=0.0)
    online_amount = Column(Float, default=0.0)
    payment_mode = Column(String, default="CASH")  # 'CASH', 'ONLINE', 'MIXED'
    balance_before = Column(Float, default=0.0)
    balance_after = Column(Float, default=0.0)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    stakeholder = relationship("Stakeholder", back_populates="repayments")
    user = relationship("User")
    recorded_at = Column(DateTime, default=datetime.datetime.utcnow)


# --- 11. EXCHANGE BILLS ---
class ExchangeBill(Base):
    __tablename__ = "exchange_bills"
    id = Column(Integer, primary_key=True, index=True)
    transaction_id = Column(Integer, ForeignKey("transactions.id"), unique=True, nullable=False)
    original_transaction_id = Column(Integer, ForeignKey("transactions.id"), nullable=False)
    customer_id = Column(Integer, ForeignKey("stakeholders.id"), nullable=False)
    exchange_date = Column(DateTime, nullable=False, index=True)
    cash_taken = Column(Float, default=0.0, nullable=False)
    cash_given = Column(Float, default=0.0, nullable=False)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow, nullable=False)

    transaction = relationship("Transaction", foreign_keys=[transaction_id])
    original_transaction = relationship("Transaction", foreign_keys=[original_transaction_id])
    customer = relationship("Stakeholder")
    items = relationship("ExchangeBillItem", back_populates="exchange", cascade="all, delete-orphan")


class ExchangeBillItem(Base):
    __tablename__ = "exchange_bill_items"
    id = Column(Integer, primary_key=True, index=True)
    exchange_id = Column(Integer, ForeignKey("exchange_bills.id"), nullable=False, index=True)
    original_transaction_item_id = Column(Integer, ForeignKey("transaction_items.id"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    batch_id = Column(Integer, ForeignKey("product_batches.id"), nullable=True)
    direction = Column(String, nullable=False)  # RETURNED or GIVEN
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Float, nullable=False)
    cost_price = Column(Float, nullable=False)

    exchange = relationship("ExchangeBill", back_populates="items")
    original_transaction_item = relationship("TransactionItem")
    product = relationship("Product")
    batch = relationship("ProductBatch")
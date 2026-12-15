// ============================================================
// Rainbow ERP — Strict TypeScript Types for all API responses
// Maps 1:1 to the FastAPI backend models & schemas
// ============================================================

// --- INVENTORY MODULE ---

export interface Product {
  id: number;
  category_id: number | null;
  brand: string;
  model_name: string;
  model_no: string;
  current_stock: number;
  cost_price: number;
  min_selling_price: number;
  image_url?: string | null;
  added_date?: string | null;
}

export interface ProductBatch {
  id: number;
  product_id: number;
  received_at: string;
  unit_cost: number;
  quantity_received: number;
  quantity_remaining: number;
  source: string;
}

export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  subcategories: Category[];
}

export interface StockLog {
  id: number;
  product_id: number;
  change_amount: number;
  reason: string;
  timestamp: string;
}

// --- STAKEHOLDERS MODULE ---

export interface Stakeholder {
  id: number;
  name: string;
  phone_no: string;
  type: "CUSTOMER" | "VENDOR";
  is_wholesale: boolean;
  balance: number;
}

export type SearchStakeholder = Stakeholder;

export interface SearchTransaction {
  id: number;
  stakeholder_id: number | null;
  stakeholder_name: string | null;
  user_id: number;
  type: "SALE" | "PURCHASE" | "RETURN" | string;
  total_amount: number;
  paid_amount: number;
  cash_paid?: number;
  online_paid?: number;
  payment_mode: "CASH" | "ONLINE" | "MIXED" | string;
  cash_flow_direction?: "IN" | "OUT" | string | null;
  created_at: string;
  items?: BillOverlayItem[];
}

export interface PurchaseBillItem {
  product_id: number;
  product_name: string;
  model_no?: string | null;
  quantity: number;
  unit_price: number;
  total_price?: number;
}

export interface SearchPurchaseBill {
  id: number;
  vendor_id: number;
  vendor_name: string | null;
  bill_no: string | null;
  total_amount: number;
  file_path: string | null;
  date: string | null;
  items: PurchaseBillItem[];
}

export interface SearchProduct {
  id: number;
  brand: string;
  model_name: string;
  model_no: string;
  current_stock: number;
  cost_price: number;
  min_selling_price: number;
  category_id?: number | null;
  category_name?: string | null;
  image_url?: string | null;
}

export interface SearchSuggestionBill {
  id: number;
  bill_no: string | null;
  vendor_name: string | null;
  total_amount: number;
  date: string | null;
}

export interface SearchSuggestionsResponse {
  products: SearchProduct[];
  stakeholders: SearchStakeholder[];
  purchase_bills: SearchSuggestionBill[];
}

export interface SearchResponse {
  stakeholders: SearchStakeholder[];
  transactions: SearchTransaction[];
  purchase_bills: SearchPurchaseBill[];
  products?: SearchProduct[];
}

export type TransactionHistoryResponse = SearchTransaction;

export interface DebtRepayment {
  id: number;
  stakeholder_id: number;
  stakeholder_name?: string | null;
  stakeholder_type?: "CUSTOMER" | "VENDOR" | string | null;
  user_id?: number | null;
  direction: "RECEIVABLE_REPAID" | "PAYABLE_REPAID" | string;
  amount: number;
  cash_amount: number;
  online_amount: number;
  payment_mode: "CASH" | "ONLINE" | "MIXED" | string;
  balance_before: number;
  balance_after: number;
  note?: string | null;
  created_at: string;
}

export interface VendorFullProfile {
  profile: Stakeholder;
  digital_bills: SearchPurchaseBill[];
  transaction_history: TransactionHistoryResponse[];
  repayments?: DebtRepayment[];
  total_repaid?: number;
}

// --- AUTH MODULE ---

export interface User {
  id: number;
  username: string;
  email: string;
  phone_no: string | null;
  status: string;
  is_active: boolean;
  is_admin: boolean;
  base_salary: number;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
}

// --- TRANSACTION MODULE ---

export interface Transaction {
  id: number;
  entity_id: number;
  user_id: number;
  type: "SALE" | "PURCHASE" | "RETURN" | "EXCHANGE";
  total_amount: number;
  paid_amount: number;
  cash_paid?: number;
  online_paid?: number;
  payment_mode: "CASH" | "ONLINE" | "MIXED" | string;
  created_at: string;
  items?: Array<{
    product_id: number;
    product_name?: string | null;
    quantity: number;
    unit_price: number;
    total_price?: number;
    batch_label?: string | null;
  }>;
}

export interface TransactionItem {
  id: number;
  transaction_id: number;
  product_id: number;
  quantity: number;
  unit_price: number;
  cost_price_at_sale: number;
  product_name?: string | null;
}

// --- SALE PAYLOAD (matches schemas.py SaleCreate) ---

export interface SaleItem {
  product_id: number;
  quantity: number;
  unit_price: number;
  cost_price_at_sale?: number;
  batch_id: number;
}

export interface SalePayload {
  stakeholder_id?: number | null;
  items: SaleItem[];
  total_amount: number;
  paid_amount: number;
  cash_paid?: number;
  online_paid?: number;
  payment_mode: string;
}

// --- PURCHASE PAYLOAD (matches schemas.py PurchaseCreate) ---

export interface PurchaseItem {
  product_id: number;
  quantity: number;
  unit_cost: number;
}

export interface PurchasePayload {
  stakeholder_id?: number | null;
  items: PurchaseItem[];
  total_amount: number;
  paid_amount: number;
  payment_mode: string;
}

// --- DASHBOARD & FINANCES ---

export interface DashboardSummary {
  customers_owe_you: number;
  you_owe_vendors: number;
  low_stock_count: number;
  low_stock_limit: number;
  reminders: string;
  notification_items: string[];
  viewed_by: string;
  gross_profit?: number;
  total_expenses?: number;
  net_profit?: number;
}

export interface DailySummary {
  date: string;
  revenue: number;
  gross_profit: number;
  expenses: number;
  net_profit: number;
  checked_by: string;
}

export interface ProfitReportPoint {
  label: string;
  revenue: number;
  gross_profit: number;
  expenses: number;
  net_profit: number;
}

export interface ProfitReportResponse {
  period: "monthly" | "yearly";
  data: ProfitReportPoint[];
}

export interface Expense {
  id: number;
  item: string;
  description: string | null;
  amount: number;
  payment_mode: string;
  timestamp: string;
}

// --- LASER FOCUS RESPONSES ---

export interface StakeholderLaserFocus {
  profile: Stakeholder;
  transaction_count: number;
  history: Transaction[];
  repayments?: DebtRepayment[];
  total_repaid?: number;
}

export interface ProductLaserFocus {
  details: Product;
  movement_history: StockLog[];
}

export interface ProductDetailResponse {
  details: Product;
  movement_history: StockLog[];
}

export interface BillOverlayItem {
  id?: number;
  product_id: number;
  product_name: string;
  model_no?: string | null;
  quantity: number;
  unit_price: number;
  total_price?: number;
  exchange_side?: "RETURNED" | "GIVEN";
  batch_label?: string | null;
}

export interface ExchangeBillItem {
  id: number;
  product_id: number;
  product_name: string;
  model_no?: string | null;
  direction: "RETURNED" | "GIVEN";
  batch_id?: number | null;
  batch_received_at?: string | null;
  quantity: number;
  unit_price: number;
  cost_price: number;
  total_price: number;
  original_transaction_item_id?: number | null;
}

export interface ExchangeBillDetails {
  id: number;
  transaction_id: number;
  bill_no: string;
  original_transaction_id: number;
  original_bill_no: string;
  original_sale_date: string | null;
  customer_id: number;
  customer_name: string;
  exchange_date: string;
  cash_taken: number;
  cash_given: number;
  cash_net: number;
  returned_items: ExchangeBillItem[];
  given_items: ExchangeBillItem[];
  returned_total: number;
  given_total: number;
  customer_side_total: number;
  shop_side_total: number;
  difference_to_balance: number;
  profit_adjustment: number;
  note?: string | null;
}

export interface BillOverlayData {
  id: number;
  purchase_bill_id?: number | null;
  type: string;
  date: string;
  stakeholder_name: string;
  total_amount: number;
  paid_amount: number;
  cash_paid?: number;
  online_paid?: number;
  payment_mode: string;
  description?: string | null;
  file_path?: string | null;
  items: BillOverlayItem[];
  exchange_details?: ExchangeBillDetails;
}

export interface SystemBalance {
  cash_balance: number;
  bank_balance: number;
  updated_at: string;
}

// --- STOCK VALUATION & MOVEMENT REPORT ---

export interface StockReport {
  period: "day" | "month" | "year";
  date: string;
  current_stock_value: number | null;
  current_stock_units: number | null;
  stock_valuation_warning?: string | null;
  stock_sold_value: number;
  stock_bought_value: number;
  units_sold: number;
  units_bought: number;
  is_cached: boolean;
  is_current: boolean;
  historical_stock_available: boolean;
}

export interface StockCalendarResponse {
  day: string[];
  month: string[];
  year: string[];
}


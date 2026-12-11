"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeftRight,
  CalendarDays,
  Eye,
  History,
  Loader2,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import axios from "axios";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import BillOverlay from "../../components/BillOverlay";
import api from "../../lib/api";
import type { BillOverlayData, ExchangeBillDetails, Product, ProductBatch } from "../../lib/types";

interface EligibleSaleItem {
  id: number;
  product_id: number;
  product_name: string;
  model_no?: string | null;
  quantity: number;
  remaining_quantity: number;
  unit_price: number;
  cost_price_at_sale: number;
  batch_id: number | null;
  batch_received_at: string | null;
  batch_unit_cost: number | null;
  batch_quantity_remaining: number;
}

interface EligibleSale {
  id: number;
  bill_no: string;
  sale_date: string;
  customer_id: number;
  customer_name: string;
  items: EligibleSaleItem[];
}

interface ReturnDraft {
  sale_item_id: string;
  quantity: string;
}

interface GivenDraft {
  product_id: string;
  batch_id: string;
  quantity: string;
  unit_price: string;
}

const today = new Date().toISOString().slice(0, 10);
const formatCurrency = (value: number) =>
  `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const numberValue = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const getErrorMessage = (error: unknown, fallback: string) => {
  if (axios.isAxiosError<{ detail?: string }>(error)) {
    return error.response?.data?.detail || error.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
};

function toOverlayData(bill: ExchangeBillDetails): BillOverlayData {
  const items = [...bill.returned_items, ...bill.given_items].map((item) => ({
    id: item.id,
    product_id: item.product_id,
    product_name: item.product_name,
    model_no: item.model_no,
    quantity: item.quantity,
    unit_price: item.unit_price,
    total_price: item.total_price,
    exchange_side: item.direction,
    batch_label: item.batch_received_at
      ? `Received ${new Date(item.batch_received_at).toLocaleDateString()} · Cost ${formatCurrency(item.cost_price)}`
      : null,
  }));
  return {
    id: bill.transaction_id,
    type: "EXCHANGE",
    date: bill.exchange_date,
    stakeholder_name: bill.customer_name,
    total_amount: bill.cash_net,
    paid_amount: bill.cash_net,
    cash_paid: bill.cash_net,
    online_paid: 0,
    payment_mode: "CASH",
    description: `Exchange ${bill.bill_no} for original sale ${bill.original_bill_no}`,
    items,
    exchange_details: bill,
  };
}

export default function ExchangePage() {
  const [activeTab, setActiveTab] = useState<"new" | "history">("new");
  const [saleDate, setSaleDate] = useState(today);
  const [exchangeDate, setExchangeDate] = useState(today);
  const [sales, setSales] = useState<EligibleSale[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);
  const [saleSearch, setSaleSearch] = useState("");
  const [selectedSaleId, setSelectedSaleId] = useState("");
  const [returnLines, setReturnLines] = useState<ReturnDraft[]>([{ sale_item_id: "", quantity: "1" }]);
  const [givenLines, setGivenLines] = useState<GivenDraft[]>([{ product_id: "", batch_id: "", quantity: "1", unit_price: "0" }]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [productBatches, setProductBatches] = useState<Record<number, ProductBatch[]>>({});
  const [batchLoadingIds, setBatchLoadingIds] = useState<number[]>([]);
  const [batchErrors, setBatchErrors] = useState<Record<number, string>>({});
  const [cashTaken, setCashTaken] = useState("0");
  const [cashGiven, setCashGiven] = useState("0");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [historyDate, setHistoryDate] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [history, setHistory] = useState<ExchangeBillDetails[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);
  const [selectedBill, setSelectedBill] = useState<ExchangeBillDetails | null>(null);

  const selectedSale = sales.find((sale) => String(sale.id) === selectedSaleId);

  const fetchProductBatches = async (productId: number) => {
    if (productBatches[productId] !== undefined || batchLoadingIds.includes(productId)) return;
    setBatchLoadingIds((current) => [...current, productId]);
    setBatchErrors((current) => ({ ...current, [productId]: "" }));
    try {
      const response = await api.get<ProductBatch[]>(`/inventory/products/${productId}/batches`);
      setProductBatches((current) => ({ ...current, [productId]: response.data }));
    } catch (error: unknown) {
      setBatchErrors((current) => ({
        ...current,
        [productId]: getErrorMessage(error, "Could not load stock batches."),
      }));
    } finally {
      setBatchLoadingIds((current) => current.filter((id) => id !== productId));
    }
  };

  const batchesForProduct = useCallback((productId: number): ProductBatch[] => {
    const batches = productBatches[productId] || [];
    const returnedBatches = selectedSale?.items
      .filter((item) =>
        item.product_id === productId &&
        item.batch_id !== null &&
        returnLines.some((line) => line.sale_item_id === String(item.id) && numberValue(line.quantity) > 0)
      )
      .flatMap((item) => item.batch_id === null ? [] : [{
        id: item.batch_id,
        product_id: item.product_id,
        received_at: item.batch_received_at || selectedSale.sale_date,
        unit_cost: item.batch_unit_cost ?? item.cost_price_at_sale,
        quantity_received: 0,
        quantity_remaining: item.batch_quantity_remaining,
        source: "RETURNED",
      }]) || [];
    const uniqueBatches = new Map<number, ProductBatch>();
    [...batches, ...returnedBatches].forEach((batch) => uniqueBatches.set(batch.id, batch));
    return Array.from(uniqueBatches.values());
  }, [productBatches, returnLines, selectedSale]);

  const returnedBatchQuantity = (batchId: number) => {
    if (!selectedSale) return 0;
    return returnLines.reduce((sum, line) => {
      const item = selectedSale.items.find((candidate) => String(candidate.id) === line.sale_item_id);
      return item?.batch_id === batchId ? sum + numberValue(line.quantity) : sum;
    }, 0);
  };

  useEffect(() => {
    let active = true;
    const fetchSales = async () => {
      setSalesLoading(true);
      setSalesError(null);
      try {
        const response = await api.get<EligibleSale[]>("/exchanges/eligible-sales", {
          params: { date: saleDate },
        });
        if (active) setSales(response.data);
      } catch (error: unknown) {
        if (active) {
          setSales([]);
          setSalesError(getErrorMessage(error, "Could not load eligible sale bills."));
        }
      } finally {
        if (active) setSalesLoading(false);
      }
    };
    void fetchSales();
    return () => {
      active = false;
    };
  }, [saleDate, dataRefreshKey]);

  useEffect(() => {
    let active = true;
    const fetchProducts = async () => {
      setProductsLoading(true);
      setProductsError(null);
      try {
        const response = await api.get<Product[]>("/inventory/low-stock?threshold=100000");
        if (active) setProducts(response.data);
      } catch (error: unknown) {
        if (active) setProductsError(getErrorMessage(error, "Could not load products."));
      } finally {
        if (active) setProductsLoading(false);
      }
    };
    void fetchProducts();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const fetchHistory = async () => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const response = await api.get<ExchangeBillDetails[]>("/exchanges/", {
          params: historyDate ? { date: historyDate } : {},
        });
        if (active) setHistory(response.data);
      } catch (error: unknown) {
        if (active) {
          setHistory([]);
          setHistoryError(getErrorMessage(error, "Could not load exchange bills."));
        }
      } finally {
        if (active) setHistoryLoading(false);
      }
    };
    void fetchHistory();
    return () => {
      active = false;
    };
  }, [historyDate, dataRefreshKey]);

  const matchingSales = useMemo(() => {
    const query = saleSearch.trim().toLowerCase();
    if (!query) return sales;
    return sales.filter((sale) =>
      [sale.bill_no, sale.customer_name, ...sale.items.flatMap((item) => [item.product_name, item.model_no || ""])]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [sales, saleSearch]);

  const returnedTotal = useMemo(() => {
    if (!selectedSale) return 0;
    return returnLines.reduce((sum, line) => {
      const item = selectedSale.items.find((candidate) => String(candidate.id) === line.sale_item_id);
      return sum + (item ? item.unit_price * numberValue(line.quantity) : 0);
    }, 0);
  }, [returnLines, selectedSale]);

  const returnedCost = useMemo(() => {
    if (!selectedSale) return 0;
    return returnLines.reduce((sum, line) => {
      const item = selectedSale.items.find((candidate) => String(candidate.id) === line.sale_item_id);
      return sum + (item ? item.cost_price_at_sale * numberValue(line.quantity) : 0);
    }, 0);
  }, [returnLines, selectedSale]);

  const givenTotal = useMemo(
    () =>
      givenLines.reduce((sum, line) => sum + numberValue(line.unit_price) * numberValue(line.quantity), 0),
    [givenLines]
  );
  const givenCost = useMemo(
    () =>
      givenLines.reduce((sum, line) => {
        const product = products.find((candidate) => String(candidate.id) === line.product_id);
        const batch = product ? batchesForProduct(product.id).find((candidate) => String(candidate.id) === line.batch_id) : undefined;
        return sum + (batch?.unit_cost ?? product?.cost_price ?? 0) * numberValue(line.quantity);
      }, 0),
    [givenLines, products, batchesForProduct]
  );
  const cashTakenValue = numberValue(cashTaken);
  const cashGivenValue = numberValue(cashGiven);
  const customerSideTotal = returnedTotal + cashTakenValue;
  const shopSideTotal = givenTotal + cashGivenValue;
  const balancingDifference = shopSideTotal - customerSideTotal;
  const estimatedProfitChange = cashTakenValue - cashGivenValue + returnedCost - givenCost;

  const updateReturnLine = (index: number, patch: Partial<ReturnDraft>) => {
    setReturnLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  };

  const updateGivenLine = (index: number, patch: Partial<GivenDraft>) => {
    setGivenLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  };

  const submitExchange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSuccessMessage(null);
    if (!selectedSale) {
      setFormError("Select the original sale bill before recording an exchange.");
      return;
    }

    const validReturns = returnLines.filter((line) => line.sale_item_id && numberValue(line.quantity) > 0);
    if (givenLines.some((line) => line.product_id && !line.batch_id)) {
      setFormError("Select a cost batch for each replacement item.");
      return;
    }
    const validGiven = givenLines.filter(
      (line) => line.product_id && line.batch_id && numberValue(line.quantity) > 0
    );
    if (!validReturns.length || !validGiven.length) {
      setFormError("Add at least one returned item and one replacement item.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.post<ExchangeBillDetails>("/exchanges/", {
        original_transaction_id: selectedSale.id,
        exchange_date: exchangeDate,
        returned_items: validReturns.map((line) => ({
          original_transaction_item_id: Number(line.sale_item_id),
          quantity: Number(line.quantity),
        })),
        given_items: validGiven.map((line) => ({
          product_id: Number(line.product_id),
          batch_id: Number(line.batch_id),
          quantity: Number(line.quantity),
          unit_price: Number(line.unit_price),
        })),
        cash_taken: cashTakenValue,
        cash_given: cashGivenValue,
        note,
      });

      const bill = response.data;
      setSuccessMessage(
        `${bill.bill_no} recorded. Profit adjustment: ${formatCurrency(bill.profit_adjustment)}.`
      );
      setSelectedSaleId("");
      setReturnLines([{ sale_item_id: "", quantity: "1" }]);
      setGivenLines([{ product_id: "", batch_id: "", quantity: "1", unit_price: "0" }]);
      setProductBatches({});
      setBatchLoadingIds([]);
      setBatchErrors({});
      setCashTaken("0");
      setCashGiven("0");
      setNote("");

      setSelectedBill(bill);
      try {
        const [salesResponse, historyResponse, productsResponse] = await Promise.all([
          api.get<EligibleSale[]>("/exchanges/eligible-sales", { params: { date: saleDate } }),
          api.get<ExchangeBillDetails[]>("/exchanges/", { params: historyDate ? { date: historyDate } : {} }),
          api.get<Product[]>("/inventory/low-stock?threshold=100000"),
        ]);
        setSales(salesResponse.data);
        setHistory(historyResponse.data);
        setProducts(productsResponse.data);
      } catch (refreshError: unknown) {
        setFormError(`Exchange recorded, but the page could not refresh: ${getErrorMessage(refreshError, "refresh failed")}`);
      }
    } catch (error: unknown) {
      setFormError(getErrorMessage(error, "Could not record this exchange."));
    } finally {
      setSubmitting(false);
    }
  };

  const filteredHistory = history.filter((bill) =>
    [bill.bill_no, bill.original_bill_no, bill.customer_name]
      .join(" ")
      .toLowerCase()
      .includes(historySearch.trim().toLowerCase())
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
      <div>
        <div className="flex items-center gap-3">
          <ArrowLeftRight className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-black uppercase tracking-tight">Exchanges</h1>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Record returned and replacement items, cash movement, stock changes, and exchange profit impact.
        </p>
      </div>

      <div className="flex gap-2 border-b pb-3">
        <Button variant={activeTab === "new" ? "default" : "outline"} onClick={() => setActiveTab("new")}>
          <ArrowLeftRight className="mr-2 h-4 w-4" /> New Exchange
        </Button>
        <Button variant={activeTab === "history" ? "default" : "outline"} onClick={() => setActiveTab("history")}>
          <History className="mr-2 h-4 w-4" /> Exchange Bills
        </Button>
      </div>

      {activeTab === "new" ? (
        <form onSubmit={submitExchange} className="space-y-6">
          <Card className="border-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-black uppercase">
                <Search className="h-4 w-4 text-primary" /> Original sale bill
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-[200px_1fr]">
              <div className="space-y-2">
                <Label htmlFor="sale-date">Sale date</Label>
                <Input
                  id="sale-date"
                  type="date"
                  value={saleDate}
                  onChange={(event) => {
                    setSaleDate(event.target.value);
                    setSelectedSaleId("");
                  }}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sale-search">Find bill, customer, or item</Label>
                <Input
                  id="sale-search"
                  value={saleSearch}
                  onChange={(event) => setSaleSearch(event.target.value)}
                  placeholder="Search sale bills..."
                />
                <div className="max-h-52 overflow-y-auto rounded-lg border">
                  {salesLoading ? (
                    <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading sale bills...
                    </p>
                  ) : salesError ? (
                    <p className="p-3 text-sm text-destructive">{salesError}</p>
                  ) : matchingSales.length === 0 ? (
                    <p className="p-3 text-sm text-muted-foreground">No eligible sale bills for this date.</p>
                  ) : (
                    matchingSales.map((sale) => (
                      <button
                        key={sale.id}
                        type="button"
                        onClick={() => {
                          setSelectedSaleId(String(sale.id));
                          setReturnLines([{ sale_item_id: "", quantity: "1" }]);
                        }}
                        className={`flex w-full items-center justify-between gap-3 border-b p-3 text-left last:border-0 hover:bg-muted/50 ${
                          selectedSaleId === String(sale.id) ? "bg-primary/10" : ""
                        }`}
                      >
                        <span>
                          <span className="block font-mono text-sm font-bold">{sale.bill_no}</span>
                          <span className="block text-xs text-muted-foreground">
                            {sale.customer_name} · {new Date(sale.sale_date).toLocaleString()}
                          </span>
                        </span>
                        <Badge variant="outline">{sale.items.length} eligible item lines</Badge>
                      </button>
                    ))
                  )}
                </div>
              </div>
              {selectedSale ? (
                <div className="md:col-span-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                  Selected <strong>{selectedSale.bill_no}</strong> for <strong>{selectedSale.customer_name}</strong>.
                  Original sale date: {new Date(selectedSale.sale_date).toLocaleDateString()}.
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="border-2 border-amber-500/20">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base font-black uppercase text-amber-200">Items returned by customer</CardTitle>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!selectedSale}
                  onClick={() => setReturnLines((current) => [...current, { sale_item_id: "", quantity: "1" }])}
                >
                  <Plus className="mr-1 h-4 w-4" /> Add item
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {!selectedSale ? (
                  <p className="text-sm text-muted-foreground">Choose the original bill to select returnable items.</p>
                ) : (
                  returnLines.map((line, index) => {
                    const selectedLineId = line.sale_item_id;
                    const otherLineQuantity = returnLines.reduce(
                      (sum, other, otherIndex) =>
                        otherIndex !== index && other.sale_item_id === selectedLineId
                          ? sum + numberValue(other.quantity)
                          : sum,
                      0
                    );
                    const selectedItem = selectedSale.items.find((item) => String(item.id) === selectedLineId);
                    const maxQuantity = selectedItem
                      ? Math.max(0, selectedItem.remaining_quantity - otherLineQuantity)
                      : undefined;
                    return (
                      <div key={index} className="grid gap-2 sm:grid-cols-[1fr_100px_40px]">
                        <select
                          value={line.sale_item_id}
                          onChange={(event) => updateReturnLine(index, { sale_item_id: event.target.value })}
                          className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                          required
                        >
                          <option value="">Select returned item</option>
                          {selectedSale.items.map((item) => {
                            const alreadySelected = returnLines.reduce(
                              (sum, other, otherIndex) =>
                                otherIndex !== index && other.sale_item_id === String(item.id)
                                  ? sum + numberValue(other.quantity)
                                  : sum,
                              0
                            );
                            const available = item.remaining_quantity - alreadySelected;
                            return (
                              <option key={item.id} value={item.id} disabled={available <= 0}>
                                {item.product_name}{item.model_no ? ` (${item.model_no})` : ""} · {available} returnable
                              </option>
                            );
                          })}
                        </select>
                        <Input
                          type="number"
                          min="1"
                          max={maxQuantity}
                          step="1"
                          value={line.quantity}
                          onChange={(event) => updateReturnLine(index, { quantity: event.target.value })}
                          aria-label="Returned quantity"
                          required
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Remove returned item"
                          disabled={returnLines.length === 1}
                          onClick={() => setReturnLines((current) => current.filter((_, row) => row !== index))}
                        >
                          <Trash2 className="h-4 w-4 text-rose-400" />
                        </Button>
                      </div>
                    );
                  })
                )}
                <div className="flex items-center justify-between border-t pt-3">
                  <span className="text-sm font-bold uppercase">Returned item value</span>
                  <span className="font-mono font-black">{formatCurrency(returnedTotal)}</span>
                </div>
                <div className="space-y-2 border-t pt-3">
                  <Label htmlFor="cash-taken">Cash taken from customer</Label>
                  <Input
                    id="cash-taken"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashTaken}
                    onChange={(event) => setCashTaken(event.target.value)}
                  />
                </div>
              </CardContent>
            </Card>

            <Card className="border-2 border-cyan-500/20">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base font-black uppercase text-cyan-200">Replacement items given</CardTitle>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setGivenLines((current) => [...current, { product_id: "", batch_id: "", quantity: "1", unit_price: "0" }])}
                >
                  <Plus className="mr-1 h-4 w-4" /> Add item
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {productsError ? <p className="text-sm text-destructive">{productsError}</p> : null}
                {givenLines.map((line, index) => {
                  const productId = Number(line.product_id);
                  const availableBatches = line.product_id ? batchesForProduct(productId) : [];
                  const lineBatch = availableBatches.find((batch) => String(batch.id) === line.batch_id);
                  const reservedByOtherLines = line.batch_id
                    ? givenLines.reduce((sum, other, otherIndex) =>
                        otherIndex !== index && other.batch_id === line.batch_id
                          ? sum + numberValue(other.quantity)
                          : sum, 0)
                    : 0;
                  const availableQuantity = lineBatch
                    ? lineBatch.quantity_remaining + returnedBatchQuantity(lineBatch.id) - reservedByOtherLines
                    : undefined;
                  return (
                    <div key={index} className="grid gap-2 sm:grid-cols-[1fr_80px_120px_40px]">
                      <div className="space-y-2">
                        <select
                          value={line.product_id}
                          onChange={(event) => {
                            const product = products.find((candidate) => String(candidate.id) === event.target.value);
                            updateGivenLine(index, {
                              product_id: event.target.value,
                              batch_id: "",
                              unit_price: product ? String(product.min_selling_price || 0) : "0",
                            });
                            if (product) void fetchProductBatches(product.id);
                          }}
                          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                          required
                          disabled={productsLoading}
                        >
                          <option value="">{productsLoading ? "Loading products..." : "Select replacement"}</option>
                          {products.map((product) => {
                            const returnedToStock = selectedSale
                              ? returnLines.reduce((sum, returnLine) => {
                                  const saleItem = selectedSale.items.find(
                                    (candidate) => String(candidate.id) === returnLine.sale_item_id
                                  );
                                  return saleItem?.product_id === product.id
                                    ? sum + numberValue(returnLine.quantity)
                                    : sum;
                                }, 0)
                              : 0;
                            const availableStock = product.current_stock + returnedToStock;
                            return (
                              <option key={product.id} value={product.id} disabled={availableStock <= 0}>
                                {product.model_name}{product.model_no ? ` (${product.model_no})` : ""} · stock {availableStock}
                              </option>
                            );
                          })}
                        </select>
                        {line.product_id ? (
                          <select
                            value={line.batch_id}
                            onChange={(event) => {
                              const batch = availableBatches.find((candidate) => String(candidate.id) === event.target.value);
                              const product = products.find((candidate) => candidate.id === productId);
                              updateGivenLine(index, {
                                batch_id: event.target.value,
                                unit_price: line.unit_price === "0" && batch
                                  ? String(product?.min_selling_price || batch.unit_cost)
                                  : line.unit_price,
                              });
                            }}
                            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                            required
                            disabled={batchLoadingIds.includes(productId)}
                          >
                            <option value="">
                              {batchLoadingIds.includes(productId) ? "Loading batches..." : "Select cost batch"}
                            </option>
                            {availableBatches.map((batch) => {
                              const reserved = givenLines.reduce((sum, other, otherIndex) =>
                                otherIndex !== index && other.batch_id === String(batch.id)
                                  ? sum + numberValue(other.quantity)
                                  : sum, 0);
                              const remaining = batch.quantity_remaining + returnedBatchQuantity(batch.id) - reserved;
                              return (
                                <option
                                  key={batch.id}
                                  value={batch.id}
                                  disabled={remaining <= 0 && line.batch_id !== String(batch.id)}
                                >
                                  Received {new Date(batch.received_at).toLocaleDateString()} · Cost {formatCurrency(batch.unit_cost)} · {remaining} available
                                </option>
                              );
                            })}
                          </select>
                        ) : null}
                        {batchErrors[productId] ? (
                          <p className="text-xs text-destructive">{batchErrors[productId]}</p>
                        ) : null}
                      </div>
                      <Input
                        type="number"
                        min="1"
                        max={availableQuantity}
                        step="1"
                        value={line.quantity}
                        onChange={(event) => updateGivenLine(index, { quantity: event.target.value })}
                        aria-label="Replacement quantity"
                        required
                      />
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unit_price}
                        onChange={(event) => updateGivenLine(index, { unit_price: event.target.value })}
                        aria-label="Replacement unit price"
                        required
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove replacement item"
                        disabled={givenLines.length === 1}
                        onClick={() => setGivenLines((current) => current.filter((_, row) => row !== index))}
                      >
                        <Trash2 className="h-4 w-4 text-rose-400" />
                      </Button>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between border-t pt-3">
                  <span className="text-sm font-bold uppercase">Replacement item value</span>
                  <span className="font-mono font-black">{formatCurrency(givenTotal)}</span>
                </div>
                <div className="space-y-2 border-t pt-3">
                  <Label htmlFor="cash-given">Cash given to customer</Label>
                  <Input
                    id="cash-given"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashGiven}
                    onChange={(event) => setCashGiven(event.target.value)}
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="border-2">
            <CardContent className="grid gap-4 p-5 md:grid-cols-4">
              <div>
                <Label htmlFor="exchange-date">Exchange date</Label>
                <Input
                  id="exchange-date"
                  type="date"
                  value={exchangeDate}
                  onChange={(event) => setExchangeDate(event.target.value)}
                  required
                />
              </div>
              <div>
                <Label>Customer side total</Label>
                <p className="mt-2 font-mono text-lg font-black">{formatCurrency(customerSideTotal)}</p>
              </div>
              <div>
                <Label>Shop side total</Label>
                <p className="mt-2 font-mono text-lg font-black">{formatCurrency(shopSideTotal)}</p>
              </div>
              <div>
                <Label>Estimated profit adjustment</Label>
                <p className={`mt-2 font-mono text-lg font-black ${estimatedProfitChange < 0 ? "text-rose-300" : "text-emerald-300"}`}>
                  {formatCurrency(estimatedProfitChange)}
                </p>
              </div>
              <div className="md:col-span-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                {balancingDifference > 0
                  ? `To make both sides equal, take ${formatCurrency(balancingDifference)} more from the customer.`
                  : balancingDifference < 0
                  ? `To make both sides equal, give ${formatCurrency(Math.abs(balancingDifference))} more to the customer.`
                  : "Both sides currently balance. You can still change either amount."}
                <span className="ml-1 font-bold">Unequal exchanges are allowed.</span>
              </div>
              <div className="space-y-2 md:col-span-4">
                <Label htmlFor="exchange-note">Note (optional)</Label>
                <Input
                  id="exchange-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Reason or additional details"
                />
              </div>
              {formError ? <p className="md:col-span-4 text-sm font-semibold text-destructive">{formError}</p> : null}
              {successMessage ? <p className="md:col-span-4 text-sm font-semibold text-emerald-400">{successMessage}</p> : null}
              <div className="md:col-span-4 flex justify-end">
                <Button type="submit" disabled={submitting || !selectedSale}>
                  {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowLeftRight className="mr-2 h-4 w-4" />}
                  Record Exchange
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      ) : (
        <div className="space-y-4">
          <Card className="border-2">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-2">
                <Label htmlFor="history-date">Filter by exchange date</Label>
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-muted-foreground" />
                  <Input
                    id="history-date"
                    type="date"
                    value={historyDate}
                    onChange={(event) => setHistoryDate(event.target.value)}
                    className="w-44"
                  />
                  <Button type="button" variant="outline" onClick={() => setHistoryDate("")}>All dates</Button>
                </div>
              </div>
              <div className="w-full space-y-2 sm:max-w-sm">
                <Label htmlFor="history-search">Search exchange bills</Label>
                <Input
                  id="history-search"
                  value={historySearch}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Exchange number, original bill, customer"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="border-2 overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Exchange bill</TableHead>
                  <TableHead>Original sale</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Customer side</TableHead>
                  <TableHead className="text-right">Shop side</TableHead>
                  <TableHead className="text-right">Profit impact</TableHead>
                  <TableHead className="text-center">View</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historyLoading ? (
                  <TableRow><TableCell colSpan={8} className="h-28 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></TableCell></TableRow>
                ) : historyError ? (
                  <TableRow><TableCell colSpan={8} className="h-28 text-center text-destructive">{historyError}</TableCell></TableRow>
                ) : filteredHistory.length === 0 ? (
                  <TableRow><TableCell colSpan={8} className="h-28 text-center text-muted-foreground">No exchange bills found.</TableCell></TableRow>
                ) : (
                  filteredHistory.map((bill) => (
                    <TableRow
                      key={bill.id}
                      className="cursor-pointer hover:bg-muted/30"
                      onClick={() => setSelectedBill(bill)}
                    >
                      <TableCell className="font-mono text-xs">{new Date(bill.exchange_date).toLocaleDateString()}</TableCell>
                      <TableCell className="font-mono font-bold">{bill.bill_no}</TableCell>
                      <TableCell>
                        <span className="block font-mono text-xs font-bold">{bill.original_bill_no}</span>
                        <span className="text-[10px] text-muted-foreground">
                          Sale {bill.original_sale_date ? new Date(bill.original_sale_date).toLocaleDateString() : "—"}
                        </span>
                      </TableCell>
                      <TableCell>{bill.customer_name}</TableCell>
                      <TableCell className="text-right font-mono">{formatCurrency(bill.customer_side_total)}</TableCell>
                      <TableCell className="text-right font-mono">{formatCurrency(bill.shop_side_total)}</TableCell>
                      <TableCell className={`text-right font-mono font-bold ${bill.profit_adjustment < 0 ? "text-rose-300" : "text-emerald-300"}`}>
                        {formatCurrency(bill.profit_adjustment)}
                      </TableCell>
                      <TableCell className="text-center">
                        <Button type="button" size="sm" variant="outline" onClick={(event) => {
                          event.stopPropagation();
                          setSelectedBill(bill);
                        }}>
                          <Eye className="mr-1 h-3.5 w-3.5" /> View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </div>
      )}

      <BillOverlay
        transactionId={selectedBill?.transaction_id ?? null}
        initialData={selectedBill ? toOverlayData(selectedBill) : null}
        onDeleted={() => setDataRefreshKey((current) => current + 1)}
        onClose={() => setSelectedBill(null)}
      />
    </div>
  );
}

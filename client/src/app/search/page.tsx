"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Users, FileText, Activity, Package, Search, ChevronRight } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Badge } from "../../components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import BillOverlay from "../../components/BillOverlay";
import ProductCatalogueOverlay from "../../components/ProductCatalogueOverlay";
import api, { resolveAssetUrl } from "../../lib/api";
import type {
  BillOverlayData,
  SearchProduct,
  SearchPurchaseBill,
  SearchResponse,
  SearchSuggestionsResponse,
  SearchTransaction,
} from "../../lib/types";

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  // Overlays
  const [selectedTransactionId, setSelectedTransactionId] = useState<number | null>(null);
  const [selectedBillData, setSelectedBillData] = useState<BillOverlayData | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);

  // Suggestions state
  const [suggestions, setSuggestions] = useState<SearchSuggestionsResponse | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  // Debounced live suggestions
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions(null);
      setShowSuggestions(false);
      return;
    }

    const timer = setTimeout(async () => {
      setSuggestionsLoading(true);
      try {
        const res = await api.get<SearchSuggestionsResponse>("/search/suggestions", {
          params: { query: trimmed, limit: 5 },
        });
        setSuggestions(res.data);
        setShowSuggestions(true);
      } catch {
        // Silently ignore suggestions error
      } finally {
        setSuggestionsLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query]);

  // Click outside to dismiss suggestions
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearch = async (searchTerm?: string) => {
    const term = (searchTerm ?? query).trim();
    if (!term) {
      setError("Enter a search term to continue.");
      return;
    }

    setShowSuggestions(false);
    setLoading(true);
    setError(null);
    setSearched(true);

    try {
      const response = await api.get<SearchResponse>("/search/global", {
        params: { query: term },
      });
      setResults(response.data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Search request failed.";
      setError(message);
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  const openLink = (path: string) => {
    window.location.href = path;
  };

  const openTransactionOverlay = (txn: SearchTransaction) => {
    setSelectedTransactionId(txn.id);
    setSelectedBillData({
      id: txn.id,
      type: txn.type,
      date: txn.created_at,
      stakeholder_name: txn.stakeholder_name || "Walk-in Customer",
      total_amount: txn.total_amount,
      paid_amount: txn.paid_amount,
      payment_mode: txn.payment_mode,
      description: `Global search transaction ${txn.type}`,
      items: [],
    });
  };

  const openBillOverlay = (bill: SearchPurchaseBill) => {
    setSelectedTransactionId(bill.id);
    setSelectedBillData({
      id: bill.id,
      type: "PURCHASE",
      date: bill.date || new Date().toISOString(),
      stakeholder_name: bill.vendor_name || "Unknown Vendor",
      total_amount: bill.total_amount,
      paid_amount: bill.total_amount,
      payment_mode: "N/A",
      description: `Purchase bill ${bill.bill_no || `#${bill.id}`}`,
      file_path: bill.file_path,
      items: bill.items.map((item) => ({
        product_id: item.product_id,
        product_name: item.product_name,
        model_no: item.model_no,
        quantity: item.quantity,
        unit_price: item.unit_price,
        total_price: item.total_price ?? item.quantity * item.unit_price,
      })),
    });
  };

  const hasSuggestions =
    suggestions &&
    (suggestions.products.length > 0 ||
      suggestions.stakeholders.length > 0 ||
      suggestions.purchase_bills.length > 0);

  return (
    <div className="max-w-6xl mx-auto space-y-6 p-4 text-left">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-4xl font-black tracking-tight uppercase">Global Search</h1>
          <p className="text-muted-foreground text-sm font-bold uppercase opacity-50">
            Search inventory products, customers, vendors, transactions and purchase bills
          </p>
        </div>
        <div ref={searchContainerRef} className="relative flex flex-col md:flex-row gap-3 w-full md:w-auto">
          <div className="relative w-full md:w-[460px]">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => {
                if (hasSuggestions) setShowSuggestions(true);
              }}
              placeholder="Search products, customers, bills, transactions..."
              className="h-12 w-full pr-10"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  handleSearch();
                } else if (event.key === "Escape") {
                  setShowSuggestions(false);
                }
              }}
            />
            {suggestionsLoading && (
              <div className="absolute right-3 top-3.5 text-xs text-muted-foreground animate-pulse">
                ...
              </div>
            )}

            {/* Quick Suggestions Dropdown */}
            {showSuggestions && hasSuggestions && (
              <div className="absolute left-0 right-0 top-14 z-50 rounded-xl border border-zinc-800 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-md">
                <div className="max-h-96 overflow-y-auto space-y-3 p-1">
                  {/* Products Section */}
                  {suggestions.products.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Package className="h-3 w-3 text-primary" /> Inventory Products
                      </p>
                      <div className="space-y-1">
                        {suggestions.products.map((p) => (
                          <div
                            key={`sug-p-${p.id}`}
                            className="flex items-center justify-between rounded-lg p-2 text-xs hover:bg-zinc-800/60 cursor-pointer transition"
                            onClick={() => {
                              setShowSuggestions(false);
                              setSelectedProductId(p.id);
                            }}
                          >
                            <div>
                              <p className="font-bold text-zinc-100">
                                {p.brand} {p.model_name}
                              </p>
                              <p className="text-[10px] font-mono text-zinc-400">
                                Model: {p.model_no} {p.category_name && `• ${p.category_name}`}
                              </p>
                            </div>
                            <div className="text-right">
                              <Badge
                                variant={p.current_stock > 5 ? "default" : "destructive"}
                                className="text-[10px]"
                              >
                                Stock: {p.current_stock}
                              </Badge>
                              <p className="text-[10px] font-mono text-zinc-400 mt-0.5">
                                ₹{p.cost_price.toLocaleString("en-IN")}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Stakeholders Section */}
                  {suggestions.stakeholders.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Users className="h-3 w-3 text-primary" /> Customers & Vendors
                      </p>
                      <div className="space-y-1">
                        {suggestions.stakeholders.map((s) => (
                          <div
                            key={`sug-s-${s.id}`}
                            className="flex items-center justify-between rounded-lg p-2 text-xs hover:bg-zinc-800/60 cursor-pointer transition"
                            onClick={() => {
                              setShowSuggestions(false);
                              openLink(s.type === "VENDOR" ? `/vendors/${s.id}` : `/customers/${s.id}`);
                            }}
                          >
                            <div>
                              <p className="font-bold text-zinc-100">{s.name}</p>
                              <p className="text-[10px] text-zinc-400">{s.phone_no || "No phone"}</p>
                            </div>
                            <div className="text-right">
                              <Badge variant={s.type === "VENDOR" ? "secondary" : "outline"} className="text-[10px]">
                                {s.type}
                              </Badge>
                              <p className="text-[10px] font-mono font-bold mt-0.5">
                                Bal: ₹{s.balance.toLocaleString("en-IN")}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Purchase Bills Section */}
                  {suggestions.purchase_bills.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <FileText className="h-3 w-3 text-primary" /> Purchase Bills
                      </p>
                      <div className="space-y-1">
                        {suggestions.purchase_bills.map((b) => (
                          <div
                            key={`sug-b-${b.id}`}
                            className="flex items-center justify-between rounded-lg p-2 text-xs hover:bg-zinc-800/60 cursor-pointer transition"
                            onClick={() => {
                              const searchTerm = b.bill_no || b.vendor_name || "";
                              setQuery(searchTerm);
                              if (searchTerm) handleSearch(searchTerm);
                            }}
                          >
                            <div>
                              <p className="font-bold text-zinc-100">Bill #{b.bill_no || b.id}</p>
                              <p className="text-[10px] text-zinc-400">Vendor: {b.vendor_name || "Unknown"}</p>
                            </div>
                            <div className="text-right">
                              <span className="font-mono text-xs font-bold text-zinc-200">
                                ₹{b.total_amount.toLocaleString("en-IN")}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Footer hit Enter for all */}
                  <div
                    className="border-t border-zinc-800 pt-2 px-2 pb-1 text-center cursor-pointer hover:text-primary transition"
                    onClick={() => handleSearch()}
                  >
                    <p className="text-[11px] font-bold text-muted-foreground hover:text-primary flex items-center justify-center gap-1">
                      Press <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-300">Enter</kbd> to view full results <ChevronRight className="h-3 w-3" />
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
          <Button onClick={() => handleSearch()} disabled={loading} className="h-12 font-bold px-6">
            <Search className="h-4 w-4 mr-1.5" />
            {loading ? "Searching..." : "Search"}
          </Button>
        </div>
      </div>

      {error && (
        <Card className="border-destructive border-2">
          <CardContent>
            <p className="text-sm text-destructive">{error}</p>
          </CardContent>
        </Card>
      )}

      {searched && !loading && (
        <div className="space-y-6">
          {/* 1. INVENTORY PRODUCTS SECTION */}
          <Card className="border-2">
            <CardHeader>
              <CardTitle className="text-lg font-black uppercase flex items-center gap-2">
                <Package className="h-4 w-4" /> Inventory Products ({results?.products?.length || 0})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {results?.products && results.products.length > 0 ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-[10px] uppercase">Product</TableHead>
                        <TableHead className="text-[10px] uppercase">Model No</TableHead>
                        <TableHead className="text-[10px] uppercase">Category</TableHead>
                        <TableHead className="text-[10px] uppercase">Cost Price</TableHead>
                        <TableHead className="text-[10px] uppercase">Min Sell Price</TableHead>
                        <TableHead className="text-[10px] uppercase">Stock</TableHead>
                        <TableHead className="text-[10px] uppercase text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {results.products.map((p) => (
                        <TableRow
                          key={p.id}
                          className="hover:bg-muted/20 cursor-pointer"
                          onClick={() => setSelectedProductId(p.id)}
                        >
                          <TableCell className="text-xs font-bold">
                            <div className="flex items-center gap-2">
                              {p.image_url ? (
                                <img
                                  src={resolveAssetUrl(p.image_url) || p.image_url}
                                  alt={p.model_name}
                                  className="h-8 w-8 rounded object-cover border"
                                />
                              ) : (
                                <div className="h-8 w-8 rounded bg-muted/40 flex items-center justify-center text-[10px] text-muted-foreground">
                                  N/A
                                </div>
                              )}
                              <span>
                                {p.brand} {p.model_name}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-xs font-mono">{p.model_no}</TableCell>
                          <TableCell className="text-xs">{p.category_name || "Uncategorized"}</TableCell>
                          <TableCell className="text-xs font-mono">₹{p.cost_price.toLocaleString("en-IN")}</TableCell>
                          <TableCell className="text-xs font-mono">₹{p.min_selling_price.toLocaleString("en-IN")}</TableCell>
                          <TableCell className="text-xs">
                            <Badge
                              variant={p.current_stock > 5 ? "default" : p.current_stock > 0 ? "secondary" : "destructive"}
                              className="text-[10px] font-bold"
                            >
                              {p.current_stock} units
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex justify-end gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-[11px] font-bold"
                                onClick={() => setSelectedProductId(p.id)}
                              >
                                View Details
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-[11px] font-bold"
                                onClick={() => openLink(`/inventory?search=${encodeURIComponent(p.model_no || p.model_name)}`)}
                              >
                                In Inventory
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No matching inventory products found.</p>
              )}
            </CardContent>
          </Card>

          {/* 2. STAKEHOLDERS SECTION */}
          <Card className="border-2">
            <CardHeader>
              <CardTitle className="text-lg font-black uppercase flex items-center gap-2">
                <Users className="h-4 w-4" /> Stakeholders ({results?.stakeholders?.length || 0})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {results?.stakeholders.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {results.stakeholders.map((item) => (
                    <div key={item.id} className="rounded-xl border p-4 hover:border-primary transition-colors">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-bold text-sm">{item.name}</p>
                          <p className="text-[10px] text-muted-foreground">{item.type}</p>
                        </div>
                        <Badge variant={item.type === "VENDOR" ? "secondary" : "default"} className="text-[10px] font-bold">
                          {item.type}
                        </Badge>
                      </div>
                      <p className="text-[10px] mt-2 text-muted-foreground">{item.phone_no || "No phone"}</p>
                      <p className="text-[10px] font-bold mt-2">Balance: ₹{item.balance.toLocaleString("en-IN")}</p>
                      <div className="mt-4">
                        <Button variant="outline" size="sm" onClick={() => openLink(item.type === "VENDOR" ? `/vendors/${item.id}` : `/customers/${item.id}`)}>
                          View Profile
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No matching customers or vendors found.</p>
              )}
            </CardContent>
          </Card>

          {/* 3. TRANSACTIONS SECTION */}
          <Card className="border-2">
            <CardHeader>
              <CardTitle className="text-lg font-black uppercase flex items-center gap-2">
                <Activity className="h-4 w-4" /> Transactions ({results?.transactions?.length || 0})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {results?.transactions.length ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-[10px] uppercase">Date</TableHead>
                        <TableHead className="text-[10px] uppercase">Type</TableHead>
                        <TableHead className="text-[10px] uppercase">Counterparty</TableHead>
                        <TableHead className="text-[10px] uppercase">Amount</TableHead>
                        <TableHead className="text-[10px] uppercase">Mode</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {results.transactions.map((txn) => (
                        <TableRow key={txn.id} className="cursor-pointer hover:bg-muted/20" onClick={() => openTransactionOverlay(txn)}>
                          <TableCell className="text-xs font-mono">{new Date(txn.created_at).toLocaleDateString()}</TableCell>
                          <TableCell className="text-xs">{txn.type}</TableCell>
                          <TableCell className="text-xs">{txn.stakeholder_name || "Walk-in"}</TableCell>
                          <TableCell className="text-xs font-mono">₹{txn.total_amount.toLocaleString("en-IN")}</TableCell>
                          <TableCell className="text-xs">{txn.payment_mode}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No matching transactions found.</p>
              )}
            </CardContent>
          </Card>

          {/* 4. PURCHASE BILLS SECTION */}
          <Card className="border-2">
            <CardHeader>
              <CardTitle className="text-lg font-black uppercase flex items-center gap-2">
                <FileText className="h-4 w-4" /> Purchase Bills ({results?.purchase_bills?.length || 0})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {results?.purchase_bills.length ? (
                <div className="space-y-4">
                  {results.purchase_bills.map((bill) => (
                    <div
                      key={bill.id}
                      className="flex cursor-pointer flex-col gap-4 rounded-xl border bg-zinc-950/20 p-5"
                      onClick={() => openBillOverlay(bill)}
                    >
                      {/* Top Metadata Header Row */}
                      <div className="flex flex-col gap-4 border-b border-zinc-800/50 pb-3 md:flex-row md:items-start md:justify-between">
                        <div>
                          <h3 className="font-black text-lg tracking-tight uppercase text-white">Bill {bill.bill_no || `#${bill.id}`}</h3>
                          <div className="mt-1 space-y-0.5 text-[11px] font-bold uppercase text-muted-foreground opacity-75">
                            <p>Vendor: <span className="text-white">{bill.vendor_name}</span></p>
                            <p>Total Amount: <span className="text-white font-mono">₹{bill.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span></p>
                            <p>Date Added: <span className="text-white font-mono">{bill.date ? new Date(bill.date).toLocaleDateString() : "Unknown"}</span></p>
                          </div>
                        </div>

                        <Link
                          href={`/vendors/${bill.vendor_id}`}
                          className="inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-bold text-zinc-300 transition hover:bg-zinc-800"
                          onClick={(event) => event.stopPropagation()}
                        >
                          View Vendor
                        </Link>
                      </div>

                      {/* Middle Line Items Inventory Grid Segment */}
                      {bill.items && bill.items.length > 0 ? (
                        <div className="max-w-4xl rounded-xl border border-zinc-800/60 bg-zinc-900/40 p-4">
                          <p className="mb-2.5 text-[10px] font-black uppercase tracking-wider text-muted-foreground/60">Purchased Items Breakdown</p>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {bill.items.map((item: any, idx: number) => {
                              const resolvedName = item.product_name ||
                                `${item.brand ? item.brand + " " : ""}${item.model_name || "Product"} (${item.model_no || "N/A"})`;

                              return (
                                <div key={`${bill.id}-item-${idx}`} className="flex items-center justify-between gap-4 rounded-lg border border-zinc-800/40 bg-zinc-950/50 p-3">
                                  <div className="space-y-0.5">
                                    <p className="text-xs font-bold tracking-tight text-zinc-200">{resolvedName}</p>
                                    <p className="font-mono text-[10px] font-medium text-zinc-500">
                                      Qty: {item.quantity} × ₹{item.unit_price.toLocaleString("en-IN")}
                                    </p>
                                  </div>
                                  <div className="flex flex-col items-end gap-1 text-right">
                                    <span className="font-mono text-xs font-bold text-zinc-400">
                                      ₹{(item.total_price || (item.quantity * item.unit_price)).toLocaleString("en-IN")}
                                    </span>
                                    <button
                                      type="button"
                                      className="text-[9px] font-bold uppercase tracking-wide text-primary/80 underline transition hover:text-primary"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        if (item.product_id) {
                                          setSelectedProductId(item.product_id);
                                        } else {
                                          openLink(`/inventory?search=${encodeURIComponent(item.model_no || item.product_name || "")}`);
                                        }
                                      }}
                                    >
                                      Track Item
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <p className="px-1 text-xs italic text-zinc-500">No separate itemized logs registered under this manual total record.</p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No matching purchase bills found.</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Bill / Invoice Details Overlay */}
      <BillOverlay
        transactionId={selectedTransactionId}
        onDeleted={() => handleSearch(query)}
        onClose={() => {
          setSelectedTransactionId(null);
          setSelectedBillData(null);
        }}
        initialData={selectedBillData}
      />

      {/* Product Details & Movement History Overlay */}
      <ProductCatalogueOverlay
        productId={selectedProductId}
        onClose={() => setSelectedProductId(null)}
      />
    </div>
  );
}

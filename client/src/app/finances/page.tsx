"use client";

import { useState, useEffect } from "react";
import axios from "axios";
import { DollarSign, TrendingUp, TrendingDown, PlusCircle, Loader2, RefreshCw, CalendarDays, Wallet, Building2, Package, Users, FileText, ChevronLeft, ChevronRight, Boxes, Info, Calendar, Eye, EyeOff, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Skeleton } from "../../components/ui/skeleton";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { Badge } from "../../components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import BillOverlay from "../../components/BillOverlay";
import api from "../../lib/api";
import type { BillOverlayData, DailySummary, ProfitReportResponse, SystemBalance, StockReport, StockCalendarResponse } from "../../lib/types";

export default function FinancesPage() {
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [balances, setBalances] = useState<SystemBalance | null>(null);
  const [ledger, setLedger] = useState<any[]>([]);
  const [deletingLedgerId, setDeletingLedgerId] = useState<string | null>(null);
  const [monthlyReport, setMonthlyReport] = useState<ProfitReportResponse | null>(null);
  const [yearlyReport, setYearlyReport] = useState<ProfitReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTransactionId, setSelectedTransactionId] = useState<number | null>(null);
  const [selectedBillData, setSelectedBillData] = useState<BillOverlayData | null>(null);

  // Edit Balances
  const [editingBalances, setEditingBalances] = useState(false);
  const [editCash, setEditCash] = useState("");
  const [editBank, setEditBank] = useState("");

  // Profit eye toggles — hidden by default
  const [showGrossProfit, setShowGrossProfit] = useState(false);
  const [showNetProfit, setShowNetProfit] = useState(false);
  const HIDDEN = "₹••••••";

  // Expense Form
  const [expItem, setExpItem] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expMode, setExpMode] = useState<"CASH" | "ONLINE">("CASH");
  const [expDesc, setExpDesc] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Stock Valuation & Movement Report State
  const [stockPeriod, setStockPeriod] = useState<"day" | "month" | "year">("day");
  const [stockDate, setStockDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [stockReport, setStockReport] = useState<StockReport | null>(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [calendarCache, setCalendarCache] = useState<StockCalendarResponse>({ day: [], month: [], year: [] });
  const [calDate, setCalDate] = useState(() => new Date());

  const fetchStockReport = async (period: "day" | "month" | "year", dateKey?: string) => {
    try {
      setStockLoading(true);
      const today = new Date();
      const defaultKey =
        period === "day"
          ? today.toISOString().slice(0, 10)
          : period === "month"
          ? today.toISOString().slice(0, 7)
          : today.toISOString().slice(0, 4);
      const targetDate = dateKey || defaultKey;
      setStockPeriod(period);
      setStockDate(targetDate);
      const res = await api.get(`/finances/stock-report?period=${period}&date=${targetDate}`);
      setStockReport(res.data);
    } catch (err) {
      console.error("Stock Report Error:", err);
    } finally {
      setStockLoading(false);
    }
  };

  const fetchCalendarCache = async () => {
    try {
      const res = await api.get("/finances/stock-report/calendar");
      setCalendarCache(res.data);
    } catch (err) {
      console.error("Stock Calendar Error:", err);
    }
  };

  const fetchSummary = async () => {
    try {
      setLoading(true);
      const [sumRes, balRes, ledgRes, monthlyRes, yearlyRes] = await Promise.all([
        api.get("/finances/daily-summary"),
        api.get("/finances/balances"),
        api.get("/finances/ledger"),
        api.get("/finances/profit-report?period=monthly"),
        api.get("/finances/profit-report?period=yearly")
      ]);
      setSummary(sumRes.data);
      setBalances(balRes.data);
      setLedger(ledgRes.data);
      setMonthlyReport(monthlyRes.data);
      setYearlyReport(yearlyRes.data);
      setEditCash(balRes.data.cash_balance.toString());
      setEditBank(balRes.data.bank_balance.toString());
      await Promise.all([fetchCalendarCache(), fetchStockReport(stockPeriod, stockDate)]);
    } catch (err) {
      console.error("Finance Error:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchSummary(); }, []);

  const handleUpdateBalances = async () => {
    try {
      setSubmitting(true);
      const res = await api.put("/finances/balances", {
        cash_balance: parseFloat(editCash),
        bank_balance: parseFloat(editBank)
      });
      setBalances(res.data);
      setEditingBalances(false);
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to update balances (Requires Admin).");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expItem || !expAmount) return alert("Item and amount are required!");
    try {
      setSubmitting(true);
      const params = new URLSearchParams({
        item: expItem,
        amount: expAmount,
        mode: expMode,
      });
      if (expDesc) params.set("description", expDesc);
      await api.post(`/finances/expenses/?${params.toString()}`);
      setExpItem(""); setExpAmount(""); setExpDesc("");
      fetchSummary();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to add expense");
    } finally {
      setSubmitting(false);
    }
  };

  const fmt = (v: number) => `₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

  const openLedgerOverlay = (entry: any) => {
    const recordId = Number(String(entry.id).split("_").pop());
    setSelectedTransactionId(Number.isFinite(recordId) ? recordId : null);
    setSelectedBillData({
      id: entry.id,
      type: entry.type,
      date: entry.date,
      stakeholder_name: entry.description || "Ledger Entry",
      total_amount: Number(entry.amount),
      paid_amount: Number(entry.amount),
      payment_mode: entry.mode || "N/A",
      description: entry.description,
      items: [],
    });
  };

  const handleDeleteLedgerEntry = async (entry: { id: string }) => {
    const [kind, id] = String(entry.id).split("_");
    const endpoint = kind === "txn"
      ? `/transactions/${id}`
      : kind === "exp"
      ? `/finances/expenses/${id}`
      : kind === "rep"
      ? `/repayments/${id}`
      : null;
    if (!endpoint) return;

    try {
      setDeletingLedgerId(entry.id);
      await api.delete(endpoint);
      await fetchSummary();
    } catch (error: unknown) {
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data?.detail
        : undefined;
      alert(detail || "Failed to delete ledger entry.");
    } finally {
      setDeletingLedgerId(null);
    }
  };

  const MetricSkeleton = () => (
    <CardContent className="p-6 space-y-3"><Skeleton className="h-4 w-24" /><Skeleton className="h-10 w-32" /></CardContent>
  );

  return (
    <div className="max-w-6xl mx-auto space-y-8 p-4 text-left">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-4xl font-black tracking-tight uppercase">Finances & Ledgers</h1>
          <p className="text-muted-foreground text-sm font-bold uppercase opacity-50">Master Dashboard</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchSummary} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        
        {/* CASH & BANK BALANCES */}
        <div className="md:col-span-1 space-y-4">
          <Card className="border-2 bg-card">
            <CardHeader className="pb-2">
              <CardTitle className="flex justify-between items-center text-sm font-black uppercase text-muted-foreground">
                <span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-primary" /> SYSTEM BALANCES</span>
                <Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={() => setEditingBalances(!editingBalances)}>
                  {editingBalances ? "Cancel" : "Edit"}
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {loading ? <MetricSkeleton /> : (
                <>
                  <div className="p-4 bg-muted/30 rounded-xl border">
                    <p className="text-[10px] font-bold uppercase text-muted-foreground mb-1">CASH IN HAND</p>
                    {editingBalances ? (
                      <Input type="number" value={editCash} onChange={e => setEditCash(e.target.value)} className="h-10 font-bold" />
                    ) : (
                      <p className="text-3xl font-black font-mono tracking-tight">{fmt(balances?.cash_balance || 0)}</p>
                    )}
                  </div>
                  <div className="p-4 bg-muted/30 rounded-xl border">
                    <p className="text-[10px] font-bold uppercase text-muted-foreground mb-1">BANK BALANCE (ONLINE)</p>
                    {editingBalances ? (
                      <Input type="number" value={editBank} onChange={e => setEditBank(e.target.value)} className="h-10 font-bold" />
                    ) : (
                      <p className="text-3xl font-black font-mono tracking-tight">{fmt(balances?.bank_balance || 0)}</p>
                    )}
                  </div>
                  {editingBalances && (
                    <Button onClick={handleUpdateBalances} disabled={submitting} className="w-full font-bold">
                      {submitting ? <Loader2 className="animate-spin h-4 w-4 mr-2" /> : "Save Changes"}
                    </Button>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        {/* PROFIT REPORTS & LEDGER */}
        <div className="md:col-span-2">
          <Card className="border-2 h-full">
            <CardContent className="pt-6">
              <Tabs defaultValue="daily" className="w-full">
                <TabsList className="grid w-full grid-cols-5 mb-6">
                  <TabsTrigger value="daily" className="font-bold uppercase text-xs">Today</TabsTrigger>
                  <TabsTrigger value="monthly" className="font-bold uppercase text-xs">This Month</TabsTrigger>
                  <TabsTrigger value="yearly" className="font-bold uppercase text-xs">This Year</TabsTrigger>
                  <TabsTrigger value="stock-report" className="font-bold uppercase text-xs text-primary">Stock</TabsTrigger>
                  <TabsTrigger value="ledger" className="font-bold uppercase text-xs bg-primary/10">Ledger</TabsTrigger>
                </TabsList>
                
                <TabsContent value="daily" className="space-y-4">
                  {!loading && summary && (
                    <div className="flex items-center gap-2 mb-4 text-xs font-bold text-muted-foreground">
                      <CalendarDays className="h-4 w-4" /> {summary.date} • Checked by: {summary.checked_by}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 border-2 rounded-xl">
                      <p className="text-[10px] font-black uppercase text-muted-foreground">Revenue</p>
                      <p className="text-2xl font-black font-mono mt-1">{fmt(summary?.revenue || 0)}</p>
                    </div>
                    <div className="p-4 border-2 rounded-xl">
                      <p className="text-[10px] font-black uppercase text-muted-foreground">Expenses</p>
                      <p className="text-2xl font-black font-mono mt-1 text-danger">{fmt(summary?.expenses || 0)}</p>
                    </div>
                    <div className="p-4 border-2 rounded-xl">
                      <div className="flex items-center justify-between mb-1">
                        <p className="text-[10px] font-black uppercase text-muted-foreground">Gross Profit</p>
                        <button type="button" onClick={() => setShowGrossProfit(v => !v)} className="text-muted-foreground hover:text-foreground">
                          {showGrossProfit ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <p className="text-2xl font-black font-mono mt-1 text-success">
                        {showGrossProfit ? fmt(summary?.gross_profit || 0) : HIDDEN}
                      </p>
                    </div>
                    <div className="p-4 border-2 rounded-xl bg-success/10 border-success/30">
                      <div className="flex items-center justify-between mb-1">
                        <p className="text-[10px] font-black uppercase text-success">Net Profit</p>
                        <button type="button" onClick={() => setShowNetProfit(v => !v)} className="text-success/60 hover:text-success">
                          {showNetProfit ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <p className="text-3xl font-black font-mono mt-1 text-success">
                        {showNetProfit ? fmt(summary?.net_profit || 0) : HIDDEN}
                      </p>
                    </div>
                  </div>
                </TabsContent>
                <TabsContent value="monthly" className="space-y-4">
                  {monthlyReport ? (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="p-4 border-2 rounded-xl">
                          <p className="text-[10px] font-black uppercase text-muted-foreground">Revenue</p>
                          <p className="text-2xl font-black font-mono mt-1">{fmt(monthlyReport.data.reduce((sum, row) => sum + row.revenue, 0))}</p>
                        </div>
                        <div className="p-4 border-2 rounded-xl">
                          <p className="text-[10px] font-black uppercase text-muted-foreground">Expenses</p>
                          <p className="text-2xl font-black font-mono mt-1 text-danger">{fmt(monthlyReport.data.reduce((sum, row) => sum + row.expenses, 0))}</p>
                        </div>
                        <div className="p-4 border-2 rounded-xl bg-success/10 border-success/30">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[10px] font-black uppercase text-success">Net Profit</p>
                            <button type="button" onClick={() => setShowNetProfit(v => !v)} className="text-success/60 hover:text-success">
                              {showNetProfit ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                          <p className="text-2xl font-black font-mono mt-1 text-success">
                            {showNetProfit ? fmt(monthlyReport.data.reduce((sum, row) => sum + row.net_profit, 0)) : HIDDEN}
                          </p>
                        </div>
                      </div>
                      <div className="rounded-xl border overflow-hidden">
                        <Table>
                          <TableHeader className="bg-muted/50">
                            <TableRow>
                              <TableHead className="text-[10px] font-black uppercase">Month</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Revenue</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Gross Profit</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Expenses</TableHead>
                              <TableHead className="text-right text-[10px] font-black uppercase">Net Profit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {monthlyReport.data.map((row) => (
                              <TableRow key={row.label}>
                                <TableCell className="font-bold">{row.label}</TableCell>
                                <TableCell className="font-mono">{fmt(row.revenue)}</TableCell>
                                <TableCell className="font-mono text-success">{showGrossProfit ? fmt(row.gross_profit) : HIDDEN}</TableCell>
                                <TableCell className="font-mono text-danger">{fmt(row.expenses)}</TableCell>
                                <TableCell className="text-right font-mono font-bold">{showNetProfit ? fmt(row.net_profit) : HIDDEN}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  ) : (
                    <div className="p-8 text-center text-muted-foreground font-bold">Monthly report is not available right now.</div>
                  )}
                </TabsContent>
                <TabsContent value="yearly" className="space-y-4">
                  {yearlyReport ? (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="p-4 border-2 rounded-xl">
                          <p className="text-[10px] font-black uppercase text-muted-foreground">Revenue</p>
                          <p className="text-2xl font-black font-mono mt-1">{fmt(yearlyReport.data.reduce((sum, row) => sum + row.revenue, 0))}</p>
                        </div>
                        <div className="p-4 border-2 rounded-xl">
                          <p className="text-[10px] font-black uppercase text-muted-foreground">Expenses</p>
                          <p className="text-2xl font-black font-mono mt-1 text-danger">{fmt(yearlyReport.data.reduce((sum, row) => sum + row.expenses, 0))}</p>
                        </div>
                        <div className="p-4 border-2 rounded-xl bg-success/10 border-success/30">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[10px] font-black uppercase text-success">Net Profit</p>
                            <button type="button" onClick={() => setShowNetProfit(v => !v)} className="text-success/60 hover:text-success">
                              {showNetProfit ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                          <p className="text-2xl font-black font-mono mt-1 text-success">
                            {showNetProfit ? fmt(yearlyReport.data.reduce((sum, row) => sum + row.net_profit, 0)) : HIDDEN}
                          </p>
                        </div>
                      </div>
                      <div className="rounded-xl border overflow-hidden">
                        <Table>
                          <TableHeader className="bg-muted/50">
                            <TableRow>
                              <TableHead className="text-[10px] font-black uppercase">Year</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Revenue</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Gross Profit</TableHead>
                              <TableHead className="text-[10px] font-black uppercase">Expenses</TableHead>
                              <TableHead className="text-right text-[10px] font-black uppercase">Net Profit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {yearlyReport.data.map((row) => (
                              <TableRow key={row.label}>
                                <TableCell className="font-bold">{row.label}</TableCell>
                                <TableCell className="font-mono">{fmt(row.revenue)}</TableCell>
                                <TableCell className="font-mono text-success">{showGrossProfit ? fmt(row.gross_profit) : HIDDEN}</TableCell>
                                <TableCell className="font-mono text-danger">{fmt(row.expenses)}</TableCell>
                                <TableCell className="text-right font-mono font-bold">{showNetProfit ? fmt(row.net_profit) : HIDDEN}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  ) : (
                    <div className="p-8 text-center text-muted-foreground font-bold">Yearly report is not available right now.</div>
                  )}
                </TabsContent>

                {/* STOCK VALUATION & MOVEMENT REPORT TAB */}
                <TabsContent value="stock-report" className="space-y-4">
                  {/* Period Switcher & Date Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-muted/30 rounded-xl border">
                    <div className="flex items-center gap-1 bg-background p-1 rounded-lg border">
                      <Button
                        type="button"
                        variant={stockPeriod === "day" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs font-bold uppercase px-3"
                        onClick={() => fetchStockReport("day")}
                      >
                        Day
                      </Button>
                      <Button
                        type="button"
                        variant={stockPeriod === "month" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs font-bold uppercase px-3"
                        onClick={() => fetchStockReport("month")}
                      >
                        Month
                      </Button>
                      <Button
                        type="button"
                        variant={stockPeriod === "year" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs font-bold uppercase px-3"
                        onClick={() => fetchStockReport("year")}
                      >
                        Year
                      </Button>
                    </div>

                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-xs font-bold px-3 py-1">
                        <Calendar className="h-3 w-3 mr-1.5 text-primary" />
                        {stockDate}
                      </Badge>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 text-xs font-bold"
                        onClick={() => {
                          const today = new Date();
                          setCalDate(today);
                          fetchStockReport(stockPeriod);
                        }}
                      >
                        Current
                      </Button>
                    </div>
                  </div>

                  {/* 3 Main Stat Cards */}
                  {stockLoading ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="p-4 border-2 rounded-xl"><Skeleton className="h-4 w-20 mb-2" /><Skeleton className="h-8 w-32 mb-1" /><Skeleton className="h-4 w-24" /></div>
                      <div className="p-4 border-2 rounded-xl"><Skeleton className="h-4 w-20 mb-2" /><Skeleton className="h-8 w-32 mb-1" /><Skeleton className="h-4 w-24" /></div>
                      <div className="p-4 border-2 rounded-xl"><Skeleton className="h-4 w-20 mb-2" /><Skeleton className="h-8 w-32 mb-1" /><Skeleton className="h-4 w-24" /></div>
                    </div>
                  ) : stockReport ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* IN STOCK */}
                        <div className="p-4 border-2 rounded-xl bg-card relative overflow-hidden">
                          <div className="flex justify-between items-start mb-2">
                            <p className="text-[10px] font-black uppercase text-muted-foreground flex items-center gap-1.5">
                              <Boxes className="h-3.5 w-3.5 text-primary" /> Current Stock
                            </p>
                            <Badge variant={stockReport.is_current ? "default" : stockReport.is_cached ? "secondary" : "outline"} className="text-[9px] uppercase font-bold">
                              {stockReport.is_current ? "Live" : stockReport.is_cached ? "Cached" : "Past"}
                            </Badge>
                          </div>
                          <p className="text-2xl font-black font-mono tracking-tight text-foreground">
                            {stockReport.current_stock_value !== null ? fmt(stockReport.current_stock_value) : "—"}
                          </p>
                          <p className="text-xs font-bold text-muted-foreground mt-1">
                            {stockReport.current_stock_units !== null ? `${stockReport.current_stock_units.toLocaleString()} units in stock` : "Snapshot unavailable"}
                          </p>
                        </div>

                        {/* STOCK SOLD */}
                        <div className="p-4 border-2 rounded-xl bg-card border-success/30">
                          <div className="flex justify-between items-start mb-2">
                            <p className="text-[10px] font-black uppercase text-success flex items-center gap-1.5">
                              <TrendingUp className="h-3.5 w-3.5 text-success" /> Stock Sold
                            </p>
                            <Badge variant="outline" className="text-[9px] font-bold text-success border-success/40">
                              Revenue
                            </Badge>
                          </div>
                          <p className="text-2xl font-black font-mono tracking-tight text-success">
                            {fmt(stockReport.stock_sold_value)}
                          </p>
                          <p className="text-xs font-bold text-muted-foreground mt-1">
                            {stockReport.units_sold.toLocaleString()} units sold
                          </p>
                        </div>

                        {/* STOCK BOUGHT */}
                        <div className="p-4 border-2 rounded-xl bg-card border-blue-500/30">
                          <div className="flex justify-between items-start mb-2">
                            <p className="text-[10px] font-black uppercase text-blue-500 flex items-center gap-1.5">
                              <Package className="h-3.5 w-3.5 text-blue-500" /> Stock Bought
                            </p>
                            <Badge variant="outline" className="text-[9px] font-bold text-blue-500 border-blue-500/40">
                              Purchased
                            </Badge>
                          </div>
                          <p className="text-2xl font-black font-mono tracking-tight text-blue-500">
                            {fmt(stockReport.stock_bought_value)}
                          </p>
                          <p className="text-xs font-bold text-muted-foreground mt-1">
                            {stockReport.units_bought.toLocaleString()} units bought
                          </p>
                        </div>
                      </div>

                      {stockReport.stock_valuation_warning && (
                        <div className="p-3 bg-amber-500/10 rounded-xl border border-amber-500/30 flex items-center gap-2.5 text-xs text-muted-foreground">
                          <Info className="h-4 w-4 shrink-0 text-amber-600" />
                          {stockReport.stock_valuation_warning}
                        </div>
                      )}

                      {!stockReport.historical_stock_available && !stockReport.is_current && (
                        <div className="p-3 bg-muted/40 rounded-xl border flex items-center gap-2.5 text-xs text-muted-foreground">
                          <Info className="h-4 w-4 shrink-0 text-primary" />
                          <span>Stock valuation snapshot is not available for this past date. Sold and bought movement are accurately calculated from transaction history.</span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Calendar / Date Selector Picker */}
                  <div className="p-4 border-2 rounded-xl bg-card space-y-3">
                    <div className="flex items-center justify-between border-b pb-3">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="h-4 w-4 text-primary" />
                        <span className="text-xs font-black uppercase tracking-wider">
                          {stockPeriod === "day"
                            ? `${new Date(calDate.getFullYear(), calDate.getMonth(), 1).toLocaleString("default", { month: "long" })} ${calDate.getFullYear()}`
                            : stockPeriod === "month"
                            ? `Year ${calDate.getFullYear()}`
                            : "Select Year"}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => {
                            if (stockPeriod === "day") {
                              setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1));
                            } else {
                              setCalDate(new Date(calDate.getFullYear() - 1, calDate.getMonth(), 1));
                            }
                          }}
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => {
                            if (stockPeriod === "day") {
                              setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1));
                            } else {
                              setCalDate(new Date(calDate.getFullYear() + 1, calDate.getMonth(), 1));
                            }
                          }}
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {/* DAY PICKER CALENDAR */}
                    {stockPeriod === "day" && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-7 gap-1 text-center">
                          {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
                            <div key={d} className="text-[10px] font-black uppercase text-muted-foreground py-1">
                              {d}
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {Array.from({ length: (new Date(calDate.getFullYear(), calDate.getMonth(), 1).getDay() + 6) % 7 }).map((_, i) => (
                            <div key={`empty-${i}`} className="h-9" />
                          ))}
                          {Array.from({ length: new Date(calDate.getFullYear(), calDate.getMonth() + 1, 0).getDate() }).map((_, i) => {
                            const dNum = i + 1;
                            const y = calDate.getFullYear();
                            const m = String(calDate.getMonth() + 1).padStart(2, "0");
                            const d = String(dNum).padStart(2, "0");
                            const key = `${y}-${m}-${d}`;
                            const isSelected = (key === stockDate);
                            const isToday = (key === new Date().toISOString().slice(0, 10));
                            const hasCache = calendarCache.day.includes(key);

                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => fetchStockReport("day", key)}
                                className={`h-9 relative rounded-lg text-xs font-bold transition-colors flex flex-col items-center justify-center ${
                                  isSelected
                                    ? "bg-primary text-primary-foreground font-black shadow-sm"
                                    : isToday
                                    ? "border border-primary text-primary hover:bg-muted"
                                    : "hover:bg-muted text-foreground"
                                }`}
                              >
                                <span>{dNum}</span>
                                {hasCache && (
                                  <span className={`h-1 w-1 rounded-full ${isSelected ? "bg-primary-foreground" : "bg-primary"}`} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-[10px] text-muted-foreground font-bold flex items-center gap-1.5 pt-1">
                          <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary" /> Dots indicate dates with cached snapshot records.
                        </p>
                      </div>
                    )}

                    {/* MONTH PICKER */}
                    {stockPeriod === "month" && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                          {["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((mName, mIdx) => {
                            const mStr = String(mIdx + 1).padStart(2, "0");
                            const key = `${calDate.getFullYear()}-${mStr}`;
                            const isSelected = (key === stockDate);
                            const hasCache = calendarCache.month.includes(key);

                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => fetchStockReport("month", key)}
                                className={`p-3 rounded-lg text-xs font-bold transition-colors flex items-center justify-between border ${
                                  isSelected
                                    ? "bg-primary text-primary-foreground font-black border-primary"
                                    : "hover:bg-muted border-border"
                                }`}
                              >
                                <span>{mName}</span>
                                {hasCache && (
                                  <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-primary-foreground" : "bg-primary"}`} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* YEAR PICKER */}
                    {stockPeriod === "year" && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {[calDate.getFullYear() - 2, calDate.getFullYear() - 1, calDate.getFullYear(), calDate.getFullYear() + 1].map((yr) => {
                            const key = String(yr);
                            const isSelected = (key === stockDate);
                            const hasCache = calendarCache.year.includes(key);

                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => fetchStockReport("year", key)}
                                className={`p-4 rounded-lg text-sm font-black transition-colors flex items-center justify-between border ${
                                  isSelected
                                    ? "bg-primary text-primary-foreground font-black border-primary"
                                    : "hover:bg-muted border-border"
                                }`}
                              >
                                <span>{yr}</span>
                                {hasCache && (
                                  <span className={`h-2 w-2 rounded-full ${isSelected ? "bg-primary-foreground" : "bg-primary"}`} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="ledger" className="space-y-4">
                  <div className="rounded-xl border overflow-hidden max-h-[300px] overflow-y-auto">
                    <Table>
                      <TableHeader className="bg-muted/50 sticky top-0">
                        <TableRow>
                          <TableHead className="text-[10px] font-black uppercase">Date</TableHead>
                          <TableHead className="text-[10px] font-black uppercase">Type</TableHead>
                          <TableHead className="text-[10px] font-black uppercase">Description</TableHead>
                          <TableHead className="text-[10px] font-black uppercase">Mode</TableHead>
                          <TableHead className="text-right text-[10px] font-black uppercase">Amount</TableHead>
                          <TableHead className="w-10"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ledger.map(entry => (
                          <TableRow
                            key={entry.id}
                            className="cursor-pointer hover:bg-muted/20"
                            onClick={() => openLedgerOverlay(entry)}
                          >
                            <TableCell className="text-xs font-mono">{new Date(entry.date).toLocaleDateString()}</TableCell>
                            <TableCell>
                              <Badge variant={entry.type === "SALE" ? "default" : entry.type === "PURCHASE" ? "secondary" : "destructive"} className="text-[9px]">
                                {entry.type}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs">{entry.description}</TableCell>
                            <TableCell className="text-xs font-bold">{entry.mode}</TableCell>
                            <TableCell className="text-right font-mono font-bold">
                              {entry.type === "EXPENSE" || entry.type === "PURCHASE" ? <span className="text-danger">-{fmt(entry.amount)}</span> : <span className="text-success">+{fmt(entry.amount)}</span>}
                            </TableCell>
                            <TableCell onClick={(event) => event.stopPropagation()}>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title="Delete ledger entry"
                                aria-label={`Delete ${entry.type} ledger entry`}
                                disabled={deletingLedgerId === entry.id}
                                onClick={() => handleDeleteLedgerEntry(entry)}
                                className="h-8 w-8 text-destructive hover:bg-destructive/10"
                              >
                                {deletingLedgerId === entry.id
                                  ? <Loader2 className="h-4 w-4 animate-spin" />
                                  : <Trash2 className="h-4 w-4" />}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                        {ledger.length === 0 && (
                          <TableRow><TableCell colSpan={6} className="text-center text-xs p-4 text-muted-foreground">No recent transactions.</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>

      <Separator />

      {/* Add Expense Form */}
      <Card className="border-2 max-w-3xl">
        <CardHeader>
          <CardTitle className="text-lg font-black uppercase flex items-center gap-2">
            <PlusCircle className="h-5 w-5" /> Record Operation Expense
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAddExpense} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase">Item Name</Label>
              <Input value={expItem} onChange={(e) => setExpItem(e.target.value)} placeholder="e.g. Electricity Bill" />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase">Amount (₹)</Label>
              <Input type="number" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase">Payment Mode</Label>
              <div className="flex gap-2">
                <Button type="button" variant={expMode === "CASH" ? "default" : "outline"} size="sm" className="flex-1 font-bold" onClick={() => setExpMode("CASH")}>CASH</Button>
                <Button type="button" variant={expMode === "ONLINE" ? "default" : "outline"} size="sm" className="flex-1 font-bold" onClick={() => setExpMode("ONLINE")}>ONLINE</Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase">Description (Optional)</Label>
              <Input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="Notes..." />
            </div>
            <Button type="submit" disabled={submitting || !expItem || !expAmount} className="font-bold h-10">
              {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving...</> : "Add Expense"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <BillOverlay
        transactionId={selectedTransactionId}
        onDeleted={fetchSummary}
        onClose={() => {
          setSelectedTransactionId(null);
          setSelectedBillData(null);
        }}
        initialData={selectedBillData}
      />
    </div>
  );
}
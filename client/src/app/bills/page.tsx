"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Calendar,
  Receipt,
  Search,
  ShoppingCart,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronLeft,
  ChevronRight,
  Filter,
  Eye,
  FileText,
  Loader2,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { Input } from "../../components/ui/input";
import BillOverlay from "../../components/BillOverlay";
import api from "../../lib/api";
import type { BillOverlayData } from "../../lib/types";
import type { ExchangeBillDetails } from "../../lib/types";

interface FilteredLedgerRecord {
  id: number;
  purchase_bill_id?: number | null;
  stakeholder_id: number | null;
  stakeholder_name?: string | null;
  user_id: number;
  type: "SALE" | "PURCHASE" | "RETURN" | "EXCHANGE";
  total_amount: number;
  paid_amount: number;
  cash_paid?: number;
  online_paid?: number;
  payment_mode: string;
  created_at: string;
  bill_no?: string;
  items: Array<{
    id?: number;
    product_id: number;
    product_name?: string;
    model_no?: string | null;
    quantity: number;
    unit_price: number;
    total_price?: number;
    exchange_side?: "RETURNED" | "GIVEN";
    batch_label?: string | null;
  }>;
  exchange_details?: ExchangeBillDetails;
}

interface FilteredLedgerResponse {
  period_type: "day" | "month" | "year";
  date_val: string;
  total_records: number;
  total_inflow: number;
  total_outflow: number;
  records: FilteredLedgerRecord[];
}

export default function BillsLedgerPage() {
  const [periodType, setPeriodType] = useState<"day" | "month" | "year">("day");
  
  // Date values
  const todayStr = new Date().toISOString().split("T")[0]; // YYYY-MM-DD
  const currentMonthStr = todayStr.substring(0, 7); // YYYY-MM
  const currentYearStr = todayStr.substring(0, 4); // YYYY

  const [selectedDay, setSelectedDay] = useState<string>(todayStr);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [selectedYear, setSelectedYear] = useState<string>(currentYearStr);

  const [typeFilter, setTypeFilter] = useState<"ALL" | "SALE" | "PURCHASE" | "EXCHANGE">("ALL");

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<FilteredLedgerResponse | null>(null);

  // Overlay state
  const [selectedTransactionId, setSelectedTransactionId] = useState<number | null>(null);
  const [selectedBillData, setSelectedBillData] = useState<BillOverlayData | null>(null);

  const fetchBills = async () => {
    try {
      setLoading(true);
      let dateVal = selectedDay;
      if (periodType === "month") dateVal = selectedMonth;
      if (periodType === "year") dateVal = selectedYear;

      const params: Record<string, string> = {
        period_type: periodType,
        date_val: dateVal,
      };
      if (typeFilter !== "ALL") {
        params.type_filter = typeFilter;
      }

      const res = await api.get<FilteredLedgerResponse>("/transactions/filtered", { params });
      setData(res.data);
    } catch (err) {
      console.error("Failed to load bills:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBills();
  }, [periodType, selectedDay, selectedMonth, selectedYear, typeFilter]);

  // Quick Day Stepper (-1 day, +1 day)
  const shiftDay = (days: number) => {
    const d = new Date(selectedDay);
    d.setDate(d.getDate() + days);
    setSelectedDay(d.toISOString().split("T")[0]);
  };

  const openBillModal = (txn: FilteredLedgerRecord) => {
    setSelectedTransactionId(txn.id);
    setSelectedBillData({
      id: txn.id,
      purchase_bill_id: txn.purchase_bill_id,
      type: txn.type,
      date: txn.created_at,
      stakeholder_name: txn.stakeholder_name || (txn.type === "SALE" ? "Walk-in Customer" : "Vendor"),
      total_amount: txn.total_amount,
      paid_amount: txn.paid_amount,
      cash_paid: txn.cash_paid,
      online_paid: txn.online_paid,
      payment_mode: txn.payment_mode,
      description: `${txn.type} Bill ${txn.bill_no || "#" + txn.id}`,
      exchange_details: txn.exchange_details,
      items: txn.items.map((i) => ({
        id: i.id,
        product_id: i.product_id,
        product_name: i.product_name || `Product ${i.product_id}`,
        model_no: i.model_no,
        quantity: i.quantity,
        unit_price: i.unit_price,
        total_price: i.total_price ?? i.quantity * i.unit_price,
        exchange_side: i.exchange_side,
        batch_label: i.batch_label,
      })),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 p-4 text-left">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-4xl font-black tracking-tight uppercase italic flex items-center gap-3">
            <Receipt className="h-8 w-8 text-primary" /> Bills & Invoice Ledger
          </h1>
          <p className="text-muted-foreground text-sm font-bold uppercase opacity-50">
            Fast Day-Wise, Monthly, and Yearly Bill Records
          </p>
        </div>

        {/* Quick Action Navigation Buttons */}
        <div className="flex items-center gap-2">
          <Link href="/sales">
            <Button variant="outline" size="sm" className="font-bold text-xs uppercase gap-1.5 border-zinc-700">
              <ShoppingCart className="h-3.5 w-3.5 text-primary" /> POS Quick Sale
            </Button>
          </Link>
          <Link href="/purchases">
            <Button variant="outline" size="sm" className="font-bold text-xs uppercase gap-1.5 border-zinc-700">
              <Receipt className="h-3.5 w-3.5 text-emerald-400" /> New Purchase Bill
            </Button>
          </Link>
        </div>
      </div>

      {/* FILTER & PERIOD SELECTION CARD */}
      <Card className="border-2 bg-zinc-950/40 p-4">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
          {/* Period Mode Selector (Day / Month / Year) */}
          <div className="flex items-center gap-2 bg-zinc-900/80 p-1 rounded-xl border border-zinc-800">
            <Button
              variant={periodType === "day" ? "default" : "ghost"}
              size="sm"
              onClick={() => setPeriodType("day")}
              className="text-xs font-black uppercase tracking-wider"
            >
              Day Wise
            </Button>
            <Button
              variant={periodType === "month" ? "default" : "ghost"}
              size="sm"
              onClick={() => setPeriodType("month")}
              className="text-xs font-black uppercase tracking-wider"
            >
              Monthly
            </Button>
            <Button
              variant={periodType === "year" ? "default" : "ghost"}
              size="sm"
              onClick={() => setPeriodType("year")}
              className="text-xs font-black uppercase tracking-wider"
            >
              Yearly
            </Button>
          </div>

          {/* Date Picker Control */}
          <div className="flex items-center gap-2">
            {periodType === "day" && (
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="icon" onClick={() => shiftDay(-1)} className="h-9 w-9">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Input
                  type="date"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                  className="h-9 font-bold font-mono text-sm w-40"
                />
                <Button variant="outline" size="icon" onClick={() => shiftDay(1)} className="h-9 w-9">
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedDay(todayStr)}
                  className="text-xs font-bold uppercase text-primary ml-1"
                >
                  Today
                </Button>
              </div>
            )}

            {periodType === "month" && (
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <Input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-9 font-bold font-mono text-sm w-44"
                />
              </div>
            )}

            {periodType === "year" && (
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <Input
                  type="number"
                  min="2000"
                  max="2100"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                  className="h-9 font-bold font-mono text-sm w-28"
                  placeholder="YYYY"
                />
              </div>
            )}
          </div>

          {/* Sale vs Purchase Type Filter */}
          <div className="flex items-center gap-1.5 bg-zinc-900/80 p-1 rounded-xl border border-zinc-800">
            <Button
              variant={typeFilter === "ALL" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setTypeFilter("ALL")}
              className="text-xs font-bold uppercase"
            >
              All Bills
            </Button>
            <Button
              variant={typeFilter === "SALE" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setTypeFilter("SALE")}
              className="text-xs font-bold uppercase text-emerald-400"
            >
              Sales
            </Button>
            <Button
              variant={typeFilter === "PURCHASE" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setTypeFilter("PURCHASE")}
              className="text-xs font-bold uppercase text-rose-300"
            >
              Purchases
            </Button>
            <Button
              variant={typeFilter === "EXCHANGE" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setTypeFilter("EXCHANGE")}
              className="text-xs font-bold uppercase text-cyan-300"
            >
              Exchanges
            </Button>
          </div>
        </div>
      </Card>

      {/* SUMMARY BANNER */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-2 bg-zinc-950/60 p-4">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
            Total Bills Count
          </p>
          <p className="text-3xl font-black font-mono mt-1 text-white">
            {data?.total_records || 0}
          </p>
        </Card>

        <Card className="border-2 border-emerald-500/20 bg-emerald-950/20 p-4">
          <p className="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1">
            <ArrowUpRight className="h-3.5 w-3.5" /> Total Sales Inflow
          </p>
          <p className="text-3xl font-black font-mono mt-1 text-emerald-300">
            ₹{data?.total_inflow?.toLocaleString("en-IN") || 0}
          </p>
        </Card>

        <Card className="border-2 border-rose-500/20 bg-rose-950/20 p-4">
          <p className="text-[10px] font-black uppercase tracking-wider text-rose-400 flex items-center gap-1">
            <ArrowDownLeft className="h-3.5 w-3.5" /> Total Purchases Outflow
          </p>
          <p className="text-3xl font-black font-mono mt-1 text-rose-300">
            ₹{data?.total_outflow?.toLocaleString("en-IN") || 0}
          </p>
        </Card>
      </div>

      {/* BILLS TABLE */}
      <Card className="border-2 overflow-hidden shadow-sm">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              <TableHead className="font-black uppercase text-[10px]">Date & Time</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Bill / Inv No</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Type</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Party / Customer / Vendor</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Mode</TableHead>
              <TableHead className="font-black uppercase text-[10px] text-right">Total / Shop Side</TableHead>
              <TableHead className="font-black uppercase text-[10px] text-right">Paid / Net Cash</TableHead>
              <TableHead className="font-black uppercase text-[10px] text-center w-[90px]">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="h-36 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
                  <p className="text-xs font-bold text-muted-foreground uppercase mt-2">
                    Loading Bills for this period...
                  </p>
                </TableCell>
              </TableRow>
            ) : !data || data.records.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-36 text-center text-muted-foreground font-bold italic">
                  No bills or transactions recorded for this {periodType}.
                </TableCell>
              </TableRow>
            ) : (
              data.records.map((bill) => {
                const balanceDue = bill.exchange_details ? 0 : bill.total_amount - bill.paid_amount;
                const displayTotal = bill.exchange_details?.shop_side_total ?? bill.total_amount;
                const displayPaid = bill.exchange_details?.cash_net ?? bill.paid_amount;
                return (
                  <TableRow
                    key={bill.id}
                    className="cursor-pointer hover:bg-muted/20"
                    onClick={() => openBillModal(bill)}
                  >
                    <TableCell className="text-xs font-mono">
                      {new Date(bill.created_at).toLocaleDateString()}{" "}
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(bill.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs font-mono font-bold text-white">
                      {bill.bill_no || `TXN-#${bill.id}`}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={bill.type === "SALE" ? "default" : "secondary"}
                        className="text-[10px] font-bold"
                      >
                        {bill.type}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs font-bold">
                      {bill.stakeholder_name || "Walk-in"}
                    </TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">
                      {bill.payment_mode}
                    </TableCell>
                    <TableCell className="text-right font-mono font-black text-xs text-white">
                      ₹{displayTotal.toLocaleString("en-IN")}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      <span className={bill.exchange_details ? "text-cyan-300 font-bold" : balanceDue > 0 ? "text-rose-400 font-bold" : "text-emerald-400 font-bold"}>
                        ₹{displayPaid.toLocaleString("en-IN")}
                      </span>
                      {balanceDue > 0 && (
                        <span className="block text-[9px] text-rose-500 font-mono">
                          Due: ₹{balanceDue.toLocaleString("en-IN")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[10px] font-bold uppercase gap-1"
                        onClick={() => openBillModal(bill)}
                      >
                        <Eye className="h-3 w-3" /> {bill.type === "EXCHANGE" ? "View" : "View / Edit"}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Universal Bill & Edit Overlay */}
      <BillOverlay
        transactionId={selectedTransactionId}
        onClose={() => {
          setSelectedTransactionId(null);
          setSelectedBillData(null);
          fetchBills(); // Refresh ledger after potential edit
        }}
        initialData={selectedBillData}
      />
    </div>
  );
}

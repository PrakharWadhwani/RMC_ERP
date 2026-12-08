"use client";

import { useEffect, useState } from "react";
import { Loader2, IndianRupee, Calendar } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Badge } from "./ui/badge";
import api from "../lib/api";
import type { DebtRepayment } from "../lib/types";

interface RepayDebtDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stakeholder: {
    id: number;
    name: string;
    type: "CUSTOMER" | "VENDOR" | string;
    balance: number;
  } | null;
  editingRepayment?: DebtRepayment | null;
  onSuccess: () => void;
}

export default function RepayDebtDialog({
  open,
  onOpenChange,
  stakeholder,
  editingRepayment,
  onSuccess,
}: RepayDebtDialogProps) {
  const todayStr = new Date().toISOString().split("T")[0];

  const [cashAmount, setCashAmount] = useState("");
  const [onlineAmount, setOnlineAmount] = useState("");
  const [repaymentDate, setRepaymentDate] = useState(todayStr);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const rawDebt = stakeholder ? Math.abs(stakeholder.balance) : 0;
  // When editing, max allowable debt includes the amount already occupied by this repayment
  const maxAllowedDebt = editingRepayment ? rawDebt + editingRepayment.amount : rawDebt;

  useEffect(() => {
    if (!open) return;
    if (editingRepayment) {
      const cash = editingRepayment.cash_amount || 0;
      const online = editingRepayment.online_amount || 0;
      if (cash + online === 0 && editingRepayment.amount > 0) {
        if (editingRepayment.payment_mode === "ONLINE") {
          setCashAmount("0");
          setOnlineAmount(editingRepayment.amount.toString());
        } else {
          setCashAmount(editingRepayment.amount.toString());
          setOnlineAmount("0");
        }
      } else {
        setCashAmount(cash.toString());
        setOnlineAmount(online.toString());
      }
      setRepaymentDate(
        editingRepayment.created_at
          ? new Date(editingRepayment.created_at).toISOString().split("T")[0]
          : todayStr
      );
      setNote(editingRepayment.note || "");
    } else {
      setCashAmount("0");
      setOnlineAmount("0");
      setRepaymentDate(todayStr);
      setNote("");
    }
  }, [open, editingRepayment, todayStr]);

  if (!stakeholder) return null;

  const isCustomer = stakeholder.type === "CUSTOMER";
  const enteredCash = parseFloat(cashAmount) || 0;
  const enteredOnline = parseFloat(onlineAmount) || 0;
  const cashValue = enteredCash;
  const onlineValue = enteredOnline;
  const computedTotal = cashValue + onlineValue;
  const paymentMode = cashValue > 0 && onlineValue > 0
    ? "MIXED"
    : onlineValue > 0
    ? "ONLINE"
    : "CASH";

  const updatePaymentAmount = (field: "CASH" | "ONLINE", value: string) => {
    const enteredAmount = parseFloat(value) || 0;
    if (field === "CASH") {
      const otherAmount = parseFloat(onlineAmount) || 0;
      if (enteredAmount + otherAmount > maxAllowedDebt) {
        setOnlineAmount(Math.max(0, maxAllowedDebt - enteredAmount).toString());
      }
      setCashAmount(value);
    } else {
      const otherAmount = parseFloat(cashAmount) || 0;
      if (enteredAmount + otherAmount > maxAllowedDebt) {
        setCashAmount(Math.max(0, maxAllowedDebt - enteredAmount).toString());
      }
      setOnlineAmount(value);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedTotal <= 0) {
      return alert("Enter a repayment amount greater than 0.");
    }
    if (computedTotal > maxAllowedDebt + 0.01) {
      return alert(`Amount exceeds remaining debt (₹${maxAllowedDebt.toLocaleString("en-IN")}).`);
    }
    if (cashValue < 0 || onlineValue < 0) {
      return alert("Cash and Online amounts cannot be negative.");
    }

    try {
      setSubmitting(true);
      if (editingRepayment) {
        await api.put(`/repayments/${editingRepayment.id}`, {
          amount: computedTotal,
          cash_amount: cashValue,
          online_amount: onlineValue,
          payment_mode: paymentMode,
          note: note.trim() || null,
          repayment_date: repaymentDate,
        });
      } else {
        await api.post("/repayments/", {
          stakeholder_id: stakeholder.id,
          amount: computedTotal,
          cash_amount: cashValue,
          online_amount: onlineValue,
          payment_mode: paymentMode,
          note: note.trim() || null,
          repayment_date: repaymentDate,
        });
      }
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to record repayment.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-black uppercase flex items-center gap-2">
            <IndianRupee className="h-5 w-5 text-emerald-500" />
            {editingRepayment
              ? `Edit Repayment #${editingRepayment.id}`
              : isCustomer
              ? "Record Customer Repayment"
              : "Pay Vendor Debt"}
          </DialogTitle>
          <DialogDescription>
            {isCustomer
              ? `${stakeholder.name} is paying back pending udhaar/debt.`
              : `Recording payment to clear pending debt owed to ${stakeholder.name}.`}
          </DialogDescription>
        </DialogHeader>

        <div className="p-3 rounded-xl border bg-muted/40 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-black uppercase text-muted-foreground">
              {isCustomer ? "Customer Owes You" : "You Owe Vendor"}
            </p>
            <p className="text-xl font-black font-mono text-amber-500">
              ₹{maxAllowedDebt.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </p>
          </div>
          {maxAllowedDebt > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs font-bold"
              onClick={() => {
                setCashAmount("0");
                setOnlineAmount(maxAllowedDebt.toString());
              }}
            >
              Fill Full
            </Button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <Label htmlFor="repayment-cash" className="w-16 text-[10px] font-bold uppercase text-muted-foreground">
                Cash (₹)
              </Label>
              <Input
                id="repayment-cash"
                type="number"
                step="any"
                min="0"
                value={cashAmount}
                onChange={(event) => updatePaymentAmount("CASH", event.target.value)}
                placeholder="0"
                className="font-mono font-bold"
              />
            </div>
            <div className="flex items-center gap-3">
              <Label htmlFor="repayment-online" className="w-16 text-[10px] font-bold uppercase text-muted-foreground">
                Online (₹)
              </Label>
              <Input
                id="repayment-online"
                type="number"
                step="any"
                min="0"
                value={onlineAmount}
                onChange={(event) => updatePaymentAmount("ONLINE", event.target.value)}
                placeholder="0"
                className="font-mono font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1">
                <Calendar className="h-3 w-3 text-primary" /> Date
              </Label>
              <Input
                type="date"
                value={repaymentDate}
                onChange={(e) => setRepaymentDate(e.target.value)}
                className="font-mono font-bold text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                Note (Optional)
              </Label>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. GPay / part payment"
                className="text-sm font-bold"
              />
            </div>
          </div>

          {computedTotal > 0 && (
            <div className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
              <span className="font-bold text-emerald-400">
                Repaying: ₹{computedTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </span>
              <Badge variant="outline" className="font-mono text-[10px]">
                Remaining: ₹{Math.max(0, maxAllowedDebt - computedTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </Badge>
            </div>
          )}

          <Button
            type="submit"
            disabled={submitting || computedTotal <= 0}
            className="w-full h-11 font-black uppercase bg-emerald-600 hover:bg-emerald-500 text-white"
          >
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
              </>
            ) : editingRepayment ? (
              "Update Repayment"
            ) : (
              "Confirm Repayment"
            )}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import axios from "axios";
import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadCloud, X, ImageIcon, Loader2, Edit3, Check, Calendar, Trash2 } from "lucide-react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Separator } from "./ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import api, { resolveAssetUrl } from "../lib/api";
import type { BillOverlayData, BillOverlayItem } from "../lib/types";
import ProductCatalogueOverlay from "./ProductCatalogueOverlay";
import ConfirmDeleteDialog from "./ConfirmDeleteDialog";

interface BillOverlayProps {
  transactionId: number | null;
  onClose: () => void;
  onDeleted?: () => void;
  initialData?: BillOverlayData | null;
}

interface PurchaseBillDetails {
  id: number;
  transaction_id: number | null;
  file_path: string | null;
  date: string | null;
  vendor_name: string | null;
  total_amount: number;
  items: Array<{
    product_id: number;
    model_name?: string | null;
    product_name?: string | null;
    model_no?: string | null;
    quantity: number;
    unit_price: number;
  }>;
}

const formatCurrency = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

const getDirectionLabel = (type: BillOverlayData["type"]) =>
  type === "SALE" ? "↑ INFLOW" : type === "EXCHANGE" ? "↔ EXCHANGE" : "↓ OUTFLOW";

const getDirectionClassName = (type: BillOverlayData["type"]) =>
  type === "SALE" ? "text-emerald-400" : type === "EXCHANGE" ? "text-cyan-300" : "text-rose-300";

const normalizeStakeholderName = (input?: string | null) => {
  if (!input) {
    return "Unknown Stakeholder";
  }
  const cleaned = input.replace(/^(SALE|PURCHASE|EXPENSE)\s+(from|to)\s+/i, "").trim();
  return cleaned || "Unknown Stakeholder";
};

export default function BillOverlay({ transactionId, onClose, onDeleted, initialData }: BillOverlayProps) {
  const [data, setData] = useState<BillOverlayData | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [activeProductId, setActiveProductId] = useState<number | null>(null);
  const [productImages, setProductImages] = useState<Record<number, string | null>>({});
  const [downloadState, setDownloadState] = useState<"idle" | "downloading">("idle");
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);

  // Edit Bill / Transaction State
  const [isEditing, setIsEditing] = useState(false);
  const [editTotalAmount, setEditTotalAmount] = useState("");
  const [editPaidAmount, setEditPaidAmount] = useState("");
  const [editCashPaid, setEditCashPaid] = useState("");
  const [editOnlinePaid, setEditOnlinePaid] = useState("");
  const [editPaymentMode, setEditPaymentMode] = useState<"CASH" | "ONLINE" | "MIXED">("CASH");
  const [editDate, setEditDate] = useState("");
  const [editBillNo, setEditBillNo] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const openEditModal = () => {
    if (!data) return;
    setEditTotalAmount(data.total_amount.toString());
    setEditPaidAmount(data.paid_amount.toString());
    const cPaid = data.cash_paid ?? (data.payment_mode === "ONLINE" ? 0 : data.paid_amount);
    const oPaid = data.online_paid ?? (data.payment_mode === "ONLINE" ? data.paid_amount : 0);
    setEditCashPaid(cPaid.toString());
    setEditOnlinePaid(oPaid.toString());
    if (data.payment_mode === "MIXED" || (cPaid > 0 && oPaid > 0)) {
      setEditPaymentMode("MIXED");
    } else if (data.payment_mode === "ONLINE") {
      setEditPaymentMode("ONLINE");
    } else {
      setEditPaymentMode("CASH");
    }
    const dStr = data.date ? new Date(data.date).toISOString().split("T")[0] : new Date().toISOString().split("T")[0];
    setEditDate(dStr);
    const descMatch = (data.description || "").match(/(?:bill|inv(?:oice)?)\s*#?\s*([a-zA-Z0-9\-_]+)/i);
    setEditBillNo(descMatch ? descMatch[1] : "");
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !transactionId) return;

    try {
      setSavingEdit(true);
      const totalNum = parseFloat(editTotalAmount) || data.total_amount;
      let cashNum = 0;
      let onlineNum = 0;
      let paidNum = 0;

      if (editPaymentMode === "MIXED") {
        cashNum = parseFloat(editCashPaid) || 0;
        onlineNum = parseFloat(editOnlinePaid) || 0;
        paidNum = cashNum + onlineNum;
      } else {
        paidNum = parseFloat(editPaidAmount) || 0;
        if (editPaymentMode === "ONLINE") onlineNum = paidNum;
        else cashNum = paidNum;
      }

      if (data.type === "PURCHASE") {
        const formData = new FormData();
        formData.append("total_amount", totalNum.toString());
        formData.append("paid_amount", paidNum.toString());
        formData.append("payment_mode", editPaymentMode === "MIXED" ? "ONLINE" : editPaymentMode);
        formData.append("purchase_date", editDate);
        if (editBillNo.trim()) {
          formData.append("bill_no", editBillNo.trim());
        }

        await api.put(`/purchases/${data.purchase_bill_id ?? transactionId}`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
      } else {
        await api.put(`/transactions/${transactionId}`, {
          total_amount: totalNum,
          paid_amount: paidNum,
          cash_paid: cashNum,
          online_paid: onlineNum,
          payment_mode: editPaymentMode,
          created_at: editDate ? new Date(editDate).toISOString() : undefined,
          bill_no: editBillNo.trim() || undefined,
        });
      }

      // Update local state directly
      setData((prev) =>
        prev
          ? {
              ...prev,
              total_amount: totalNum,
              paid_amount: paidNum,
              cash_paid: cashNum,
              online_paid: onlineNum,
              payment_mode: editPaymentMode,
              date: editDate ? new Date(editDate).toISOString() : prev.date,
              description: editBillNo ? `Purchase bill ${editBillNo}` : prev.description,
            }
          : null
      );

      setIsEditing(false);
      alert("Record updated successfully!");
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to update record.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!transactionId || !data || !["SALE", "PURCHASE", "EXCHANGE"].includes(data.type)) return;
    try {
      setDeletingRecord(true);
      await api.delete(`/transactions/${transactionId}`);
      setConfirmDeleteOpen(false);
      onDeleted?.();
      onClose();
    } catch (error: unknown) {
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data?.detail
        : undefined;
      alert(detail || "Failed to delete record.");
    } finally {
      setDeletingRecord(false);
    }
  };

  // Track which product IDs we have already fetched images for,
  // so we never re-fetch and never trigger an infinite loop.
  const fetchedImageIds = useRef<Set<number>>(new Set());

  // ─── Load transaction data ───────────────────────────────────────────────
  useEffect(() => {
    if (!transactionId) {
      setData(null);
      setLoading(false);
      setError(null);
      setDownloadState("idle");
      setDownloadMessage(null);
      return;
    }

    let active = true;

    const loadData = async () => {
      try {
        setLoading(true);
        setError(null);
        setDownloadState("idle");
        setDownloadMessage(null);

        if (initialData) {
          if (initialData.type === "PURCHASE" && initialData.items.length === 0) {
            const purchaseResponse = await api.get<PurchaseBillDetails[]>("/purchases/");
            const matchingBill = purchaseResponse.data.find(
              (bill) => `${bill.transaction_id}` === `${transactionId}`
            );

            if (matchingBill && active) {
              setData({
                ...initialData,
                purchase_bill_id: matchingBill.id,
                file_path: matchingBill.file_path ?? initialData.file_path,
                items: matchingBill.items.map((item) => ({
                  product_id: item.product_id,
                  product_name: item.model_name || item.product_name || `Product ${item.product_id}`,
                  model_no: item.model_no || null,
                  quantity: item.quantity,
                  unit_price: Number(item.unit_price),
                  total_price: Number(item.quantity) * Number(item.unit_price),
                })),
              });
              setLoading(false);
              return;
            }
          }

          if (active) {
            setData(initialData);
            setLoading(false);
          }
          return;
        }

        const ledgerResponse = await api.get("/finances/ledger");
        const matchingLedgerEntry = ledgerResponse.data.find((entry: any) => {
          if (!entry) return false;
          const normalizedId = `${entry.id}`.replace(/\D/g, "");
          return normalizedId === `${transactionId}`;
        });

        if (matchingLedgerEntry && active) {
          setData({
            id: transactionId,
            type: matchingLedgerEntry.type,
            date: matchingLedgerEntry.date,
            stakeholder_name: normalizeStakeholderName(matchingLedgerEntry.description),
            total_amount: Number(matchingLedgerEntry.amount),
            paid_amount: Number(matchingLedgerEntry.paid ?? matchingLedgerEntry.amount),
            payment_mode: matchingLedgerEntry.mode || "N/A",
            description: matchingLedgerEntry.description,
            items: [],
          });
          setLoading(false);
          return;
        }

        const purchaseResponse = await api.get<PurchaseBillDetails[]>("/purchases/");
        const matchingBill = purchaseResponse.data.find(
          (bill) => `${bill.transaction_id}` === `${transactionId}`
        );

        if (!matchingBill) {
          if (active) {
            setError("Unable to load this bill or transaction.");
            setLoading(false);
          }
          return;
        }

        if (active) {
          setData({
            id: matchingBill.id,
            purchase_bill_id: matchingBill.id,
            type: "PURCHASE",
            date: matchingBill.date || new Date().toISOString(),
            stakeholder_name: matchingBill.vendor_name || "Unknown Vendor",
            total_amount: Number(matchingBill.total_amount),
            paid_amount: Number(matchingBill.total_amount),
            payment_mode: "N/A",
            file_path: matchingBill.file_path,
            items: matchingBill.items.map((item) => ({
              product_id: item.product_id,
              product_name: item.model_name || item.product_name || `Product ${item.product_id}`,
              model_no: item.model_no || null,
              quantity: item.quantity,
              unit_price: Number(item.unit_price),
              total_price: Number(item.quantity) * Number(item.unit_price),
            })),
          });
          setLoading(false);
        }
      } catch (err) {
        if (active) {
          setError("Unable to load this bill or transaction.");
          setLoading(false);
        }
      }
    };

    loadData();

    return () => {
      active = false;
    };
  }, [initialData, transactionId]);

  // ─── Keyboard close ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!transactionId) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, transactionId]);

  // ─── Load product images ─────────────────────────────────────────────────
  // FIX: productImages is intentionally NOT in the dependency array.
  // We use a ref (fetchedImageIds) to track what has already been fetched,
  // which prevents the infinite loop that was caused by putting productImages
  // in deps — every setProductImages call would re-trigger the effect forever.
  useEffect(() => {
    if (!data?.items?.length) return;

    const unloadedIds = [...new Set(data.items.map((item) => item.product_id))].filter(
      (id) => !fetchedImageIds.current.has(id)
    );

    if (unloadedIds.length === 0) return;

    // Mark all as fetched immediately so concurrent renders don't re-fetch
    unloadedIds.forEach((id) => fetchedImageIds.current.add(id));

    let active = true;

    const loadImages = async () => {
      const entries = await Promise.all(
        unloadedIds.map(async (productId) => {
          try {
            const response = await api.get(`/inventory/products/${productId}/details`);
            return [productId, response.data?.details?.image_url ?? null] as const;
          } catch {
            return [productId, null] as const;
          }
        })
      );

      if (active) {
        setProductImages((current) => ({ ...current, ...Object.fromEntries(entries) }));
      }
    };

    void loadImages();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.items]);

  // ─── Reset ref when overlay closes/reopens ───────────────────────────────
  useEffect(() => {
    if (!transactionId) {
      fetchedImageIds.current = new Set();
      setProductImages({});
    }
  }, [transactionId]);

  const balanceDue = useMemo(
    () => Number(data?.total_amount || 0) - Number(data?.paid_amount || 0),
    [data]
  );

  // ─── Download bill ───────────────────────────────────────────────────────
  // FIX: removed `new URL(sourceUrl, window.location.origin)` which was
  // corrupting the backend URL by replacing the host with localhost:3000.
  const downloadBillCopy = async () => {
    if (!data?.file_path) {
      setDownloadMessage("No downloadable bill copy is available.");
      return;
    }

    const sourceUrl = resolveAssetUrl(data.file_path);
    if (!sourceUrl) {
      setDownloadMessage("No downloadable bill copy is available.");
      return;
    }

    try {
      setDownloadState("downloading");
      setDownloadMessage(null);

      const fileName =
        data.file_path.split("/").filter(Boolean).pop() || `bill-${data.id}.bin`;

      const link = document.createElement("a");
      // Use sourceUrl directly — it is already an absolute URL pointing to
      // the FastAPI backend (e.g. http://localhost:8000/uploaded_bills/file.pdf).
      // Do NOT wrap in new URL(url, window.location.origin) as that replaces
      // the host with the Next.js origin (localhost:3000).
      link.href = sourceUrl;
      link.download = fileName;
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      document.body.appendChild(link);
      link.click();

      setTimeout(() => {
        link.remove();
        setDownloadState("idle");
      }, 300);
    } catch {
      setDownloadState("idle");
      setDownloadMessage("This bill copy is not available for download right now.");
    }
  };

  if (!transactionId) return null;

  const billImageUrl = data?.file_path ? resolveAssetUrl(data.file_path) : null;

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-black/80 px-4 py-6 sm:px-8">
        <div
          className="mx-auto flex h-full max-w-4xl items-center justify-center"
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
          role="presentation"
        >
          <Card
            className="w-full max-h-[92vh] border-2 border-white/10 bg-zinc-950 text-white shadow-2xl"
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
            role="dialog"
            aria-modal="true"
          >
            <CardContent
              className="p-0"
              style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", maxHeight: "92vh" }}
            >
              {/* Header */}
              <div
                className="flex items-start justify-between border-b border-white/10 px-5 py-4 sm:px-6"
                style={{ flexShrink: 0 }}
              >
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.35em] text-muted-foreground">
                    Ledger View
                  </p>
                  <h2 className="mt-2 text-2xl font-black uppercase tracking-tight sm:text-3xl">
                    {data?.exchange_details
                      ? `Exchange ${data.exchange_details.bill_no}`
                      : `Transaction #${transactionId}`}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {data?.date ? new Date(data.date).toLocaleString() : "Loading details..."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {data?.type === "SALE" || data?.type === "PURCHASE" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={openEditModal}
                      className="h-9 px-3 text-xs font-black uppercase tracking-wider border-amber-500/50 bg-amber-500/10 text-amber-300 hover:bg-amber-500 hover:text-black gap-1.5 transition-all shadow-sm"
                    >
                      <Edit3 className="h-3.5 w-3.5 stroke-[2.5]" /> Edit Record
                    </Button>
                  ) : null}
                  {data && ["SALE", "PURCHASE", "EXCHANGE"].includes(data.type) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmDeleteOpen(true)}
                      disabled={deletingRecord || savingEdit}
                      className="h-9 px-3 text-xs font-black uppercase tracking-wider border-rose-500/50 bg-rose-500/10 text-rose-300 hover:bg-rose-500 hover:text-black gap-1.5"
                    >
                      {deletingRecord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      Delete
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onClose}
                    aria-label="Close transaction overlay"
                    className="h-10 w-10 text-muted-foreground hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </Button>
                </div>
              </div>

              {/* Scrollable body */}
              <div
                className="p-5 sm:p-6"
                style={{ overflowY: "auto", flex: "1 1 auto", maxHeight: "calc(92vh - 90px)" }}
              >
                {loading ? (
                  <div className="flex h-64 items-center justify-center text-sm font-bold uppercase text-muted-foreground">
                    Loading transaction details...
                  </div>
                ) : error ? (
                  <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm font-bold text-rose-200">
                    {error}
                  </div>
                ) : data ? (
                  <div className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
                      {/* Left — stakeholder + money cards */}
                      <div className="space-y-4">
                        <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                          <div className="flex flex-wrap items-center gap-3">
                            <Badge
                              className={
                                data.type === "SALE"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : data.type === "PURCHASE"
                                  ? "bg-rose-500/15 text-rose-200"
                                  : data.type === "EXCHANGE"
                                  ? "bg-cyan-500/15 text-cyan-200"
                                  : "bg-amber-500/15 text-amber-200"
                              }
                            >
                              {data.type}
                            </Badge>
                            <Badge variant="outline" className="border-white/10 text-white">
                              {data.payment_mode || "N/A"}
                            </Badge>
                            <span className={`text-sm font-black ${getDirectionClassName(data.type)}`}>
                              {getDirectionLabel(data.type)}
                            </span>
                          </div>
                          <p className="mt-4 text-sm font-bold uppercase text-muted-foreground">
                            Stakeholder
                          </p>
                          <p className="mt-1 text-xl font-black">{data.stakeholder_name}</p>
                          <p className="mt-2 text-[11px] font-mono text-muted-foreground">
                            {data.date ? new Date(data.date).toLocaleString() : "—"}
                          </p>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-3">
                          <Card className="border-2 border-white/10 bg-zinc-900/70">
                            <CardContent className="p-4">
                              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">
                                {data.exchange_details ? "Shop Side Total" : "Total"}
                              </p>
                              <p className="mt-2 text-lg font-black font-mono">
                                {formatCurrency(Number(data.total_amount))}
                              </p>
                            </CardContent>
                          </Card>
                          <Card className="border-2 border-white/10 bg-zinc-900/70">
                            <CardContent className="p-4">
                              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">
                                {data.exchange_details ? "Net Cash Flow" : "Paid"}
                              </p>
                              <p className="mt-2 text-lg font-black font-mono">
                                {formatCurrency(
                                  data.exchange_details
                                    ? data.exchange_details.cash_net
                                    : Number(data.paid_amount)
                                )}
                              </p>
                              {(data.payment_mode === "MIXED" ||
                                ((data.cash_paid ?? 0) > 0 && (data.online_paid ?? 0) > 0)) && (
                                <p className="mt-1 text-[10px] font-mono text-zinc-400">
                                  Cash: ₹{Number(data.cash_paid ?? 0).toLocaleString("en-IN")} • Online: ₹{Number(data.online_paid ?? 0).toLocaleString("en-IN")}
                                </p>
                              )}
                            </CardContent>
                          </Card>
                          <Card className="border-2 border-white/10 bg-zinc-900/70">
                            <CardContent className="p-4">
                              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">
                                {data.exchange_details ? "Cash To Balance" : "Balance Due"}
                              </p>
                              <p
                                className={`mt-2 text-lg font-black font-mono ${
                                  data.exchange_details
                                    ? "text-cyan-200"
                                    : balanceDue > 0
                                    ? "text-rose-300"
                                    : "text-emerald-400"
                                }`}
                              >
                                {data.exchange_details
                                  ? formatCurrency(Math.abs(data.exchange_details.difference_to_balance))
                                  : formatCurrency(balanceDue)}
                              </p>
                              {data.exchange_details ? (
                                <p className="mt-1 text-[10px] font-bold uppercase text-zinc-400">
                                  {data.exchange_details.difference_to_balance > 0
                                    ? "Suggested cash taken"
                                    : data.exchange_details.difference_to_balance < 0
                                    ? "Suggested cash given"
                                    : "Already balanced"}
                                </p>
                              ) : null}
                            </CardContent>
                          </Card>
                        </div>
                      </div>

                      {/* Right — notes + bill attachment */}
                      <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4 flex flex-col justify-between">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground">
                            Quick Notes
                          </p>
                          <Separator className="my-3 bg-white/10" />
                          {data.description ? (
                            <p className="text-sm text-zinc-200 mb-4">{data.description}</p>
                          ) : (
                            <p className="text-sm text-muted-foreground mb-4">
                              No extra notes available for this record.
                            </p>
                          )}
                        </div>

                        {data.type === "PURCHASE" && billImageUrl ? (
                          <div className="mt-2 space-y-3">
                            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground">
                              Bill Copy Attachment
                            </p>
                            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-white/10 bg-zinc-950 flex items-center justify-center">
                              <img
                                src={billImageUrl}
                                alt="Bill Document Attachment"
                                className="h-full w-full object-contain"
                                onError={(e) => {
                                  e.currentTarget.style.display = "none";
                                  const parent = e.currentTarget.parentElement;
                                  if (parent) {
                                    const fallback = parent.querySelector(".image-fallback");
                                    if (fallback) fallback.classList.remove("hidden");
                                  }
                                }}
                              />
                              <div className="image-fallback hidden flex flex-col items-center justify-center text-muted-foreground">
                                <ImageIcon className="h-8 w-8 mb-1 opacity-40" />
                                <span className="text-[11px] font-bold uppercase">View Attachment</span>
                              </div>
                            </div>

                            <Button
                              type="button"
                              variant="outline"
                              className="w-full justify-center font-bold text-xs"
                              onClick={downloadBillCopy}
                              disabled={downloadState === "downloading"}
                            >
                              {downloadState === "downloading" ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  Triggering Download...
                                </>
                              ) : (
                                <>
                                  <DownloadCloud className="mr-2 h-4 w-4" />
                                  Download Bill File
                                </>
                              )}
                            </Button>
                            {downloadMessage ? (
                              <p className="text-xs text-center text-rose-300 font-medium">
                                {downloadMessage}
                              </p>
                            ) : null}
                          </div>
                        ) : data.type === "PURCHASE" ? (
                          <div className="mt-2 p-4 border border-dashed border-white/10 rounded-xl flex flex-col items-center justify-center text-muted-foreground bg-zinc-950/40">
                            <ImageIcon className="h-6 w-6 mb-1 opacity-30" />
                            <p className="text-xs font-bold uppercase tracking-wider text-[10px]">
                              No attachment detected
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {data.exchange_details ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Card className="border-2 border-emerald-500/20 bg-emerald-950/20">
                          <CardContent className="p-4">
                            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">
                              Customer Returns + Cash Taken
                            </p>
                            <p className="mt-2 text-xl font-black font-mono">
                              {formatCurrency(data.exchange_details.customer_side_total)}
                            </p>
                            <p className="mt-1 text-xs text-zinc-400">
                              Returned items {formatCurrency(data.exchange_details.returned_total)} · Cash taken {formatCurrency(data.exchange_details.cash_taken)}
                            </p>
                          </CardContent>
                        </Card>
                        <Card className="border-2 border-cyan-500/20 bg-cyan-950/20">
                          <CardContent className="p-4">
                            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-200">
                              Replacements + Cash Given
                            </p>
                            <p className="mt-2 text-xl font-black font-mono">
                              {formatCurrency(data.exchange_details.shop_side_total)}
                            </p>
                            <p className="mt-1 text-xs text-zinc-400">
                              Replacement items {formatCurrency(data.exchange_details.given_total)} · Cash given {formatCurrency(data.exchange_details.cash_given)}
                            </p>
                          </CardContent>
                        </Card>
                        <div className="sm:col-span-2 rounded-xl border border-white/10 bg-zinc-900/70 p-4">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">
                            Original Sale & Profit Adjustment
                          </p>
                          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                            <span>Original bill: <strong>{data.exchange_details.original_bill_no}</strong></span>
                            <span>Sale date: <strong>{data.exchange_details.original_sale_date ? new Date(data.exchange_details.original_sale_date).toLocaleDateString() : "—"}</strong></span>
                            <span>Exchange profit impact: <strong>{formatCurrency(data.exchange_details.profit_adjustment)}</strong></span>
                          </div>
                          {data.exchange_details.note ? (
                            <p className="mt-2 text-sm text-zinc-300">Note: {data.exchange_details.note}</p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* Products table */}
                    {data.type !== "EXPENSE" ? (
                      <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-4">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground">
                              Products
                            </p>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Tap any row to preview product catalogue details.
                            </p>
                          </div>
                        </div>
                        <Separator className="my-3 bg-white/10" />

                        {data.items && data.items.length > 0 ? (
                          <div className="rounded-xl border border-white/10" style={{ overflowX: "auto" }}>
                            <Table>
                              <TableHeader className="bg-zinc-950">
                                <TableRow>
                                  <TableHead className="text-[10px] font-black uppercase text-muted-foreground">
                                    Product
                                  </TableHead>
                                  <TableHead className="text-[10px] font-black uppercase text-muted-foreground">
                                    Model No
                                  </TableHead>
                                  <TableHead className="text-[10px] font-black uppercase text-muted-foreground">
                                    Qty
                                  </TableHead>
                                  <TableHead className="text-[10px] font-black uppercase text-muted-foreground">
                                    Unit Price
                                  </TableHead>
                                  <TableHead className="text-right text-[10px] font-black uppercase text-muted-foreground">
                                    Total
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {data.items.map((item, index) => {
                                  const thumbnail = resolveAssetUrl(
                                    productImages[item.product_id] ?? null
                                  );

                                  return (
                                    <TableRow
                                      key={item.id ?? `${data.id}-${item.exchange_side ?? "item"}-${item.product_id}-${index}`}
                                      className="cursor-pointer border-b border-white/10 hover:bg-white/5"
                                      onClick={() => setActiveProductId(item.product_id)}
                                    >
                                      <TableCell>
                                        <div className="flex items-center gap-3">
                                          {thumbnail ? (
                                            <img
                                              src={thumbnail}
                                              alt={item.product_name}
                                              className="h-10 w-10 rounded-lg object-cover"
                                            />
                                          ) : (
                                            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-dashed border-white/15 bg-zinc-950 text-muted-foreground">
                                              <span className="text-[10px] font-bold">IMG</span>
                                            </div>
                                          )}
                                          <div>
                                            <p className="font-bold">{item.product_name}</p>
                                            {item.batch_label ? (
                                              <p className="mt-1 text-[10px] text-muted-foreground">{item.batch_label}</p>
                                            ) : null}
                                            {item.exchange_side ? (
                                              <Badge
                                                variant="outline"
                                                className={`mt-1 text-[9px] ${
                                                  item.exchange_side === "RETURNED"
                                                    ? "border-amber-500/40 text-amber-200"
                                                    : "border-cyan-500/40 text-cyan-200"
                                                }`}
                                              >
                                                {item.exchange_side}
                                              </Badge>
                                            ) : null}
                                          </div>
                                        </div>
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">
                                        {item.model_no || "—"}
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">
                                        {item.quantity}
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">
                                        {formatCurrency(Number(item.unit_price))}
                                      </TableCell>
                                      <TableCell className="text-right font-mono font-bold">
                                        {formatCurrency(
                                          Number(item.total_price ?? item.quantity * item.unit_price)
                                        )}
                                      </TableCell>
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            No product-level details are available for this record.
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {activeProductId ? (
        <ProductCatalogueOverlay
          productId={activeProductId}
          onClose={() => setActiveProductId(null)}
        />
      ) : null}

      {/* Edit Record Modal Dialog */}
      <Dialog open={isEditing} onOpenChange={setIsEditing}>
        <DialogContent className="max-w-md bg-zinc-950 text-white border-2 border-white/10 z-[70]">
          <DialogHeader>
            <DialogTitle className="font-black uppercase flex items-center gap-2">
              <Edit3 className="h-5 w-5 text-amber-400" /> Edit Record #{transactionId}
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              Update amounts, paid status, bill reference number, or transaction date.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveEdit} className="space-y-4 pt-3">
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-zinc-400">
                Transaction / Bill Date
              </Label>
              <Input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
              />
            </div>

            {data?.type === "PURCHASE" && (
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-zinc-400">
                  Bill Reference Number
                </Label>
                <Input
                  value={editBillNo}
                  onChange={(e) => setEditBillNo(e.target.value)}
                  placeholder="e.g. INV-2024-001"
                  className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-zinc-400">
                  Total Amount (₹)
                </Label>
                <Input
                  type="number"
                  step="any"
                  value={editTotalAmount}
                  onChange={(e) => setEditTotalAmount(e.target.value)}
                  className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-zinc-400">
                  Paid Amount (₹)
                </Label>
                <Input
                  type="number"
                  step="any"
                  value={editPaidAmount}
                  onChange={(e) => setEditPaidAmount(e.target.value)}
                  className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-zinc-400">
                Payment Mode
              </Label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant={editPaymentMode === "CASH" ? "default" : "outline"}
                  onClick={() => setEditPaymentMode("CASH")}
                  className="flex-1 font-bold text-xs"
                >
                  CASH
                </Button>
                <Button
                  type="button"
                  variant={editPaymentMode === "ONLINE" ? "default" : "outline"}
                  onClick={() => setEditPaymentMode("ONLINE")}
                  className="flex-1 font-bold text-xs"
                >
                  ONLINE
                </Button>
                {data?.type !== "PURCHASE" && (
                  <Button
                    type="button"
                    variant={editPaymentMode === "MIXED" ? "default" : "outline"}
                    onClick={() => setEditPaymentMode("MIXED")}
                    className="flex-1 font-bold text-xs"
                  >
                    BOTH
                  </Button>
                )}
              </div>
            </div>

            {editPaymentMode === "MIXED" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-bold uppercase text-zinc-400">
                    Cash Paid (₹)
                  </Label>
                  <Input
                    type="number"
                    step="any"
                    value={editCashPaid}
                    onChange={(e) => {
                      setEditCashPaid(e.target.value);
                      const sum = (parseFloat(e.target.value) || 0) + (parseFloat(editOnlinePaid) || 0);
                      setEditPaidAmount(sum.toString());
                    }}
                    className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-bold uppercase text-zinc-400">
                    Online Paid (₹)
                  </Label>
                  <Input
                    type="number"
                    step="any"
                    value={editOnlinePaid}
                    onChange={(e) => {
                      setEditOnlinePaid(e.target.value);
                      const sum = (parseFloat(editCashPaid) || 0) + (parseFloat(e.target.value) || 0);
                      setEditPaidAmount(sum.toString());
                    }}
                    className="font-mono font-bold text-sm bg-zinc-900 border-zinc-700"
                  />
                </div>
              </div>
            )}

            <Button
              type="submit"
              disabled={savingEdit}
              className="w-full h-11 font-black uppercase text-sm bg-amber-500 hover:bg-amber-400 text-black shadow-lg mt-2"
            >
              {savingEdit ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving Changes...
                </>
              ) : (
                "Save & Recalculate Balances"
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDeleteDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={`Delete ${data?.type || "Record"} #${transactionId}`}
        itemName={`${data?.type || "Transaction"} #${transactionId} (${data?.stakeholder_name || "Stakeholder"} — ₹${Number(data?.total_amount || 0).toLocaleString("en-IN")})`}
        description="This will remove the record and automatically reverse stock quantities, customer/vendor balance, and cash/bank balances."
        loading={deletingRecord}
        onConfirm={handleDeleteRecord}
      />
    </>
  );
}
"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ChevronsUpDown,
  Plus,
  Trash2,
  Loader2,
  Search,
  UserPlus,
  Upload,
  Calendar,
  PackagePlus,
  X,
  FileSpreadsheet,
} from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "../../components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { Input } from "../../components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import { Badge } from "../../components/ui/badge";
import api from "../../lib/api";
import type { Product, Stakeholder, Category } from "../../lib/types";

// Local cart item type for Purchases (uses unit_cost instead of price)
interface PurchaseCartItem {
  id: number;
  name: string;
  unit_cost: number;
  qty: number;
}

export default function PurchasesPage() {
  const [open, setOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [inventory, setInventory] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  // Cart
  const [items, setItems] = useState<PurchaseCartItem[]>([]);

  // Vendor State
  const [vendorPhone, setVendorPhone] = useState("");
  const [vendor, setVendor] = useState<Stakeholder | null>(null);
  const [searchingVendor, setSearchingVendor] = useState(false);

  // Date State — default to today's date in YYYY-MM-DD
  const todayStr = new Date().toISOString().split("T")[0];
  const [purchaseDate, setPurchaseDate] = useState<string>(todayStr);

  // Payment State
  const [cashPaid, setCashPaid] = useState("0");
  const [onlinePaid, setOnlinePaid] = useState("");
  const [onlinePaidEdited, setOnlinePaidEdited] = useState(false);
  const [balanceDueMode, setBalanceDueMode] = useState(false);

  // Bill Details
  const [billNo, setBillNo] = useState("");
  const [billFile, setBillFile] = useState<File | null>(null);

  // New Vendor Dialog
  const [newVendorName, setNewVendorName] = useState("");
  const [newVendorPhone, setNewVendorPhone] = useState("");
  const [newVendorDialogOpen, setNewVendorDialogOpen] = useState(false);
  const [creatingVendor, setCreatingVendor] = useState(false);

  // Quick New Item Generator Dialog
  const [quickItemDialogOpen, setQuickItemDialogOpen] = useState(false);
  const [quickBrand, setQuickBrand] = useState("");
  const [quickModelName, setQuickModelName] = useState("");
  const [quickModelNo, setQuickModelNo] = useState("");
  const [quickCategoryId, setQuickCategoryId] = useState("");
  const [quickCostPrice, setQuickCostPrice] = useState("");
  const [quickQty, setQuickQty] = useState("1");
  const [quickDate, setQuickDate] = useState<string>(todayStr);
  const [creatingQuickItem, setCreatingQuickItem] = useState(false);

  // Submitting
  const [submitting, setSubmitting] = useState(false);

  const fetchInventory = async () => {
    try {
      setLoading(true);
      const [prodRes, catRes] = await Promise.all([
        api.get("/inventory/low-stock?threshold=100000"),
        api.get("/inventory/categories/tree"),
      ]);
      setInventory(prodRes.data);
      setCategories(catRes.data);
    } catch (error) {
      console.error("Backend Error:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInventory();
  }, []);

  const handleVendorSearch = async () => {
    if (!vendorPhone) return;
    try {
      setSearchingVendor(true);
      const res = await api.get(`/vendors/search?q=${encodeURIComponent(vendorPhone)}`);
      const found = res.data[0] as Stakeholder | undefined;
      if (found) {
        setVendor(found);
      } else {
        setVendor(null);
        alert("Vendor not found. Register them first.");
      }
    } catch {
      alert("Failed to search vendor.");
      setVendor(null);
    } finally {
      setSearchingVendor(false);
    }
  };

  const handleCreateVendor = async () => {
    if (!newVendorName.trim()) return;
    try {
      setCreatingVendor(true);
      const res = await api.post("/vendors/", {
        name: newVendorName.trim(),
        phone_no: newVendorPhone.trim() || null,
        type: "VENDOR",
        is_wholesale: false,
      });
      setVendor(res.data);
      setVendorPhone(newVendorPhone.trim());
      setNewVendorDialogOpen(false);
      setNewVendorName("");
      setNewVendorPhone("");
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to create vendor");
    } finally {
      setCreatingVendor(false);
    }
  };

  const handleClearVendor = () => {
    setVendor(null);
    setVendorPhone("");
  };

  const handleAdd = () => {
    if (!selectedProduct) return;
    const existing = items.find((i) => i.id === selectedProduct.id);
    if (!existing) {
      setItems([
        ...items,
        {
          id: selectedProduct.id,
          name: `${selectedProduct.brand ? selectedProduct.brand + " " : ""}${selectedProduct.model_name || ""}${selectedProduct.model_no ? " (" + selectedProduct.model_no + ")" : ""}`.trim() || "Item",
          unit_cost: selectedProduct.cost_price || 0,
          qty: 1,
        },
      ]);
    }
    setSelectedProduct(null);
    setOpen(false);
  };

  // Quick Create New Item and immediately put it in the Purchase Cart!
  const handleCreateQuickItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasIdentifier = quickBrand.trim() || quickModelName.trim() || quickModelNo.trim();
    if (!hasIdentifier) {
      return alert("Enter at least an Item Name, Model Number, or Brand!");
    }
    if (!quickCategoryId) {
      return alert("Please select a Category for the new item!");
    }

    try {
      setCreatingQuickItem(true);
      const costNum = parseFloat(quickCostPrice) || 0;
      const qtyNum = parseInt(quickQty) || 1;

      const formData = new FormData();
      formData.append("brand", quickBrand.trim());
      formData.append("model_name", quickModelName.trim());
      formData.append("model_no", quickModelNo.trim());
      formData.append("category_id", quickCategoryId);
      formData.append("cost_price", costNum.toString());
      formData.append("current_stock", "0"); // Purchase transaction will increment it properly
      formData.append("added_date", quickDate || purchaseDate || todayStr);

      const res = await api.post("/inventory/products/", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      const newProd: Product = res.data;

      // Add to local inventory list so popover sees it
      setInventory((prev) => [newProd, ...prev]);

      // Automatically add to purchase cart with the specified quantity and unit cost!
      const displayName =
        `${newProd.brand ? newProd.brand + " " : ""}${newProd.model_name || ""}${newProd.model_no ? " (" + newProd.model_no + ")" : ""}`.trim() || "Item";

      setItems((prev) => [
        ...prev,
        {
          id: newProd.id,
          name: displayName,
          unit_cost: costNum,
          qty: qtyNum,
        },
      ]);

      // Reset dialog
      setQuickBrand("");
      setQuickModelName("");
      setQuickModelNo("");
      setQuickCostPrice("");
      setQuickQty("1");
      setQuickDate(purchaseDate || todayStr);
      setQuickItemDialogOpen(false);
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to create quick item.");
    } finally {
      setCreatingQuickItem(false);
    }
  };

  const updateItem = (id: number, updates: Partial<PurchaseCartItem>) => {
    setItems(items.map((i) => (i.id === id ? { ...i, ...updates } : i)));
  };
  const removeItem = (id: number) => setItems(items.filter((i) => i.id !== id));
  const clearCart = () => setItems([]);

  const getPaymentValues = (totalAmount: number) => {
    const enteredCash = parseFloat(cashPaid) || 0;
    const enteredOnline = balanceDueMode
      ? 0
      : onlinePaid === "" && !onlinePaidEdited
      ? totalAmount
      : parseFloat(onlinePaid) || 0;
    const cashValue = balanceDueMode ? 0 : enteredCash;
    const onlineValue = balanceDueMode ? 0 : enteredOnline;
    const paid = cashValue + onlineValue;
    const paymentMode = cashValue > 0 && onlineValue > 0
      ? "MIXED"
      : onlineValue > 0
      ? "ONLINE"
      : "CASH";
    return { cashValue, onlineValue, paid, paymentMode };
  };

  const updatePaymentAmount = (field: "CASH" | "ONLINE", value: string) => {
    const totalAmount = items.reduce((sum, item) => sum + item.unit_cost * item.qty, 0);
    const enteredAmount = parseFloat(value) || 0;
    if (field === "CASH") {
      const onlineAmount = onlinePaid === "" && !onlinePaidEdited
        ? totalAmount
        : parseFloat(onlinePaid) || 0;
      if (enteredAmount + onlineAmount > totalAmount) {
        setOnlinePaid(Math.max(0, totalAmount - enteredAmount).toString());
      }
      setCashPaid(value);
    } else {
      const cashAmount = parseFloat(cashPaid) || 0;
      if (enteredAmount + cashAmount > totalAmount) {
        setCashPaid(Math.max(0, totalAmount - enteredAmount).toString());
      }
      setOnlinePaid(value);
      setOnlinePaidEdited(true);
    }
    setBalanceDueMode(false);
  };

  const handleGeneratePurchase = async () => {
    if (!vendor) return alert("Select a Vendor first!");
    if (items.length === 0) return alert("Cart is empty!");
    if (items.some((i) => i.unit_cost <= 0)) return alert("All items must have a cost price > 0!");

    const totalAmount = items.reduce((acc, i) => acc + i.unit_cost * i.qty, 0);
    const { cashValue, onlineValue, paid, paymentMode } = getPaymentValues(totalAmount);
    if (cashValue < 0 || onlineValue < 0 || paid > totalAmount + 0.01) {
      return alert("Cash and Online amounts cannot exceed the total bill amount.");
    }

    // Use FormData for Multipart Upload
    const formData = new FormData();
    formData.append("vendor_id", vendor.id.toString());
    if (billNo.trim()) formData.append("bill_no", billNo.trim());
    formData.append("total_amount", totalAmount.toString());
    formData.append("paid_amount", paid.toString());
    formData.append("payment_mode", paymentMode);
    formData.append("cash_paid", cashValue.toString());
    formData.append("online_paid", onlineValue.toString());
    formData.append("purchase_date", purchaseDate || todayStr);

    const itemsJson = JSON.stringify(
      items.map((item) => ({
        product_id: item.id,
        quantity: item.qty,
        unit_cost: item.unit_cost,
      }))
    );
    formData.append("items_json", itemsJson);

    if (billFile) {
      formData.append("file", billFile);
    }

    try {
      setSubmitting(true);
      await api.post("/purchases/", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      alert("Purchase Bill & Stock Recorded Successfully!");
      clearCart();
      setVendor(null);
      setVendorPhone("");
      setCashPaid("0");
      setOnlinePaid("");
      setOnlinePaidEdited(false);
      setBalanceDueMode(false);
      setBillNo("");
      setBillFile(null);
      setPurchaseDate(new Date().toISOString().split("T")[0]);
      fetchInventory();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Transaction Failed");
    } finally {
      setSubmitting(false);
    }
  };

  const flattenCategories = (cats: any[], depth = 0): Category[] =>
    cats.flatMap((c) => [
      { ...c, name: "—".repeat(depth) + (depth ? " " : "") + c.name },
      ...flattenCategories(c.subcategories || [], depth + 1),
    ]);

  const flatCats = flattenCategories(categories);
  const total = items.reduce((acc, item) => acc + item.unit_cost * item.qty, 0);
  const { paid } = getPaymentValues(total);

  return (
    <div className="max-w-6xl mx-auto space-y-6 p-4 text-left">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-4xl font-black tracking-tight uppercase italic">Purchases</h1>
          <p className="text-muted-foreground text-sm font-bold uppercase opacity-50">
            Add Stock, Buy New Items & Record Vendor Bills
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/bills">
            <Button variant="outline" size="sm" className="font-bold text-xs uppercase gap-1.5 border-zinc-700">
              <FileSpreadsheet className="h-3.5 w-3.5 text-primary" /> View All Bills
            </Button>
          </Link>
          <Button variant="ghost" size="sm" onClick={clearCart} className="text-destructive font-bold">
            RESET CART
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* VENDOR & DATE SECTION */}
        <div className="md:col-span-1 p-4 bg-card border-2 rounded-xl space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-black uppercase text-muted-foreground">Vendor</label>
              <Dialog open={newVendorDialogOpen} onOpenChange={setNewVendorDialogOpen}>
                <DialogTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-6 text-[10px] font-bold gap-1 text-primary">
                    <UserPlus className="h-3 w-3" /> NEW VENDOR
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle className="font-black">Register New Vendor</DialogTitle>
                    <DialogDescription>Add a new vendor or supplier to your records</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 pt-2">
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase">Vendor Name / Company</Label>
                      <Input
                        value={newVendorName}
                        onChange={(e) => setNewVendorName(e.target.value)}
                        placeholder="XYZ Distributors"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase">Phone Number</Label>
                      <Input
                        value={newVendorPhone}
                        onChange={(e) => setNewVendorPhone(e.target.value)}
                        placeholder="9876543210"
                      />
                    </div>
                    <Button
                      onClick={handleCreateVendor}
                      disabled={creatingVendor || !newVendorName.trim()}
                      className="w-full font-bold"
                    >
                      {creatingVendor ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Creating...
                        </>
                      ) : (
                        "Register Vendor"
                      )}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </div>

            {!vendor ? (
              <div className="flex gap-2">
                <Input
                  placeholder="Search vendor name or phone..."
                  value={vendorPhone}
                  onChange={(e) => setVendorPhone(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleVendorSearch()}
                />
                <Button size="icon" onClick={handleVendorSearch} disabled={searchingVendor}>
                  {searchingVendor ? <Loader2 className="animate-spin h-4 w-4" /> : <Search className="h-4 w-4" />}
                </Button>
              </div>
            ) : (
              <div className="p-3 bg-primary/5 rounded border border-primary/20 flex justify-between items-center">
                <div>
                  <p className="text-sm font-bold text-primary">{vendor.name}</p>
                  <p className="text-[10px] font-mono mt-0.5">Phone: {vendor.phone_no || "N/A"}</p>
                  <p className="text-[10px] font-mono font-bold mt-0.5">
                    Balance: ₹{vendor.balance?.toLocaleString("en-IN") || 0}
                  </p>
                </div>
                <Button variant="ghost" size="icon" onClick={handleClearVendor} className="h-6 w-6">
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            )}

            {/* Custom Purchase Date Picker */}
            <div className="pt-2 border-t border-border/50">
              <label className="text-[10px] font-black uppercase text-muted-foreground flex items-center gap-1.5 mb-1.5">
                <Calendar className="h-3 w-3 text-primary" /> Purchase Date (Defaults to Today)
              </label>
              <Input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="h-10 font-bold font-mono text-sm"
              />
            </div>
          </div>

          {!vendor && (
            <div className="mt-2 text-xs font-bold text-destructive bg-destructive/10 p-2 rounded text-center">
              VENDOR SELECTION REQUIRED
            </div>
          )}
        </div>

        {/* PRODUCT SEARCH & QUICK NEW ITEM GENERATOR */}
        <div className="md:col-span-2 flex flex-col justify-between p-4 bg-card border-2 rounded-xl gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase text-muted-foreground">Select Product or Create New</span>

            {/* QUICK ITEM GENERATOR BUTTON */}
            <Dialog
              open={quickItemDialogOpen}
              onOpenChange={(isOpen) => {
                setQuickItemDialogOpen(isOpen);
                if (isOpen) {
                  setQuickDate(purchaseDate || todayStr);
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  size="sm"
                  className="h-8 font-black uppercase tracking-wider text-xs bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5 shadow-md shadow-emerald-700/30"
                >
                  <PackagePlus className="h-4 w-4" /> Quick New Item
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader>
                  <DialogTitle className="font-black uppercase flex items-center gap-2">
                    <PackagePlus className="h-5 w-5 text-emerald-500" /> Quick Add New Product to Stocks
                  </DialogTitle>
                  <DialogDescription>
                    Bought a new item not yet in system? Create it now — it will be added to your purchase cart immediately!
                  </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleCreateQuickItem} className="space-y-4 pt-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Brand (Optional)</Label>
                      <Input
                        value={quickBrand}
                        onChange={(e) => setQuickBrand(e.target.value)}
                        placeholder="e.g. Havells"
                        className="font-bold text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Item / Model Name</Label>
                      <Input
                        value={quickModelName}
                        onChange={(e) => setQuickModelName(e.target.value)}
                        placeholder="e.g. 16A Socket"
                        className="font-bold text-sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Model Number / Code (Optional — auto-generated if blank)
                    </Label>
                    <Input
                      value={quickModelNo}
                      onChange={(e) => setQuickModelNo(e.target.value)}
                      placeholder="e.g. HAV-SK16 (Leave blank to auto-create)"
                      className="font-bold font-mono text-sm"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Category <span className="text-destructive">*</span>
                    </Label>
                    <select
                      className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm font-bold"
                      value={quickCategoryId}
                      onChange={(e) => setQuickCategoryId(e.target.value)}
                    >
                      <option value="">Select Category</option>
                      {flatCats.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Cost Price (₹)</Label>
                      <Input
                        type="number"
                        value={quickCostPrice}
                        onChange={(e) => setQuickCostPrice(e.target.value)}
                        placeholder="e.g. 150"
                        className="font-mono font-bold"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Qty Purchased</Label>
                      <Input
                        type="number"
                        min="1"
                        value={quickQty}
                        onChange={(e) => setQuickQty(e.target.value)}
                        placeholder="1"
                        className="font-mono font-bold"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1">
                        <Calendar className="h-3 w-3 text-primary" /> Date
                      </Label>
                      <Input
                        type="date"
                        value={quickDate}
                        onChange={(e) => setQuickDate(e.target.value)}
                        className="font-mono font-bold text-xs"
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={creatingQuickItem}
                    className="w-full h-12 font-black uppercase text-sm bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg"
                  >
                    {creatingQuickItem ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Adding to Stocks & Cart...
                      </>
                    ) : (
                      "Create & Add Directly to Purchase Cart"
                    )}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex-1">
              <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between h-12 text-base border-2 font-bold">
                    {loading
                      ? "Syncing stocks..."
                      : selectedProduct
                      ? `${selectedProduct.brand ? selectedProduct.brand + " " : ""}${selectedProduct.model_name || ""}${selectedProduct.model_no ? " (" + selectedProduct.model_no + ")" : ""}`
                      : "Search Existing Product to Add..."}
                    <ChevronsUpDown className="ml-2 h-5 w-5 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[450px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search Brand, Model Name, or Model No..." />
                    <CommandList>
                      <CommandEmpty>No product found.</CommandEmpty>
                      <CommandGroup>
                        {inventory.map((product) => (
                          <CommandItem
                            key={product.id}
                            value={`${product.brand} ${product.model_name} ${product.model_no}`}
                            onSelect={() => {
                              setSelectedProduct(product);
                              setOpen(false);
                            }}
                          >
                            <div className="flex justify-between w-full items-center">
                              <div>
                                <span className="font-bold text-primary">{product.brand}</span>
                                <span className="ml-2 text-foreground font-medium">{product.model_name}</span>
                                {product.model_no && (
                                  <span className="ml-2 text-muted-foreground font-mono text-xs">
                                    {product.model_no}
                                  </span>
                                )}
                              </div>
                              <span className="text-xs bg-secondary px-2 py-1 rounded font-mono">
                                Stock: {product.current_stock}
                              </span>
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <Button onClick={handleAdd} disabled={!selectedProduct} className="h-12 px-8 font-bold">
              <Plus className="mr-2 h-5 w-5" /> ADD
            </Button>
          </div>
        </div>
      </div>

      {/* BILLING TABLE */}
      <div className="rounded-xl border-2 bg-card overflow-hidden">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              <TableHead className="font-black uppercase text-xs">Product</TableHead>
              <TableHead className="font-black uppercase text-xs">Unit Cost (₹)</TableHead>
              <TableHead className="font-black uppercase text-xs text-center">Qty</TableHead>
              <TableHead className="text-right font-black uppercase text-xs">Subtotal</TableHead>
              <TableHead className="w-[50px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length > 0 ? (
              items.map((item) => (
                <TableRow key={item.id} className="hover:bg-muted/20">
                  <TableCell>
                    <div className="font-bold">{item.name}</div>
                    <div className="text-[10px] text-muted-foreground font-mono">Cost: ₹{item.unit_cost}</div>
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      className="w-28 h-8 font-bold font-mono"
                      value={item.unit_cost || ""}
                      min={0}
                      onChange={(e) => updateItem(item.id, { unit_cost: parseFloat(e.target.value) || 0 })}
                      placeholder="Enter cost"
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <Input
                      type="number"
                      className="w-20 h-8 font-bold font-mono text-center mx-auto"
                      value={item.qty}
                      min={1}
                      onChange={(e) => updateItem(item.id, { qty: parseInt(e.target.value) || 1 })}
                    />
                  </TableCell>
                  <TableCell className="text-right font-black font-mono">
                    ₹{(item.unit_cost * item.qty).toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => removeItem(item.id)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={5} className="h-32 text-center text-muted-foreground italic font-medium">
                  Cart is empty. Search an existing product or click "Quick New Item" to begin recording purchases.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* CHECKOUT */}
      <div className="p-8 border-4 border-primary/10 rounded-2xl bg-card space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {/* Bill No and File */}
          <div className="md:col-span-2 space-y-4">
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted-foreground">Bill Number (Optional)</label>
              <Input
                className="h-10 font-bold font-mono"
                value={billNo}
                onChange={(e) => setBillNo(e.target.value)}
                placeholder="e.g. INV-2024-001 (optional)"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted-foreground">Upload Bill Copy (Optional)</label>
              <div className="flex items-center gap-4">
                <Input
                  type="file"
                  onChange={(e) => setBillFile(e.target.files ? e.target.files[0] : null)}
                  className="file:border-0 file:bg-primary file:text-primary-foreground file:h-full file:px-4 file:mr-4 file:font-bold hover:file:bg-primary/90 h-10 w-full cursor-pointer"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 md:col-span-2">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-black uppercase text-muted-foreground">Payment Split</label>
                <Button
                  type="button"
                  variant={balanceDueMode ? "default" : "outline"}
                  size="sm"
                  className="font-bold text-xs"
                  onClick={() => {
                    if (balanceDueMode) {
                      setBalanceDueMode(false);
                      setCashPaid("0");
                      setOnlinePaid("");
                      setOnlinePaidEdited(false);
                    } else {
                      setBalanceDueMode(true);
                      setCashPaid("0");
                      setOnlinePaid("0");
                    }
                  }}
                >
                  {balanceDueMode ? "BALANCE DUE SELECTED" : "SET FULL BILL AS BALANCE"}
                </Button>
              </div>
              <div className="flex items-center gap-3">
                <label htmlFor="purchase-cash-paid" className="w-16 text-[10px] font-black uppercase text-muted-foreground">
                  Cash (₹)
                </label>
                <Input
                  id="purchase-cash-paid"
                  type="number"
                  min="0"
                  step="any"
                  className="h-11 text-base font-bold font-mono"
                  value={balanceDueMode ? "0" : cashPaid}
                  onChange={(event) => updatePaymentAmount("CASH", event.target.value)}
                  placeholder="0"
                />
              </div>
              <div className="flex items-center gap-3">
                <label htmlFor="purchase-online-paid" className="w-16 text-[10px] font-black uppercase text-muted-foreground">
                  Online (₹)
                </label>
                <Input
                  id="purchase-online-paid"
                  type="number"
                  min="0"
                  max={total}
                  step="any"
                  className="h-11 text-base font-bold font-mono"
                  value={balanceDueMode ? "0" : onlinePaid === "" && !onlinePaidEdited ? total : onlinePaid}
                  onChange={(event) => updatePaymentAmount("ONLINE", event.target.value)}
                  placeholder="0"
                />
              </div>
              <p className="text-[11px] font-mono font-bold text-muted-foreground">
                Total Paid: ₹{paid.toLocaleString("en-IN")}
              </p>
            </div>

            <div className="space-y-2 mt-4 text-right">
              <label className="text-[10px] font-black uppercase text-muted-foreground">Total Bill Amount</label>
              <p className="text-4xl font-black text-primary font-mono tracking-tighter">
                ₹{total.toLocaleString("en-IN")}
              </p>
              {paid < total && (
                <Badge variant="destructive" className="text-[10px] font-bold mt-1">
                  UNPAID / BALANCE DUE: ₹{(total - paid).toLocaleString("en-IN")}
                </Badge>
              )}
            </div>
          </div>
        </div>

        <Button
          size="lg"
          disabled={items.length === 0 || !vendor || submitting}
          onClick={handleGeneratePurchase}
          className="w-full h-16 px-12 text-xl font-black rounded-xl shadow-xl hover:scale-[1.01] transition-transform"
        >
          {submitting ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> PROCESSING...
            </>
          ) : (
            "RECORD PURCHASE & ADD STOCK"
          )}
        </Button>
      </div>
    </div>
  );
}

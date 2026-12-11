"use client";

import axios from "axios";
import { useState, useEffect, Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import {
  Plus,
  RefreshCw,
  Loader2,
  FolderPlus,
  Search,
  Edit,
  Trash2,
  Copy,
  Settings,
  Package,
  Upload,
  X,
  ArrowLeft,
  ChevronRight,
  Folder,
  Layers,
  Calendar,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "../../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import api, { resolveAssetUrl } from "../../lib/api";
import type { Product, Category } from "../../lib/types";
import ProductCatalogueOverlay from "../../components/ProductCatalogueOverlay";
import ConfirmDeleteDialog from "../../components/ConfirmDeleteDialog";

function InventoryContent() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [categorySelectionMode, setCategorySelectionMode] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [movingProducts, setMovingProducts] = useState(false);
  const searchParams = useSearchParams();
  const initialSearch = searchParams.get("search") ?? "";
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [searching, setSearching] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);

  // Active Category Drill-Down Navigation State
  // path holds the array of selected categories: [TopLevelCat, SubCat1, SubCat2, ...]
  const [categoryPath, setCategoryPath] = useState<Category[]>([]);

  // Current category is the last element in the path
  const currentCategory = categoryPath.length > 0 ? categoryPath[categoryPath.length - 1] : null;

  // Available buttons:
  // If at root (currentCategory == null), show top-level categories.
  // If inside a category, show its direct subcategories!
  const currentLevelCategories = useMemo(() => {
    if (!currentCategory) {
      return categories;
    }
    return currentCategory.subcategories || [];
  }, [categories, currentCategory]);

  // Modal states
  const [prodDialogOpen, setProdDialogOpen] = useState(false);
  const [catDialogOpen, setCatDialogOpen] = useState(false);

  // Product Form State (Relaxed naming: Brand, Model Name, or Model No)
  const [editMode, setEditMode] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [brand, setBrand] = useState("");
  const [modelName, setModelName] = useState("");
  const [modelNo, setModelNo] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [minSellingPrice, setMinSellingPrice] = useState("");
  const [currentStock, setCurrentStock] = useState("");
  const [addedDate, setAddedDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);

  // Category Form
  const [catName, setCatName] = useState("");
  const [catParentId, setCatParentId] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);

  // Delete Confirmation State
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: "product" | "category";
    id: number;
    label: string;
  } | null>(null);
  const [deletingTarget, setDeletingTarget] = useState(false);

  // Fetch all categories tree
  const fetchCategories = async () => {
    try {
      const catRes = await api.get("/inventory/categories/tree");
      setCategories(catRes.data);
    } catch (err) {
      console.error("Failed to fetch categories:", err);
    }
  };

  // Fetch products (with optional search and category filter)
  const fetchProducts = async (catId?: number | null, query?: string) => {
    try {
      setLoading(true);
      const params: Record<string, any> = {};
      const activeCatId = catId !== undefined ? catId : currentCategory ? currentCategory.id : null;
      if (activeCatId) {
        params.category_id = activeCatId;
      }
      const activeQuery = query !== undefined ? query : searchQuery;
      if (activeQuery && activeQuery.trim()) {
        params.q = activeQuery.trim();
        const res = await api.get("/inventory/laser-search", { params });
        setProducts(res.data);
      } else {
        params.threshold = 100000;
        const res = await api.get("/inventory/low-stock", { params });
        setProducts(res.data);
      }
    } catch (err) {
      console.error("Backend Error:", err);
    } finally {
      setLoading(false);
      setSearching(false);
    }
  };

  const fetchData = async () => {
    await Promise.all([fetchCategories(), fetchProducts()]);
  };

  useEffect(() => {
    fetchData();
  }, []);

  // When category path changes, automatically filter products to that category
  const handleSelectCategory = (cat: Category) => {
    const newPath = [...categoryPath, cat];
    setCategoryPath(newPath);
    fetchProducts(cat.id, searchQuery);
  };

  // Go back one level or to root
  const handleBackOneLevel = () => {
    if (categoryPath.length <= 1) {
      setCategoryPath([]);
      fetchProducts(null, searchQuery);
    } else {
      const newPath = categoryPath.slice(0, categoryPath.length - 1);
      setCategoryPath(newPath);
      const parentCat = newPath[newPath.length - 1];
      fetchProducts(parentCat.id, searchQuery);
    }
  };

  const handleGoToRoot = () => {
    setCategoryPath([]);
    fetchProducts(null, searchQuery);
  };

  const handleBreadcrumbClick = (index: number) => {
    const newPath = categoryPath.slice(0, index + 1);
    setCategoryPath(newPath);
    const targetCat = newPath[newPath.length - 1];
    fetchProducts(targetCat.id, searchQuery);
  };

  const handleSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSearching(true);
    fetchProducts(currentCategory ? currentCategory.id : null, searchQuery);
  };

  const handleClearSearch = () => {
    setSearchQuery("");
    fetchProducts(currentCategory ? currentCategory.id : null, "");
  };

  const openAddProduct = () => {
    setEditMode(false);
    setEditId(null);
    setBrand("");
    setModelName("");
    setModelNo("");
    // Pre-fill with current selected category if active
    setCategoryId(currentCategory ? currentCategory.id.toString() : "");
    setCostPrice("");
    setCurrentStock("");
    setMinSellingPrice("");
    setAddedDate(new Date().toISOString().split("T")[0]);
    setSelectedFile(null);
    setProdDialogOpen(true);
  };

  const openDuplicateProduct = (p: Product) => {
    setEditMode(false);
    setEditId(null);
    setBrand(p.brand || "");
    setModelName(p.model_name || "");
    setModelNo("");
    setCategoryId(p.category_id?.toString() || "");
    setCostPrice(p.cost_price.toString());
    setMinSellingPrice(p.min_selling_price?.toString() || "0");
    setCurrentStock("0");
    setAddedDate(new Date().toISOString().split("T")[0]);
    setSelectedFile(null);
    setProdDialogOpen(true);
  };

  const openEditProduct = (p: Product) => {
    setEditMode(true);
    setEditId(p.id);
    setBrand(p.brand || "");
    setModelName(p.model_name || "");
    setModelNo(p.model_no || "");
    setCategoryId(p.category_id?.toString() || "");
    setCostPrice(p.cost_price.toString());
    setMinSellingPrice(p.min_selling_price?.toString() || "0");
    setCurrentStock(p.current_stock.toString());
    setAddedDate(p.added_date ? String(p.added_date).slice(0, 10) : new Date().toISOString().split("T")[0]);
    setSelectedFile(null);
    setProdDialogOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();

    const hasIdentifier = brand.trim() || modelName.trim() || modelNo.trim();
    if (!hasIdentifier) {
      return alert("Please enter at least an Item/Model Name, Model Number, or Brand!");
    }
    if (!categoryId) {
      return alert("Please select a Category!");
    }

    try {
      setSavingProduct(true);

      const formData = new FormData();
      formData.append("brand", brand.trim());
      formData.append("model_name", modelName.trim());
      formData.append("model_no", modelNo.trim());
      formData.append("category_id", categoryId);

      formData.append("cost_price", costPrice.trim() !== "" ? costPrice : "0");
      if (minSellingPrice.trim() !== "") {
        formData.append("min_selling_price", minSellingPrice);
      } else if (editMode) {
        formData.append("min_selling_price", costPrice.trim() !== "" ? costPrice : "0");
      }
      formData.append("current_stock", currentStock.trim() !== "" ? currentStock : "0");
      formData.append("added_date", addedDate || new Date().toISOString().split("T")[0]);

      if (selectedFile) {
        formData.append("file", selectedFile);
      }

      const config = { headers: { "Content-Type": "multipart/form-data" } };

      if (editMode && editId) {
        await api.put(`/inventory/products/${editId}`, formData, config);
      } else {
        await api.post(`/inventory/products/`, formData, config);
      }
      setProdDialogOpen(false);
      fetchProducts();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to save product.");
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = (p: Product) => {
    const label = `${p.brand ? p.brand + " " : ""}${p.model_name || p.model_no || `Product #${p.id}`}`;
    setDeleteTarget({ kind: "product", id: p.id, label });
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeletingTarget(true);
      if (deleteTarget.kind === "product") {
        await api.delete(`/inventory/products/${deleteTarget.id}`);
        setSelectedProductIds((selected) => selected.filter((selectedId) => selectedId !== deleteTarget.id));
        setDeleteTarget(null);
        await fetchCategories();
        fetchProducts();
      } else {
        const response = await api.delete(`/inventory/categories/${deleteTarget.id}`);
        setDeleteTarget(null);
        await fetchCategories();
        const deletedIds: number[] = response.data.deleted_category_ids || [deleteTarget.id];
        if (categoryPath.some((category) => deletedIds.includes(category.id))) {
          handleGoToRoot();
        } else {
          fetchProducts();
        }
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || `Failed to delete ${deleteTarget.kind}.`);
    } finally {
      setDeletingTarget(false);
    }
  };

  const handleAddCategory = async () => {
    if (!catName.trim()) return;
    try {
      setAddingCategory(true);
      await api.post(`/inventory/categories/`, {
        name: catName.trim(),
        parent_id: catParentId ? parseInt(catParentId) : null,
      });
      setCatName("");
      setCatParentId("");
      setCatDialogOpen(false);
      await fetchCategories();
      fetchProducts();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to create category");
    } finally {
      setAddingCategory(false);
    }
  };

  const handleDeleteCategory = (cat: Category) => {
    setDeleteTarget({ kind: "category", id: cat.id, label: `Category: ${cat.name}` });
  };

  const handleMoveSelectedProducts = async () => {
    if (!selectedProductIds.length || !bulkCategoryId) return;
    try {
      setMovingProducts(true);
      await api.put("/inventory/products/category/bulk", {
        product_ids: selectedProductIds,
        category_id: Number(bulkCategoryId),
      });
      setSelectedProductIds([]);
      setBulkCategoryId("");
      setCategorySelectionMode(false);
      await fetchProducts();
    } catch (error: unknown) {
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data?.detail
        : undefined;
      alert(detail || "Failed to move selected products.");
    } finally {
      setMovingProducts(false);
    }
  };

  const toggleProductSelection = (productId: number) => {
    setSelectedProductIds((selected) => selected.includes(productId)
      ? selected.filter((id) => id !== productId)
      : [...selected, productId]);
  };

  const toggleVisibleProductSelection = () => {
    const visibleIds = products.map((product) => product.id);
    const allVisibleSelected = visibleIds.length > 0
      && visibleIds.every((id) => selectedProductIds.includes(id));
    setSelectedProductIds((selected) => allVisibleSelected
      ? selected.filter((id) => !visibleIds.includes(id))
      : [...new Set([...selected, ...visibleIds])]);
  };

  const getStockBadge = (stock: number) => {
    if (stock <= 0) return <Badge variant="destructive" className="font-bold text-[10px]">OUT</Badge>;
    if (stock < 5) return <Badge variant="destructive" className="font-bold text-[10px]">{stock}</Badge>;
    if (stock < 15) return <Badge className="font-bold text-[10px] bg-warning text-black">{stock}</Badge>;
    return <Badge className="font-bold text-[10px] bg-success text-white">{stock}</Badge>;
  };

  const flattenCategories = (cats: any[], depth = 0): Category[] =>
    cats.flatMap((c) => [
      { ...c, name: "—".repeat(depth) + (depth ? " " : "") + c.name },
      ...flattenCategories(c.subcategories || [], depth + 1),
    ]);

  const flatCats = flattenCategories(categories);

  return (
    <div className="max-w-7xl mx-auto space-y-6 p-4 text-left">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-4xl font-black tracking-tight uppercase">Stocks</h1>
          <p className="text-muted-foreground text-sm font-bold uppercase opacity-50">
            Stock, Categories, and Item Pricing
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex min-w-40 flex-col gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="w-full justify-start font-bold shadow-xl">
                  <Plus className="mr-2 h-4 w-4" /> Add Item
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 font-bold uppercase text-xs">
                <DropdownMenuItem onClick={openAddProduct} className="cursor-pointer">
                  <Package className="mr-2 h-4 w-4" /> New Product
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    setCatParentId(currentCategory ? currentCategory.id.toString() : "");
                    setCatDialogOpen(true);
                  }}
                  className="cursor-pointer"
                >
                  <FolderPlus className="mr-2 h-4 w-4" /> New Category
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              variant={categorySelectionMode ? "secondary" : "outline"}
              className="w-full justify-start font-bold"
              onClick={() => {
                setCategorySelectionMode((active) => !active);
                setSelectedProductIds([]);
                setBulkCategoryId("");
              }}
            >
              <Layers className="mr-2 h-4 w-4" />
              {categorySelectionMode ? "Cancel Selection" : "Batch Category"}
            </Button>
          </div>

          <Button variant="outline" size="icon" onClick={() => fetchData()}>
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* DYNAMIC CATEGORY BUTTON GENERATOR & NAVIGATION BAR */}
      <Card className="border-2 bg-zinc-950/40 p-4">
        <div className="space-y-4">
          {/* Breadcrumb Path & Level Indicator */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <Layers className="h-4 w-4 text-primary" /> Navigation:
            </span>

            <Button
              variant={categoryPath.length === 0 ? "secondary" : "ghost"}
              size="sm"
              onClick={handleGoToRoot}
              className="h-7 text-xs font-bold uppercase"
            >
              All Categories
            </Button>

            {categoryPath.map((cat, idx) => (
              <div key={cat.id} className="flex items-center gap-2">
                <ChevronRight className="h-3 w-3 text-zinc-600" />
                <Button
                  variant={idx === categoryPath.length - 1 ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => handleBreadcrumbClick(idx)}
                  className="h-7 text-xs font-bold uppercase"
                >
                  {cat.name}
                </Button>
              </div>
            ))}

            {categoryPath.length > 0 && (
              <Button
                variant="default"
                size="sm"
                onClick={handleBackOneLevel}
                className="ml-auto h-8 text-xs font-black uppercase tracking-wider bg-red-600 hover:bg-red-500 text-white border border-red-400/40 shadow-lg shadow-red-600/30 transition-all active:scale-95 cursor-pointer"
              >
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5 stroke-[2.5]" /> Back
              </Button>
            )}
          </div>

          {/* Generated Category Buttons */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-black uppercase text-zinc-400">
                {currentCategory ? `Sub-Categories inside "${currentCategory.name}"` : "Top Categories"}
                <span className="ml-2 font-mono text-[10px] text-zinc-500">
                  ({currentLevelCategories.length})
                </span>
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCatParentId(currentCategory ? currentCategory.id.toString() : "");
                  setCatDialogOpen(true);
                }}
                className="h-6 text-[10px] font-bold uppercase text-primary hover:text-primary/80 p-1"
              >
                <Plus className="mr-1 h-3 w-3" /> Add {currentCategory ? "Sub-Category" : "Category"}
              </Button>
            </div>

            {currentLevelCategories.length > 0 ? (
              <div className="flex flex-wrap gap-2.5">
                {currentLevelCategories.map((cat) => {
                  const hasSub = cat.subcategories && cat.subcategories.length > 0;
                  return (
                    <div key={cat.id} className="flex items-center gap-1">
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleSelectCategory(cat)}
                        className="group h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 px-4 text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-emerald-700/30 active:scale-95 cursor-pointer"
                      >
                        <Folder className="mr-2 h-4 w-4 text-white group-hover:scale-110 transition-transform stroke-[2.2]" />
                        <span className="text-white font-black">{cat.name}</span>
                        {hasSub && (
                          <span className="ml-2 rounded-full bg-emerald-800/90 text-white px-2 py-0.5 text-[10px] font-mono font-bold border border-emerald-400/40">
                            {cat.subcategories?.length}
                          </span>
                        )}
                        <ChevronRight className="ml-1.5 h-3.5 w-3.5 text-emerald-100 opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 transition" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDeleteCategory(cat)}
                        title={`Delete ${cat.name}`}
                        aria-label={`Delete category ${cat.name}`}
                        className="h-9 w-9 text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-zinc-800 p-3 text-xs text-zinc-500 italic">
                No deeper sub-categories here. All items directly listed in this category are shown below.
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* SEARCH AND IN-CATEGORY FILTER BAR */}
      <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9 pr-8 h-12 border-2 text-base font-bold"
            placeholder={
              currentCategory
                ? `Search items inside "${currentCategory.name}"...`
                : "Search all items: Name, Brand, Model No..."
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={handleClearSearch}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button type="submit" disabled={searching} className="h-12 px-8 font-bold">
          {searching ? <Loader2 className="h-5 w-5 animate-spin" /> : "Search"}
        </Button>
      </form>

      {categorySelectionMode && selectedProductIds.length > 0 && (
        <Card className="border-2 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
          <span className="text-xs font-bold uppercase text-muted-foreground">
            {selectedProductIds.length} products selected
          </span>
          <select
            value={bulkCategoryId}
            onChange={(event) => setBulkCategoryId(event.target.value)}
            className="h-10 flex-1 rounded-md border bg-background px-3 text-sm font-bold"
            aria-label="Destination category"
          >
            <option value="">Move to category...</option>
            {flatCats.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
          <Button
            type="button"
            disabled={!bulkCategoryId || movingProducts}
            onClick={handleMoveSelectedProducts}
            className="font-bold"
          >
            {movingProducts ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Move selected
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setSelectedProductIds([])}
            className="font-bold"
          >
            Unselect all
          </Button>
        </Card>
      )}

      {/* PRODUCT TABLE CARD */}
      <Card className="border-2 overflow-hidden shadow-sm">
        <div className="p-3 bg-zinc-950/60 border-b border-zinc-800 flex justify-between items-center text-xs font-bold uppercase text-zinc-400">
          <div>
            Showing:{" "}
            <span className="text-white">
              {currentCategory ? currentCategory.name : "All Stocks"}
            </span>{" "}
            <span className="font-mono text-[10px] text-zinc-500">
              ({products.length} products)
            </span>
          </div>
          {currentCategory && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleGoToRoot}
              className="h-6 text-[10px] font-bold uppercase text-primary hover:underline p-0"
            >
              Clear Category Filter
            </Button>
          )}
        </div>

        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              {categorySelectionMode && (
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all visible products"
                    checked={products.length > 0 && products.every((product) => selectedProductIds.includes(product.id))}
                    onChange={toggleVisibleProductSelection}
                    onClick={(event) => event.stopPropagation()}
                  />
                </TableHead>
              )}
              <TableHead className="font-black uppercase text-[10px]">Product</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Category</TableHead>
              <TableHead className="font-black uppercase text-[10px]">Date</TableHead>
              <TableHead className="font-black uppercase text-[10px] text-center">Stock</TableHead>
              <TableHead className="font-black uppercase text-[10px] text-right">Cost Price</TableHead>
              <TableHead className="w-[50px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={categorySelectionMode ? 7 : 6} className="h-32 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : products.length === 0 ? (
              <TableRow>
                <TableCell colSpan={categorySelectionMode ? 7 : 6} className="h-32 text-center text-muted-foreground italic font-bold">
                  No products found {currentCategory ? `in ${currentCategory.name}` : ""}.
                </TableCell>
              </TableRow>
            ) : (
              products.map((p) => {
                const catName =
                  flatCats.find((c) => c.id === p.category_id)?.name.replace(/—/g, "").trim() ||
                  "Unknown";
                const displayName =
                  p.model_name ||
                  (p.brand ? `${p.brand} ${p.model_no || "Item"}` : p.model_no || "Unnamed Product");

                return (
                  <TableRow
                    key={p.id}
                    className="cursor-pointer hover:bg-muted/20"
                    onClick={() => setSelectedProductId(p.id)}
                  >
                    {categorySelectionMode && (
                      <TableCell onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${displayName}`}
                          checked={selectedProductIds.includes(p.id)}
                          onChange={() => toggleProductSelection(p.id)}
                        />
                      </TableCell>
                    )}
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {p.image_url ? (
                          <img
                            src={resolveAssetUrl(p.image_url) || p.image_url}
                            alt={displayName}
                            className="h-9 w-9 rounded-md object-cover border"
                          />
                        ) : (
                          <div className="h-9 w-9 rounded-md bg-muted/40 flex items-center justify-center text-[10px] text-muted-foreground border">
                            <Package className="h-4 w-4 opacity-40" />
                          </div>
                        )}
                        <div>
                          <div className="font-bold text-sm text-primary">
                            {p.brand && `${p.brand} `}
                            {displayName}
                          </div>
                          {p.model_no && (
                            <div className="text-[10px] text-muted-foreground font-mono bg-muted inline-block px-1 rounded mt-0.5">
                              {p.model_no}
                            </div>
                          )}
                          {p.min_selling_price > 0 && (
                            <span className="ml-2 text-[9px] text-warning font-bold">
                              MIN: ₹{p.min_selling_price}
                            </span>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[9px] font-bold">
                        {catName}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">
                      {p.added_date ? new Date(p.added_date).toLocaleDateString("en-IN") : "—"}
                    </TableCell>
                    <TableCell className="text-center">{getStockBadge(p.current_stock)}</TableCell>
                    <TableCell className="text-right font-mono font-black text-sm">
                      ₹{p.cost_price.toLocaleString("en-IN")}
                    </TableCell>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8">
                            <Settings className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-32">
                          <DropdownMenuItem onClick={() => openEditProduct(p)} className="font-bold text-xs">
                            <Edit className="mr-2 h-3 w-3" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openDuplicateProduct(p)} className="font-bold text-xs">
                            <Copy className="mr-2 h-3 w-3" /> Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => handleDeleteProduct(p)}
                            className="font-bold text-xs text-destructive focus:bg-destructive/10"
                          >
                            <Trash2 className="mr-2 h-3 w-3" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* PRODUCT DIALOG (Relaxed naming - any of Brand, Model Name, or Model No) */}
      <Dialog open={prodDialogOpen} onOpenChange={setProdDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black uppercase">
              {editMode ? "Edit Stock" : "Add New Stock"}
            </DialogTitle>
            <DialogDescription>
              Enter item details. Fill any identifier you have (Name, Number, or Brand).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveProduct} className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                  Brand (Optional)
                </Label>
                <Input
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="e.g. Havells, Anchor"
                  className="font-bold text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                  Item / Model Name
                </Label>
                <Input
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="e.g. 16A Socket, 1.5mm Wire"
                  className="font-bold text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                Model Number / Code (Optional — auto-generated if blank)
              </Label>
              <Input
                value={modelNo}
                onChange={(e) => setModelNo(e.target.value)}
                placeholder="e.g. HAV-101 (Leave blank to auto-create)"
                className="font-bold font-mono text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                Category <span className="text-destructive">*</span>
              </Label>
              <select
                className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm font-bold"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">Select Category</option>
                {flatCats.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">Cost Price (₹)</Label>
                <Input
                  type="number"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  placeholder="0.00"
                  className="font-mono font-bold"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">Min Sell Price (₹ — Defaults to Cost)</Label>
                <Input
                  type="number"
                  value={minSellingPrice}
                  onChange={(e) => setMinSellingPrice(e.target.value)}
                  placeholder={costPrice.trim() || "0.00"}
                  className="font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                  {editMode ? "Manual Stock Adjust" : "Initial Stock Quantity"}
                </Label>
                <Input
                  type="number"
                  value={currentStock}
                  onChange={(e) => setCurrentStock(e.target.value)}
                  placeholder="0"
                  className="font-mono font-bold"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1">
                  <Calendar className="h-3 w-3 text-primary" /> Date
                </Label>
                <Input
                  type="date"
                  value={addedDate}
                  onChange={(e) => setAddedDate(e.target.value)}
                  className="font-mono font-bold text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">Product Image (Optional)</Label>
              <div className="flex items-center gap-3">
                <Input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  className="font-bold text-xs pt-2 flex-1"
                />
                {selectedFile ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    onClick={() => setSelectedFile(null)}
                    className="h-10 w-10 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                ) : (
                  <div className="h-10 w-10 bg-muted rounded-lg flex items-center justify-center border border-dashed border-zinc-700 shrink-0">
                    <Upload className="h-4 w-4 text-muted-foreground" />
                  </div>
                )}
              </div>
              {selectedFile && (
                <p className="text-[10px] font-mono text-success font-bold">Selected: {selectedFile.name}</p>
              )}
            </div>

            <Button
              type="submit"
              disabled={savingProduct}
              className="w-full h-12 font-black uppercase text-base shadow-lg"
            >
              {savingProduct ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Saving...
                </>
              ) : (
                "Confirm Details"
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* CATEGORY DIALOG */}
      <Dialog open={catDialogOpen} onOpenChange={setCatDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-black uppercase">Create Category</DialogTitle>
            <DialogDescription>Add a new category or sub-category to organize stocks</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">Category Name</Label>
              <Input
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="e.g. Modular Switches"
                className="font-bold"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-[10px] font-bold uppercase text-muted-foreground">Parent Category</Label>
              <select
                className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm font-bold"
                value={catParentId}
                onChange={(e) => setCatParentId(e.target.value)}
              >
                <option value="">None (Top Level Category)</option>
                {flatCats.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              onClick={handleAddCategory}
              disabled={addingCategory || !catName.trim()}
              className="w-full h-10 font-bold uppercase shadow-lg"
            >
              {addingCategory ? "Creating..." : "Save Category"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Product Details & Movement Overlay */}
      <ProductCatalogueOverlay
        productId={selectedProductId}
        onClose={() => setSelectedProductId(null)}
      />

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget?.kind === "category" ? "Delete Category" : "Delete Stock Item"}
        itemName={deleteTarget?.label || "this item"}
        description={
          deleteTarget?.kind === "category"
            ? "This category will be permanently removed."
            : "This stock item will be permanently removed from your catalogue."
        }
        loading={deletingTarget}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-muted-foreground font-bold">Loading Inventory...</div>}>
      <InventoryContent />
    </Suspense>
  );
}

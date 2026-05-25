"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { 
  Package, 
  Database, 
  Warehouse, 
  Flame, 
  AlertTriangle,
  RefreshCw,
  ShoppingBag,
  ExternalLink,
  ShieldCheck
} from "lucide-react";

interface WarehouseInfo {
  id: string;
  code: string;
  name: string;
  address: string | null;
}

interface StockLevel {
  warehouse: WarehouseInfo;
  totalQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
}

interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  price: string;
  inventories: StockLevel[];
}

export default function CatalogPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [selectedWarehouse, setSelectedWarehouse] = useState<{ [productId: string]: string }>({});
  const [reserveQuantity, setReserveQuantity] = useState<{ [productId: string]: number }>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 1. Query catalog data
  const { data: products, isLoading, isError, refetch, isRefetching } = useQuery<Product[]>({
    queryKey: ["products"],
    queryFn: async () => {
      const res = await fetch("/api/products");
      if (!res.ok) throw new Error("Failed to load products");
      return res.json();
    },
  });

  // 2. Mutation to reserve units
  const reserveMutation = useMutation({
    mutationFn: async ({ 
      productId, 
      warehouseId, 
      quantity 
    }: { 
      productId: string; 
      warehouseId: string; 
      quantity: number; 
    }) => {
      setErrorMsg(null);
      
      // Generate a client-side idempotency key for robust retries
      const idempotencyKey = `reserve-${productId}-${warehouseId}-${Date.now()}`;
      
      const res = await fetch("/api/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ productId, warehouseId, quantity }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Reservation failed");
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      // Redirect to the reservation checkout page with countdown
      router.push(`/reservation/${data.reservation.id}`);
    },
    onError: (err: any) => {
      setErrorMsg(err.message);
    },
  });

  const handleReserve = (productId: string) => {
    const warehouseId = selectedWarehouse[productId];
    const qty = reserveQuantity[productId] || 1;

    if (!warehouseId) {
      setErrorMsg("Please select a source warehouse to reserve inventory.");
      return;
    }

    reserveMutation.mutate({ productId, warehouseId, quantity: qty });
  };
}

import type { AdminSupplierListSearch, AdminSupplierSearch } from "@sellbridge/shared/schemas";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
  adminGetSupplier,
  adminListProducts,
  adminListRemovedProducts,
  adminListSuppliers,
} from "./suppliers.functions";

export const adminSuppliersQueryOptions = (search: AdminSupplierListSearch) =>
  queryOptions({
    queryKey: ["admin-suppliers", search],
    queryFn: () => adminListSuppliers({ data: search }),
    placeholderData: keepPreviousData,
  });
export const adminSupplierQueryOptions = (supplierId: string) =>
  queryOptions({
    queryKey: ["admin-suppliers", "detail", supplierId],
    queryFn: () => adminGetSupplier({ data: { supplierId } }),
  });
export const adminProductsQueryOptions = (supplierId: string, search: AdminSupplierSearch) =>
  queryOptions({
    queryKey: ["admin-suppliers", "products", supplierId, search],
    queryFn: () => adminListProducts({ data: { supplierId, ...search } }),
    placeholderData: keepPreviousData,
  });

/** The supplier's deleted-but-kept products; under "admin-suppliers", so catalog writes refresh it. */
export const adminRemovedProductsQueryOptions = (supplierId: string, page: number) =>
  queryOptions({
    queryKey: ["admin-suppliers", "removed-products", supplierId, page],
    queryFn: () => adminListRemovedProducts({ data: { supplierId, page, pageSize: 20 } }),
    placeholderData: keepPreviousData,
  });

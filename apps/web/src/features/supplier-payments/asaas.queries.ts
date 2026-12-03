import { queryOptions } from "@tanstack/react-query";
import {
  getAsaasReceivingFn,
  getHeldPaymentDecisionFn,
  getManualRefundFn,
  getNewSupplierRuleFn,
  getOwnAsaasAccountViewFn,
} from "./asaas.functions";

export const asaasReceivingQueryOptions = (supplierId: string) =>
  queryOptions({
    queryKey: ["supplier-asaas-receiving", supplierId],
    queryFn: () => getAsaasReceivingFn({ data: { supplierId } }),
  });

export const heldPaymentDecisionQueryOptions = (shipmentPaymentId: string) =>
  queryOptions({
    queryKey: ["held-payment-decision", shipmentPaymentId],
    queryFn: () => getHeldPaymentDecisionFn({ data: { shipmentPaymentId } }),
  });

export const manualRefundQueryOptions = (shipmentPaymentId: string) =>
  queryOptions({
    queryKey: ["manual-refund", shipmentPaymentId],
    queryFn: () => getManualRefundFn({ data: { shipmentPaymentId } }),
  });

export const newSupplierRuleQueryOptions = () =>
  queryOptions({ queryKey: ["new-supplier-rule"], queryFn: () => getNewSupplierRuleFn() });

export const ownAsaasAccountViewKey = ["own-asaas-account-view"] as const;

export const ownAsaasAccountViewQueryOptions = (supplierId: string) =>
  queryOptions({
    queryKey: [...ownAsaasAccountViewKey, supplierId],
    queryFn: () => getOwnAsaasAccountViewFn({ data: { supplierId } }),
  });

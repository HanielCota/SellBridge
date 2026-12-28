import { queryOptions } from "@tanstack/react-query";
import { getParcelTeamRefundFn, getTeamRefundFn } from "./team-refund.functions";

export const TEAM_REFUND_KEY = ["team-refund"] as const;

export const teamRefundQueryOptions = (shipmentPaymentId: string) =>
  queryOptions({
    queryKey: [...TEAM_REFUND_KEY, "payment", shipmentPaymentId],
    queryFn: () => getTeamRefundFn({ data: { shipmentPaymentId } }),
  });

export const parcelTeamRefundQueryOptions = (shipmentId: string) =>
  queryOptions({
    queryKey: [...TEAM_REFUND_KEY, "parcel", shipmentId],
    queryFn: () => getParcelTeamRefundFn({ data: { shipmentId } }),
  });

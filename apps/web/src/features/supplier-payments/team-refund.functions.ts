import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { staffMiddleware } from "@/lib/server/middleware";
import { loadParcelTeamRefund, loadTeamRefund, refundByTeam } from "./team-refund.server";

const paymentInput = z.object({ shipmentPaymentId: z.uuid() });

export const getTeamRefundFn = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(paymentInput)
  .handler(async ({ context, data }) => await loadTeamRefund(data.shipmentPaymentId, context.role));

export const getParcelTeamRefundFn = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("shipments.view")])
  .validator(z.object({ shipmentId: z.uuid() }))
  .handler(async ({ context, data }) => await loadParcelTeamRefund(data.shipmentId, context.role));

export const refundByTeamFn = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("settings.manage")])
  .validator(paymentInput)
  .handler(
    async ({ context, data }) =>
      await refundByTeam({ ...data, userId: context.userId, role: context.role }),
  );

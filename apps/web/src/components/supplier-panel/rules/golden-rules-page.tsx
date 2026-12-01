import { ReturnPolicyText } from "@/components/returns/return-policy-text";
import {
  SUPPLIER_FLAG_LIMIT_WARNING,
  supplierFlagCountLabel,
} from "@sellbridge/shared/supplier-flags";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GoldenRulesList } from "@/components/golden-rules/golden-rules-list";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PanelNotice } from "../panel-notice";
import { teamNoticesQueryOptions } from "@/features/supplier-panel/home/team-notices.queries";

/** "Hoje você tem 1 de 3 em 90 dias." once the flags load; nothing before. */
function OwnFlagCount({ supplierId }: { supplierId: string }) {
  const query = useQuery(teamNoticesQueryOptions(supplierId));
  if (query.data === undefined) {
    return null;
  }
  return (
    <p className="motion-rise text-sm font-medium">
      Hoje você tem {supplierFlagCountLabel(query.data.length)}.
    </p>
  );
}

function HowFlagsWork({ supplierId }: { supplierId: string }) {
  return (
    <section
      aria-labelledby="flags-how-title"
      className="surface-card space-y-3 rounded-3xl bg-card p-5 sm:p-6"
    >
      <h2 id="flags-how-title" className="section-title">
        Quando uma regra é quebrada
      </h2>
      <ul className="motion-list list-disc space-y-1.5 pl-5 text-sm text-muted-foreground [--enter-delay:240ms]">
        <li>
          A equipe pode aplicar uma advertência e conta no painel o motivo e a regra quebrada.
        </li>
        <li>Cada advertência vale 90 dias e depois some sozinha.</li>
        <li>{SUPPLIER_FLAG_LIMIT_WARNING} Seus produtos saem do catálogo.</li>
        <li>Não concorda com uma advertência? Conte ao suporte o que aconteceu.</li>
      </ul>
      <OwnFlagCount supplierId={supplierId} />
      <Link
        to="/suporte/novo"
        className="inline-block text-sm font-medium text-brand-text underline-offset-4 hover:underline"
      >
        Falar com o suporte
      </Link>
    </section>
  );
}

/**
 * "Regras de ouro" of the supplier panel: the 5 rules every supplier agrees to, each with an
 * example, and what a flag means (like YouTube's community guidelines and strikes).
 */
export function GoldenRulesPage({ supplierId }: { supplierId: string }) {
  return (
    <div className="space-y-8">
      <PageHeader
        back={<BackLink to="/fornecedor/painel" label="Início" />}
        title="Regras de ouro"
        description="O que o SellBridge espera de todo fornecedor. Siga as 5 e sua conta fica em dia."
      />
      <PanelNotice />
      {/* The three cards settle in one after another; their rows follow inside each. */}
      <div className="motion-grid grid gap-8">
        <section
          aria-labelledby="golden-rules-title"
          className="surface-card rounded-3xl bg-card px-5 pt-5 pb-2 sm:px-6 sm:pt-6"
        >
          <h2 id="golden-rules-title" className="section-title">
            As 5 regras
          </h2>
          <GoldenRulesList className="motion-list mt-2 [--enter-delay:120ms]" />
        </section>
        <HowFlagsWork supplierId={supplierId} />
        <section
          id="devolucoes"
          aria-labelledby="returns-policy-title"
          className="surface-card grid gap-3 rounded-3xl bg-card p-5 sm:p-6"
        >
          <h2 id="returns-policy-title" className="section-title">
            Devoluções
          </h2>
          <ReturnPolicyText />
          {/* Moving the money for a closed return is not automated yet (decision of 19/11/2026). */}
          <p className="rounded-2xl bg-muted px-4 py-3 text-sm">
            <span className="font-semibold">Como o dinheiro sai:</span> enquanto a devolução está
            aberta, o dinheiro do pedido continua guardado no Asaas. O valor que você deve fica
            anotado na devolução e a equipe do SellBridge combina o acerto com você. Nada sai da sua
            conta sem aviso.
          </p>
        </section>
      </div>
    </div>
  );
}

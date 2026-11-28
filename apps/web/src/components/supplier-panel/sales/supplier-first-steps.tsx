import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { ESCROW_RELEASE_DELAY_IN_DAYS } from "@sellbridge/shared/escrow-release";
import { Link, type LinkProps } from "@tanstack/react-router";
import { StepCard } from "@/components/onboarding/setup-guide";
import { Button } from "@/components/ui/button";
import type { SupplierSalesData } from "@/features/supplier-panel/sales/sales.queries";

type Setup = SupplierSalesData["setup"];

interface SupplierStep {
  key: string;
  title: string;
  description: string;
  done: (setup: Setup) => boolean;
  /** The page that does the step, and the button's words before and after it is done. */
  link: Pick<LinkProps, "to" | "search">;
  cta: string;
  doneCta: string;
}

const STEPS: readonly SupplierStep[] = [
  {
    key: "product",
    title: "Cadastre seus produtos",
    description:
      "Fotos, preço e estoque de cada peça. Dá para cadastrar uma de cada vez ou por planilha.",
    done: (setup) => setup.products > 0,
    link: { to: "/fornecedor/painel/produtos", search: { product: "novo" } },
    cta: "Cadastrar o primeiro produto",
    doneCta: "Ver produtos",
  },
  {
    key: "review",
    title: "Publique os produtos",
    description:
      "Com tudo preenchido, o produto aparece na hora para os revendedores do SellBridge.",
    done: (setup) => setup.submitted > 0,
    link: { to: "/fornecedor/painel/produtos" },
    cta: "Ver rascunhos",
    doneCta: "Ver produtos",
  },
  {
    key: "payment",
    title: "Abra sua conta para receber",
    description: `Com sua conta no Asaas aberta, o revendedor paga cada pedido pelo SellBridge e o dinheiro fica guardado até ${ESCROW_RELEASE_DELAY_IN_DAYS} dias depois da entrega.`,
    done: (setup) => setup.paymentAccountReady,
    link: { to: "/fornecedor/painel/recebimentos" },
    cta: "Abrir minha conta no Asaas",
    doneCta: "Ver recebimentos",
  },
  {
    key: "sale",
    title: "Espere os revendedores publicarem",
    description:
      "Com o produto publicado, os revendedores colocam à venda e os pedidos chegam aqui.",
    done: (setup) => setup.hasSales,
    link: { to: "/fornecedor/painel/marca" },
    cta: "Completar minha marca",
    doneCta: "Ver minha marca",
  },
];

const ACTION_CLASS_NAME = "h-auto min-h-9 w-fit max-w-full py-2 text-center whitespace-normal";

/**
 * The supplier home before the first sale (item 38): the seller dashboard's first-steps guide,
 * with the steps from the catalog to a paid order, the next one in focus.
 */
export function SupplierFirstSteps({ setup }: { setup: Setup }) {
  const next = STEPS.find((step) => !step.done(setup));
  const doneCount = STEPS.filter((step) => step.done(setup)).length;
  return (
    <section
      aria-labelledby="supplier-steps-title"
      className="surface-card space-y-6 rounded-3xl bg-card p-6 sm:p-8"
    >
      <div className="space-y-2">
        <h2 id="supplier-steps-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Falta pouco para sua primeira venda
        </h2>
        <p className="text-sm text-muted-foreground">
          {doneCount} de {STEPS.length} passos feitos. Suas vendas aparecem aqui assim que o
          primeiro pedido chegar.
        </p>
      </div>
      <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((step, index) => {
          const done = step.done(setup);
          return (
            <StepCard
              key={step.key}
              title={step.title}
              description={step.description}
              index={index}
              state={done ? "done" : step.key === next?.key ? "next" : "later"}
              action={
                <Button
                  asChild
                  variant={done || step.key !== next?.key ? "outline" : "default"}
                  className={ACTION_CLASS_NAME}
                >
                  <Link {...step.link}>
                    {done ? step.doneCta : step.cta}
                    <Icon icon={ArrowRight02Icon} aria-hidden="true" />
                  </Link>
                </Button>
              }
            />
          );
        })}
      </ol>
    </section>
  );
}

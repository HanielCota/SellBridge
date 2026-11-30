import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { AuthPageHeader } from "@/components/auth/auth-page";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import {
  LOJA_PRONTA_CLAIM_ACTION,
  LOJA_PRONTA_CLAIM_PATH,
} from "@/features/auth/loja-pronta-bridge";
import { lojaProntaClaimStatus } from "@/features/auth/loja-pronta-bridge.functions";

const situationSchema = z.enum(["indisponivel", "outra-conta", "perfil"]);

export const Route = createFileRoute("/beneficio-loja-pronta")({
  validateSearch: (search: Record<string, unknown>) => ({
    situacao: situationSchema.safeParse(search.situacao).data,
  }),
  loader: () => lojaProntaClaimStatus(),
  headers: () => ({ "cache-control": "no-store", "referrer-policy": "same-origin" }),
  head: () => ({
    meta: [{ title: "Benefício Loja Pronta | SellBridge" }, { name: "robots", content: "noindex" }],
  }),
  component: LojaProntaBenefitPage,
});

function BenefitAccountLinks() {
  return (
    <div className="mt-6 flex flex-col gap-3">
      <Button asChild size="lg">
        <Link to="/login" search={{ redirect: LOJA_PRONTA_CLAIM_PATH }}>
          Entrar na minha conta
        </Link>
      </Button>
      <Button asChild size="lg" variant="secondary">
        <Link to="/cadastro" search={{ redirect: LOJA_PRONTA_CLAIM_PATH }}>
          Criar minha conta
        </Link>
      </Button>
    </div>
  );
}

function LojaProntaBenefitPage() {
  const status = Route.useLoaderData();
  const { situacao } = Route.useSearch();
  if (situacao === "outra-conta" || status === "wrong_account") {
    return (
      <AuthShell>
        <AuthPageHeader
          title="Confira a conta do SellBridge"
          description="Saia da conta atual e entre com o mesmo e-mail da Loja Pronta. O e-mail precisa estar confirmado no SellBridge."
        />
        <Button asChild size="lg">
          <Link to="/perfil">Abrir meu perfil</Link>
        </Button>
      </AuthShell>
    );
  }

  if (situacao === "perfil" || situacao === "indisponivel" || status === "unavailable") {
    return (
      <AuthShell>
        <AuthPageHeader
          title="Não foi possível abrir o benefício"
          description={
            situacao === "perfil"
              ? "O benefício precisa de um perfil próprio de revendedora. Se precisar de ajuda, fale com o suporte."
              : "Volte à Loja Pronta e toque em Acessar SellBridge para tentar de novo."
          }
        />
        {situacao === "perfil" ? (
          <Button asChild size="lg">
            <Link to="/suporte">Abrir suporte</Link>
          </Button>
        ) : null}
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthPageHeader
        title="Seu plano Essencial está incluído"
        description={
          status === "activate"
            ? "Ative o benefício nesta conta. Depois, você pode entrar pelo atalho da Loja Pronta."
            : "Entre ou crie sua conta de revendedora com o mesmo e-mail que você usa na Loja Pronta."
        }
      />
      {status === "activate" ? (
        <form method="post" action={LOJA_PRONTA_CLAIM_ACTION} className="mt-6">
          <Button type="submit" size="lg" className="min-h-12 w-full">
            Ativar meu benefício
          </Button>
        </form>
      ) : (
        <BenefitAccountLinks />
      )}
    </AuthShell>
  );
}

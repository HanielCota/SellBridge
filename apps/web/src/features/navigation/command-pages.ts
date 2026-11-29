import {
  ChartLineData02Icon,
  DashboardSquare01Icon,
  Invoice01Icon,
  Megaphone01Icon,
  MessageQuestionIcon,
  PlugSocketIcon,
  Store01Icon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import { type IconData } from "@/components/icons/icon";
import type { LinkProps } from "@tanstack/react-router";

/** The pages the search offers, with the words people type to find them. */
export interface PageCommand {
  label: string;
  to: NonNullable<LinkProps["to"]>;
  icon: IconData;
  keywords: string;
}

export const PAGE_COMMANDS: PageCommand[] = [
  {
    label: "Meu cadastro",
    to: "/onboarding",
    icon: UserCircleIcon,
    keywords: "onboarding dados cpf editar fornecedor",
  },
  {
    label: "Visão geral",
    to: "/dashboard",
    icon: ChartLineData02Icon,
    keywords: "painel vendas lucro",
  },
  {
    label: "Catálogo",
    to: "/catalogo",
    icon: DashboardSquare01Icon,
    keywords: "produtos fornecedores publicar",
  },
  { label: "Publicações", to: "/publicacoes", icon: Megaphone01Icon, keywords: "anúncios" },
  { label: "Pedidos", to: "/pedidos", icon: Invoice01Icon, keywords: "vendas envio etiqueta" },
  { label: "Lojas", to: "/lojas", icon: Store01Icon, keywords: "marketplace conectar" },
  { label: "Financeiro", to: "/financeiro", icon: Wallet01Icon, keywords: "pedidos lucro csv" },
  {
    label: "Integrações",
    to: "/integracoes",
    icon: PlugSocketIcon,
    keywords: "api chave token webhook erp desenvolvedor",
  },
  { label: "Meu perfil", to: "/perfil", icon: UserCircleIcon, keywords: "foto conta" },
  { label: "Suporte", to: "/suporte", icon: MessageQuestionIcon, keywords: "chamado ajuda" },
];

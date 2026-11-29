import {
  BillIcon,
  ChatSquareQuestionMarkIcon,
  GraphNewUpIcon,
  HomeSmileIcon,
  PlugIcon,
  ShopIcon,
  TagPriceIcon,
  UserCircleIcon,
  Wallet2Icon,
} from "@/components/icons/solar";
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
    icon: GraphNewUpIcon,
    keywords: "painel vendas lucro",
  },
  {
    label: "Catálogo",
    to: "/catalogo",
    icon: HomeSmileIcon,
    keywords: "produtos fornecedores publicar",
  },
  { label: "Publicações", to: "/publicacoes", icon: TagPriceIcon, keywords: "anúncios" },
  { label: "Pedidos", to: "/pedidos", icon: BillIcon, keywords: "vendas envio etiqueta" },
  { label: "Lojas", to: "/lojas", icon: ShopIcon, keywords: "marketplace conectar" },
  { label: "Financeiro", to: "/financeiro", icon: Wallet2Icon, keywords: "pedidos lucro csv" },
  {
    label: "Integrações",
    to: "/integracoes",
    icon: PlugIcon,
    keywords: "api chave token webhook erp desenvolvedor",
  },
  { label: "Meu perfil", to: "/perfil", icon: UserCircleIcon, keywords: "foto conta" },
  {
    label: "Suporte",
    to: "/suporte",
    icon: ChatSquareQuestionMarkIcon,
    keywords: "chamado ajuda",
  },
];

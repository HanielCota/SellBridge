import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { isStaffRole } from "@sellbridge/shared/staff-access";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState, type ReactNode } from "react";
import { DashboardSetupProvider } from "@/components/onboarding/setup-guide";
import { BrandIcon } from "@/components/brand/brand-logo";
import { Hint } from "@/components/ui/hint";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  ACCOUNT_NAV_ITEMS,
  activeNavItemTo,
  BADGE_DESCRIPTIONS,
  isActivePath,
  navGroups,
  type NavItem,
} from "@/features/navigation/nav-items";
import { PROFILE_LABELS } from "@/features/navigation/profile-sections";
import { staffMenuSections } from "@/features/navigation/staff-menu";
import type { SessionUser } from "@/features/auth/session.functions";
import { chooseOnPlainClick, navTabAction, navTabClassName, TabBadge } from "./nav-tab-parts";
import type { BadgeCounts } from "./nav-tab";
import { ProfileSwitch, shownMenu, type ShownMenu } from "./nav-list";
import { SidebarRail, type RailArea, type SidebarArea } from "./sidebar-rail";
import { SolarIcon, type SolarIconName } from "./solar-icon";
import { TeamModeMenuEntry } from "./team-mode-entry";
import { TopNav } from "./top-nav";
import type { AppNavigationState } from "./use-app-navigation";

/** Matches the `lg` breakpoint, where the sidebar stops being a sheet. */
const DESKTOP_MEDIA_QUERY = "(min-width: 64rem)";

const TEAM_ORDER = new Map<NavItem["to"], number>(
  (
    [
      "/admin/chamados",
      "/admin/chamados/metricas",
      "/admin/avaliacoes",
      "/admin/products",
      "/admin/fornecedores",
      "/admin/clientes",
      "/admin/envios",
      "/admin/problemas",
      "/admin/equipe",
      "/admin/auditoria",
      "/admin/configuracoes",
      "/desenvolvedor",
    ] satisfies NavItem["to"][]
  ).map((path, index) => [path, index]),
);
const TEAM_GROUP: Partial<Record<NavItem["to"], string>> = {
  "/admin/chamados": "Atendimento",
  "/admin/chamados/metricas": "Atendimento",
  "/admin/avaliacoes": "Atendimento",
  "/admin/products": "Operação",
  "/admin/fornecedores": "Operação",
  "/admin/clientes": "Operação",
  "/admin/envios": "Operação",
  "/admin/problemas": "Operação",
};

function groupTeamItems(items: readonly NavItem[]): NavItem[] {
  return items
    .map((item) => ({ ...item, group: TEAM_GROUP[item.to] ?? "Gestão" }))
    .toSorted(
      (first, second) =>
        (TEAM_ORDER.get(first.to) ?? TEAM_ORDER.size) -
        (TEAM_ORDER.get(second.to) ?? TEAM_ORDER.size),
    );
}

function businessItems(shown: ShownMenu): NavItem[] {
  const accountItems = ACCOUNT_NAV_ITEMS[shown.kind];
  // Support lives in the corner button on every page, so the menu leaves it out.
  const extra = accountItems.filter((item) => item.to !== "/suporte");
  if (shown.kind === "supplier") return [...shown.items, ...extra];
  const items = shown.items.flatMap((item) => {
    if (item.to === "/financeiro")
      return [item, ...extra.map((plan) => ({ ...plan, group: "Dinheiro" }))];
    if (item.to === "/dashboard" || item.group === "Vender") return [{ ...item, group: "Vendas" }];
    if (item.group === "Lojas") return [{ ...item, group: "Canais de venda" }];
    return [item];
  });
  return items;
}

const NAV_ICONS: Partial<Record<NavItem["to"], SolarIconName>> = {
  "/dashboard": "home",
  "/fornecedores": "factory",
  "/catalogo": "box",
  "/publicacoes": "announcements",
  "/pedidos": "bag",
  "/perguntas": "support",
  "/financeiro": "wallet",
  "/assinatura": "card",
  "/lojas": "store",
  "/integracoes": "link",
  "/fornecedor/painel": "home",
  "/fornecedor/painel/pedidos": "bag",
  "/fornecedor/painel/vendas": "chart",
  "/suporte": "support",
  "/suporte/revendedores": "support",
  "/fornecedor/painel/recebimentos": "wallet",
  "/fornecedor/painel/extrato": "list",
  "/fornecedor/painel/produtos": "box",
  "/fornecedor/painel/importar": "list",
  "/fornecedor/painel/desempenho": "chart",
  "/fornecedor/painel/regras": "star",
  "/fornecedor/painel/marca": "store",
  "/admin/chamados": "ticket",
  "/admin/chamados/metricas": "chart",
  "/admin/avaliacoes": "star",
  "/admin/products": "box",
  "/admin/fornecedores": "factory",
  "/admin/clientes": "people",
  "/admin/envios": "truck",
  "/admin/problemas": "alert",
  "/admin/equipe": "people",
  "/admin/auditoria": "list",
  "/admin/configuracoes": "settings",
  "/desenvolvedor": "code",
};

function NavigationGroups({
  items,
  counts,
  activeTo,
  profileSlug = null,
  onNavigate,
}: {
  items: readonly NavItem[];
  counts: BadgeCounts;
  activeTo: NavItem["to"] | null;
  profileSlug?: string | null;
  onNavigate?: (() => void) | undefined;
}) {
  return navGroups(items).map(({ heading, items: groupItems }) => (
    <div key={groupItems[0]?.to} className="staff-nav-group">
      {heading === null ? null : <h3>{heading}</h3>}
      {groupItems.map((item) => (
        <StaffNavLink
          key={item.to}
          item={item}
          count={item.badge === undefined || profileSlug !== null ? 0 : counts[item.badge]}
          active={activeTo === item.to}
          profileSlug={profileSlug}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  ));
}

function StaffNavLink({
  item,
  count,
  active,
  profileSlug,
  onNavigate,
}: {
  item: NavItem;
  count: number;
  active: boolean;
  profileSlug: string | null;
  onNavigate?: (() => void) | undefined;
}) {
  const badge = item.badge;
  const link = (
    <Link
      to={item.to}
      {...(profileSlug === null ? {} : { search: { perfil: profileSlug } })}
      activeOptions={{ exact: !active || item.exact === true, includeSearch: profileSlug !== null }}
      aria-current={active ? "page" : undefined}
      className={`staff-nav-row ${navTabClassName({ isActive: active, paintsOwnPill: true, padding: "px-3" })}`}
      onClick={(event) => {
        if (onNavigate !== undefined) chooseOnPlainClick(event, onNavigate);
      }}
    >
      <SolarIcon name={NAV_ICONS[item.to] ?? "list"} />
      <span className="min-w-0 flex-1">{item.label}</span>
      {badge !== undefined && count > 0 ? (
        <TabBadge
          isError={badge === "failedListings"}
          count={count}
          description={BADGE_DESCRIPTIONS[badge](count)}
          className={badge === "openTickets" ? "staff-ticket-count" : undefined}
        />
      ) : null}
    </Link>
  );
  return (
    <Hint label={navTabAction(item.to)?.hint} openOnTap={false}>
      {link}
    </Hint>
  );
}

/** One area's part of the menu: its name on top, then its groups. */
function AreaPanel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section id={id} aria-labelledby={headingId} className="staff-panel-section">
      <h2 id={headingId} className="staff-panel-title">
        <span aria-hidden="true" className="staff-panel-initial">
          {title.charAt(0)}
        </span>
        <span className="min-w-0 truncate">{title}</span>
      </h2>
      {children}
    </section>
  );
}

export interface StaffSidebarProps {
  user: SessionUser;
  adminMode: boolean;
  profileKind: ProfileKind;
  state: AppNavigationState;
}

interface SidebarContentProps extends StaffSidebarProps {
  area: SidebarArea;
  setArea: (area: SidebarArea) => void;
  onNavigate?: (() => void) | undefined;
  /** The logo on top of the rail; the phone sheet has it in its own header instead. */
  brand?: ReactNode;
}

function BusinessMenu({
  state,
  profileKind,
  onNavigate,
}: Pick<SidebarContentProps, "state" | "profileKind" | "onNavigate">) {
  const { navigation, counts, pathname } = state;
  const [pickedProfile, setPickedProfile] = useState({ current: profileKind, shown: profileKind });
  const shownKind = pickedProfile.current === profileKind ? pickedProfile.shown : profileKind;
  const shown = shownMenu(navigation, shownKind, pathname);
  return (
    <>
      <ProfileSwitch
        sections={navigation.profileSections}
        shownKind={shownKind}
        onChange={(kind) => setPickedProfile({ current: profileKind, shown: kind })}
      />
      <NavigationGroups
        items={businessItems(shown)}
        activeTo={shown.activeTo}
        counts={counts}
        profileSlug={shown.slug}
        onNavigate={onNavigate}
      />
    </>
  );
}

function needsAttention(items: readonly NavItem[], counts: BadgeCounts): boolean {
  return items.some((item) => item.badge !== undefined && counts[item.badge] > 0);
}

/** The rail's entries: a customer has only their business, the team may have their pages too. */
function railAreas({
  props,
  showsBusiness,
  teamItems,
}: {
  props: SidebarContentProps;
  showsBusiness: boolean;
  teamItems: readonly NavItem[];
}): RailArea[] {
  const { navigation, counts } = props.state;
  const business: RailArea = {
    area: "business",
    label: "Meu negócio",
    icon: props.profileKind === "supplier" ? "factory" : "store",
    needsAttention: needsAttention(navigation.profileItems, counts),
  };
  const administration: RailArea = {
    area: "administration",
    label: "Administração",
    icon: "shield",
    needsAttention: needsAttention(teamItems, counts),
  };
  return [...(showsBusiness ? [business] : []), ...(teamItems.length > 0 ? [administration] : [])];
}

/** Which parts show: the team's split comes from `staffMenuSections`, a customer has one. */
function visibleSections(props: SidebarContentProps): { business: boolean; team: boolean } {
  if (!isStaffRole(props.user.role)) return { business: true, team: false };
  return staffMenuSections({
    teamOnly: props.state.navigation.teamOnly,
    adminMode: props.adminMode,
    teamItemCount: props.state.navigation.teamItems.length,
  });
}

function SidebarNavigation(props: SidebarContentProps) {
  const { state, area, setArea, onNavigate, profileKind, brand = null } = props;
  const panelId = useId();
  const sections = visibleSections(props);
  const teamItems = sections.team ? groupTeamItems(state.navigation.teamItems) : [];
  const areas = railAreas({ props, showsBusiness: sections.business, teamItems });
  const activeArea = areas.some((item) => item.area === area) ? area : areas[0]?.area;
  const teamModeRole = isStaffRole(props.user.role) ? state.teamModeRole : null;
  return (
    <nav aria-label="Principal" className="staff-nav">
      <SidebarRail
        areas={areas}
        activeArea={activeArea ?? "business"}
        panelId={panelId}
        onSelect={setArea}
        brand={brand}
      />
      <div className="staff-panel">
        {onNavigate !== undefined && teamModeRole !== null ? (
          <TeamModeMenuEntry role={teamModeRole} onEnter={onNavigate} />
        ) : null}
        {activeArea === undefined ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            Nenhuma área liberada para a sua conta ainda. Fale com quem administra a equipe.
          </p>
        ) : null}
        {activeArea === "business" ? (
          <AreaPanel id={panelId} title={businessTitle(props)}>
            <BusinessMenu state={state} profileKind={profileKind} onNavigate={onNavigate} />
          </AreaPanel>
        ) : null}
        {activeArea === "administration" ? (
          <AreaPanel id={panelId} title="Administração">
            <NavigationGroups
              items={teamItems}
              activeTo={activeNavItemTo(teamItems, state.pathname)}
              counts={state.counts}
              onNavigate={onNavigate}
            />
          </AreaPanel>
        ) : null}
      </div>
    </nav>
  );
}

/** The team splits their menu in two, so it is named; a customer's names their profile. */
function businessTitle(props: SidebarContentProps): string {
  if (isStaffRole(props.user.role)) return "Meu negócio";
  return PROFILE_LABELS[props.profileKind];
}

function isTeamPath(pathname: string): boolean {
  return isActivePath(pathname, "/admin") || isActivePath(pathname, "/desenvolvedor");
}

function brandLinkProps(profileKind: ProfileKind) {
  const isSupplier = profileKind === "supplier";
  return {
    to: isSupplier ? "/fornecedor/painel" : "/dashboard",
    "aria-label": isSupplier ? "SellBridge, painel do fornecedor" : "SellBridge, visão geral",
  } as const;
}

/** The logo alone on top of the rail. */
function RailBrand({ profileKind }: { profileKind: ProfileKind }) {
  return (
    <Link {...brandLinkProps(profileKind)} className="staff-sidebar-brand staff-rail-brand">
      <BrandIcon className="size-9" />
    </Link>
  );
}

function SidebarBrand({
  profileKind,
  onNavigate,
}: {
  profileKind: ProfileKind;
  onNavigate?: () => void;
}) {
  return (
    <Link
      {...brandLinkProps(profileKind)}
      className="staff-sidebar-brand"
      onClick={(event) => {
        if (onNavigate !== undefined) chooseOnPlainClick(event, onNavigate);
      }}
    >
      <BrandIcon />
      <span className="text-lg font-semibold">SellBridge</span>
    </Link>
  );
}

function MobileSidebar({
  open,
  setOpen,
  sidebar,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  sidebar: SidebarContentProps;
}) {
  const { profileKind } = sidebar;
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return undefined;
    const desktop = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [open, setOpen]);
  return (
    <div className="staff-mobile-controls">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger aria-label="Abrir menu" className="staff-mobile-button">
          <SolarIcon name="menu" />
        </SheetTrigger>
        <SheetContent
          side="left"
          className="staff-sidebar staff-sidebar-mobile"
          showCloseButton={false}
          aria-describedby={undefined}
        >
          <header className="staff-sidebar-header">
            <SheetTitle className="sr-only">Navegação</SheetTitle>
            <SidebarBrand profileKind={profileKind} onNavigate={close} />
            <button
              type="button"
              aria-label="Fechar menu"
              className="staff-mobile-button"
              onClick={close}
            >
              <SolarIcon name="close" />
            </button>
          </header>
          <SidebarNavigation {...sidebar} onNavigate={close} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** The area picked in the rail, kept until the page or the area the route belongs to changes. */
interface AreaSelection {
  pathname: string;
  routeArea: SidebarArea;
  area: SidebarArea;
}

export function StaffSidebarLayout({
  children,
  setupReminder,
  ...props
}: StaffSidebarProps & { children: ReactNode; setupReminder: ReactNode }) {
  const { user, adminMode, profileKind, state } = props;
  const pathname = state.pathname;
  const [mobileOpen, setMobileOpen] = useState(false);
  const canOpenAdmin = adminMode && state.navigation.teamItems.length > 0;
  const routeArea: SidebarArea =
    canOpenAdmin && (state.navigation.teamOnly || isTeamPath(pathname))
      ? "administration"
      : "business";
  const [selection, setSelection] = useState<AreaSelection>({
    pathname,
    routeArea,
    area: routeArea,
  });
  const routeChanged = selection.pathname !== pathname || selection.routeArea !== routeArea;
  if (routeChanged) setSelection({ pathname, routeArea, area: routeArea });
  if (selection.pathname !== pathname && mobileOpen) setMobileOpen(false);
  const sidebar = {
    ...props,
    area: canOpenAdmin && !routeChanged ? selection.area : routeArea,
    setArea: (area: SidebarArea) => setSelection({ pathname, routeArea, area }),
  };
  return (
    <div className="staff-workspace">
      <aside
        aria-label="Menu lateral"
        className="staff-sidebar staff-sidebar-desktop"
        data-print-hidden
      >
        <SidebarNavigation {...sidebar} brand={<RailBrand profileKind={profileKind} />} />
      </aside>
      <div
        className="staff-main-panel min-w-0"
        data-scroll-restoration-id="staff-main-panel"
        data-support-workspace
      >
        <DashboardSetupProvider>
          <TopNav
            user={user}
            adminMode={adminMode}
            profileKind={profileKind}
            state={state}
            setupReminder={setupReminder}
            staffMobileMenu={
              <MobileSidebar open={mobileOpen} setOpen={setMobileOpen} sidebar={sidebar} />
            }
          />
          {children}
        </DashboardSetupProvider>
      </div>
    </div>
  );
}

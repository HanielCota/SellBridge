import { isStaffRole } from "@sellbridge/shared/staff-access";
import { CloseIcon, HamburgerMenuIcon } from "@/components/icons/solar";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Icon } from "@/components/icons/icon";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { TeamModeMenuEntry } from "../team-mode-entry";
import { TopNav } from "../top-nav";
import { sidebarMenu, type SidebarAccount } from "./sidebar-areas";
import { PageBreadcrumb } from "./breadcrumb";
import { SidebarMenuList } from "./sidebar-menu";
import { AreaRail } from "./area-rail";

/** Matches the `lg` breakpoint, where the sidebar stops being a drawer. */
const DESKTOP_MEDIA_QUERY = "(min-width: 64rem)";

function DesktopSidebar({ account }: { account: SidebarAccount }) {
  const menu = sidebarMenu(account);
  return (
    <aside id="app-sidebar" aria-label="Menu lateral" className="app-sidebar" data-print-hidden>
      <AreaRail
        account={account}
        areas={menu.areas}
        current={menu.current}
        footPage={menu.footPage}
      />
      <div className="sidebar-panel">
        <div className="sidebar-panel-top">
          <h2 className="sidebar-panel-title">{menu.current?.label ?? "Minha conta"}</h2>
        </div>
        <nav aria-label="Principal" className="sidebar-body">
          <SidebarMenuList menu={menu} counts={account.state.counts} />
        </nav>
      </div>
    </aside>
  );
}

function useCloseOnDesktop(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) return undefined;
    const desktop = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [open, setOpen]);
}

/** The phone sheet's panel title, with the button that closes the sheet beside it. */
function DrawerPanelTop({
  title,
  closeButtonRef,
  onClose,
}: {
  title: string;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  return (
    <div className="sidebar-panel-top">
      <h2 className="sidebar-panel-title">{title}</h2>
      <button
        ref={closeButtonRef}
        type="button"
        aria-label="Fechar menu"
        className="sidebar-icon-button"
        onClick={onClose}
      >
        <Icon icon={CloseIcon} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Below `lg`: the same sidebar slides in from the side and closes after a pick. */
function MobileDrawer({
  account,
  open,
  setOpen,
}: {
  account: SidebarAccount;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const close = () => setOpen(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useCloseOnDesktop(open, setOpen);
  const menu = sidebarMenu(account);
  const teamModeRole = isStaffRole(account.user.role) ? account.state.teamModeRole : null;
  return (
    <div className="staff-mobile-controls">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger aria-label="Abrir menu" className="staff-mobile-button">
          <Icon icon={HamburgerMenuIcon} aria-hidden="true" />
        </SheetTrigger>
        <SheetContent
          side="left"
          className="app-sidebar app-sidebar-drawer"
          showCloseButton={false}
          aria-describedby={undefined}
          // Radix skips links when it picks the first focus, which lands on the account button at
          // the sheet's foot; start at the top instead, on the button that closes it.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeButtonRef.current?.focus();
          }}
        >
          <SheetTitle className="sr-only">Navegação</SheetTitle>
          <AreaRail
            account={account}
            areas={menu.areas}
            current={menu.current}
            footPage={menu.footPage}
            onNavigate={close}
          />
          <div className="sidebar-panel">
            <DrawerPanelTop
              title={menu.current?.label ?? "Minha conta"}
              closeButtonRef={closeButtonRef}
              onClose={close}
            />
            <nav aria-label="Principal" className="sidebar-body">
              {teamModeRole === null ? null : (
                <TeamModeMenuEntry role={teamModeRole} onEnter={close} />
              )}
              <SidebarMenuList menu={menu} counts={account.state.counts} onNavigate={close} />
            </nav>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** The app's frame: the sidebar beside the page, the header and the page itself. */
export function AppShell({ children, ...account }: SidebarAccount & { children: ReactNode }) {
  const pathname = account.state.pathname;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  if (openedAt !== pathname) {
    setOpenedAt(pathname);
    if (drawerOpen) setDrawerOpen(false);
  }
  return (
    <div className="staff-workspace">
      <DesktopSidebar account={account} />
      <div
        className="staff-main-panel min-w-0"
        data-scroll-restoration-id="staff-main-panel"
        data-support-workspace
      >
        <TopNav
          user={account.user}
          adminMode={account.adminMode}
          profileKind={account.profileKind}
          state={account.state}
          breadcrumb={<PageBreadcrumb account={account} />}
          staffMobileMenu={
            <MobileDrawer account={account} open={drawerOpen} setOpen={setDrawerOpen} />
          }
        />
        {children}
      </div>
    </div>
  );
}

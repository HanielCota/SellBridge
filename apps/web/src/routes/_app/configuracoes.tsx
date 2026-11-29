import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { UserAvatar } from "@/components/layout/user-avatar";
import { AccountDataSection } from "@/components/profile/account-data-section";
import { NotificationPreferences } from "@/components/profile/notification-preferences";
import { PasswordSection } from "@/components/profile/password-form";
import { SessionsList } from "@/components/profile/sessions-list";
import { SECTION_LABELS, SettingsNav } from "@/components/settings/settings-nav";
import { ThemeChoice } from "@/components/settings/theme-choice";
import { Button } from "@/components/ui/button";
import {
  openSettingsSection,
  settingsSearchSchema,
  visibleSettingsSections,
  type SettingsSection,
} from "@/features/settings/settings-sections";

export const Route = createFileRoute("/_app/configuracoes")({
  validateSearch: settingsSearchSchema,
  head: () => ({ meta: [{ title: "Configurações | SellBridge" }] }),
  component: SettingsPage,
});

/** Who is signed in, with the way to the profile page, where photo and name are changed. */
function AccountCard({ context }: { context: SectionContext }) {
  return (
    <section
      aria-labelledby="settings-account-title"
      className="surface-card flex flex-wrap items-center gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <UserAvatar name={context.name} image={context.image} className="size-12" />
      <div className="min-w-0 flex-1">
        <h2 id="settings-account-title" className="section-title wrap-anywhere">
          {context.name}
        </h2>
        <p className="truncate text-sm text-muted-foreground">
          <bdi dir="ltr">{context.email}</bdi>
        </p>
      </div>
      <Button asChild variant="secondary">
        <Link to="/perfil">Editar perfil</Link>
      </Button>
    </section>
  );
}

/** While support uses a customer's account, the owner's password, devices and data stay hidden. */
function HiddenWhileImpersonating() {
  return (
    <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">
      Senha, aparelhos conectados e seus dados ficam ocultos enquanto você usa o app como este
      cliente.
    </p>
  );
}

interface SectionContext {
  name: string;
  email: string;
  image: string | null;
  isSupplier: boolean;
  isImpersonating: boolean;
}

function GeneralSection({ context }: { context: SectionContext }) {
  return (
    <>
      <AccountCard context={context} />
      <SectionCard title="Aparência" description="O tema vale para este navegador.">
        <ThemeChoice />
      </SectionCard>
      <a
        href="/third-party-notices.txt"
        className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        Créditos e licenças de terceiros
      </a>
    </>
  );
}

/** A supplier only gets support notices here; new orders reach them by e-mail. */
function NotificationsSection({ context }: { context: SectionContext }) {
  return (
    <SectionCard
      title="Notificações"
      description="Escolha onde receber cada aviso: no sino ou por e-mail."
    >
      <NotificationPreferences />
      {context.isSupplier ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Pedidos novos chegam por e-mail, no endereço de pedidos da sua marca.
        </p>
      ) : null}
    </SectionCard>
  );
}

function SecuritySection({ context }: { context: SectionContext }) {
  if (context.isImpersonating) return <HiddenWhileImpersonating />;
  return (
    <>
      <SectionCard
        title="Senha"
        description="Use uma senha longa que você não usa em outros sites."
      >
        <PasswordSection />
      </SectionCard>
      <SectionCard
        title="Aparelhos conectados"
        description="Onde sua conta está aberta. Desconecte o que você não reconhecer."
      >
        <SessionsList />
      </SectionCard>
    </>
  );
}

function PrivacySection({ context }: { context: SectionContext }) {
  if (context.isImpersonating) return <HiddenWhileImpersonating />;
  return (
    <SectionCard
      title="Seus dados"
      description="Baixe ou exclua o que o SellBridge guarda sobre você (LGPD)."
    >
      <AccountDataSection profileKind={context.isSupplier ? "supplier" : "seller"} />
    </SectionCard>
  );
}

const SECTION_CONTENT: Readonly<
  Record<SettingsSection, (props: { context: SectionContext }) => ReactNode>
> = {
  geral: GeneralSection,
  notificacoes: NotificationsSection,
  seguranca: SecuritySection,
  privacidade: PrivacySection,
};

/**
 * How the app behaves for you, one section at a time: the menu picks it, so nothing needs a long
 * scroll to reach.
 */
function SettingsPage() {
  const { session } = Route.useRouteContext();
  const { secao } = Route.useSearch();
  const sections = visibleSettingsSections({ teamOnly: session.teamOnly });
  const open = openSettingsSection(secao, sections);
  const Content = SECTION_CONTENT[open];
  const context: SectionContext = {
    name: session.user.name,
    email: session.user.email,
    image: session.user.image,
    isSupplier: session.profileKind === "supplier",
    isImpersonating: session.impersonatedBy !== null,
  };
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader title="Configurações" />
      <div className="settings-layout">
        <SettingsNav sections={sections} open={open} />
        <section aria-label={SECTION_LABELS[open].label} className="settings-content">
          <Content context={context} />
        </section>
      </div>
    </div>
  );
}

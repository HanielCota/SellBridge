import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { SectionCard } from "@/components/layout/section-card";
import { accountLabel } from "@/features/auth/account-label";
import { AvatarEditor } from "@/components/profile/avatar-editor";
import { ProfileNameForm } from "@/components/profile/profile-name-form";
import { UnconfirmedEmailCard } from "@/components/profile/unconfirmed-email-card";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_app/perfil")({
  head: () => ({ meta: [{ title: "Meu perfil | SellBridge" }] }),
  component: ProfilePage,
});

const memberSince = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  // Fixed zone so the server render and the browser agree on the month.
  timeZone: BRAZIL_TIME_ZONE,
});

interface ProfileHeaderProps {
  name: string;
  email: string;
  /** "Revendedor", "Fornecedor" or the team role (`accountLabel`). */
  label: string;
  createdAt: string;
}

function ProfileHeader({ name, email, label, createdAt }: ProfileHeaderProps) {
  return (
    <div className="min-w-0 space-y-1.5 text-center sm:text-left">
      <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
        <h1 className="page-title truncate">{name}</h1>
        <Badge variant="secondary">{label}</Badge>
      </div>
      <p className="truncate text-sm text-muted-foreground">{email}</p>
      <p className="text-footnote text-muted-foreground">
        Membro desde {memberSince.format(new Date(createdAt))}
      </p>
    </div>
  );
}

function ProfilePage() {
  const { session } = Route.useRouteContext();
  const { user } = session;
  return (
    // Starts at the page edge like every other page, instead of a column centered on its own.
    <div className="w-full max-w-2xl space-y-8">
      <section className="surface-card rounded-3xl bg-card p-5 sm:p-6">
        <AvatarEditor name={user.name} image={user.image}>
          <ProfileHeader
            name={user.name}
            email={user.email}
            label={accountLabel(user.role, session.profileKind)}
            createdAt={user.createdAt}
          />
        </AvatarEditor>
      </section>

      {user.emailVerified ? null : <UnconfirmedEmailCard email={user.email} />}

      <SectionCard title="Dados pessoais" description="Como você aparece no app.">
        {/* Keyed by name so the field resets when the saved value changes elsewhere. */}
        <ProfileNameForm key={user.name} name={user.name} email={user.email} />
      </SectionCard>

      <section className="surface-card rounded-3xl bg-card p-5 sm:p-6">
        <Link to="/configuracoes" className="settings-link-row">
          <span className="settings-link-row-text">
            <span className="settings-link-row-title">Configurações</span>
            <span className="settings-link-row-hint">
              Tema, notificações, senha, aparelhos conectados e seus dados
            </span>
          </span>
          <Icon icon={AltArrowRightIcon} aria-hidden="true" className="settings-link-row-arrow" />
        </Link>
      </section>
    </div>
  );
}

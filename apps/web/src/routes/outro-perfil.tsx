import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthPageHeader } from "@/components/auth/auth-page";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { getAppSession } from "@/features/auth/session.functions";

/**
 * Where a link to a profile outside the account lands (a link copied by someone else, or a
 * profile the user lost access to): an explanation and the way back, never an error page.
 */
export const Route = createFileRoute("/outro-perfil")({
  beforeLoad: async ({ location }) => {
    const session = await getAppSession();
    if (!session) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
  },
  head: () => ({ meta: [{ title: "Outro perfil | SellBridge" }] }),
  component: OtherProfilePage,
});

function OtherProfilePage() {
  return (
    <AuthShell>
      <div className="space-y-8">
        <AuthPageHeader
          title="Este link é de outro perfil"
          description="Ele abre um perfil que não está na sua conta."
        />
        {/* A full page load, so nothing from the link's profile stays in this tab. */}
        <Button asChild size="lg" className="w-full">
          <a href="/dashboard">Ir para o meu perfil</a>
        </Button>
      </div>
    </AuthShell>
  );
}

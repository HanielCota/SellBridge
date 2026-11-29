import { ShieldCheckIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useNavigate } from "@tanstack/react-router";
import { Hint } from "@/components/ui/hint";
import { teamEntryPage } from "@/features/auth/team-entry-page";
import { useTeamModeSwitch } from "@/features/auth/use-team-mode-switch";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

function useEnterTeamMode(role: string) {
  const navigate = useNavigate();
  const { name, switchTeamMode } = useTeamModeSwitch(role);

  async function enter(): Promise<void> {
    const switched = await switchTeamMode(true);
    if (!switched) {
      return;
    }
    try {
      await navigate({ to: teamEntryPage(role) });
    } catch (error) {
      // The mode is on, so the team tabs are there; only the page could not open.
      toast.error(`Não foi possível abrir a área da equipe: ${errorMessage(error)}`);
    }
  }

  return { name, enter, leave: async () => await switchTeamMode(false) };
}

/**
 * The team mode's switch, beside the bell: before it, the tools sat behind a switch inside the
 * account menu. Off, it turns the mode on and opens the team's area; on, it reads as pressed
 * and turns the mode off (a team page then goes back to the seller's home).
 */
export function TeamModeButton({ role, active }: { role: string; active: boolean }) {
  const { name, enter, leave } = useEnterTeamMode(role);
  return (
    <Hint
      label={
        active ? "Desligar o modo e voltar ao painel" : "Ligar o modo e abrir a área da equipe"
      }
      openOnTap={false}
    >
      <Button
        variant="secondary"
        size="icon"
        aria-label={name}
        aria-pressed={active}
        onClick={() => void (active ? leave() : enter())}
        // Pressed reads as a chosen option (the selected color), not as a second green action.
        className="aria-pressed:bg-selected aria-pressed:text-selected-foreground aria-pressed:hover:bg-selected min-[1366px]:w-auto min-[1366px]:px-4 min-[1366px]:pl-3.5"
      >
        <Icon icon={ShieldCheckIcon} className="size-5" aria-hidden="true" />
        {/* Beside the support button the word squeezes the tab capsule below 1366px (measured at
            1280px: "Financeiro" was cut), so up to there the shield stands alone. */}
        <span className="hidden min-[1366px]:inline" aria-hidden="true">
          {name}
        </span>
      </Button>
    </Hint>
  );
}

/** First row of the phone menu: a gray button, so it never reads as the open menu item. */
export function TeamModeMenuEntry({ role, onEnter }: { role: string; onEnter: () => void }) {
  const { name, enter } = useEnterTeamMode(role);
  return (
    <Button
      variant="secondary"
      className="mb-2 w-full justify-start"
      onClick={() => {
        onEnter();
        void enter();
      }}
    >
      <Icon icon={ShieldCheckIcon} className="size-5" aria-hidden="true" />
      {name}
    </Button>
  );
}

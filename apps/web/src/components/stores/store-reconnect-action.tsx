import { PlugCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { STORES_LOCKED_REASON, useStoresLocked } from "@/components/stores/stores-lock";
import { Button } from "@/components/ui/button";
import { DisabledHint } from "@/components/ui/hint";
import { useTabProfileLink } from "@/lib/tab-profile";

/**
 * The one step that brings a store back. The OAuth start is opened by the browser itself, so its
 * URL names the tab's profile.
 */
export function ReconnectAction({
  marketplace,
  storeName,
}: {
  marketplace: string;
  storeName: string;
}) {
  const locked = useStoresLocked();
  const withProfile = useTabProfileLink();
  if (locked) {
    return (
      <DisabledHint reason={STORES_LOCKED_REASON}>
        <Button size="sm" disabled className="shrink-0">
          <Icon icon={PlugCircleIcon} weight="bold" aria-hidden="true" />
          Reconectar
        </Button>
      </DisabledHint>
    );
  }
  return (
    <Button asChild size="sm" className="shrink-0">
      <a
        href={withProfile(`/api/oauth/${marketplace}/start?reconectar=1`)}
        aria-label={`Reconectar ${storeName}`}
      >
        <Icon icon={PlugCircleIcon} weight="bold" aria-hidden="true" />
        Reconectar
      </a>
    </Button>
  );
}

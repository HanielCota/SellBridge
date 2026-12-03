import { PlugCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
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
  const withProfile = useTabProfileLink();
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

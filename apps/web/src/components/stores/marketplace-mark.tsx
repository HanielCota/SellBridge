import { Store01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { MARKETPLACE_COLORS } from "./marketplace-colors";
import { SHOPEE_PATH, TIKTOK_PATH } from "./marketplace-logo-paths";

/** Mercado Livre's emblem, the handshake in its oval; the wordmark is unreadable at tile size. */
function MercadoLivreLogo() {
  return (
    <img
      src="/marketplaces/mercado-livre.png"
      alt=""
      width={169}
      height={120}
      draggable={false}
      className="h-auto w-[80%]"
    />
  );
}

function ShopeeLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-[52%]" aria-hidden="true">
      <path d={SHOPEE_PATH} fill="#ffffff" />
    </svg>
  );
}

/** TikTok's note with its cyan and red offsets, like the original mark. */
function TikTokLogo() {
  return (
    <svg viewBox="-1 -1 26 26" className="size-[54%]" aria-hidden="true">
      <path d={TIKTOK_PATH} fill="#25f4ee" transform="translate(-0.7,-0.7)" />
      <path d={TIKTOK_PATH} fill="#fe2c55" transform="translate(0.7,0.7)" />
      <path d={TIKTOK_PATH} fill="#ffffff" />
    </svg>
  );
}

const MARKS: Record<string, { logo: ReactNode; className: string | undefined }> = {
  mercado_livre: { logo: <MercadoLivreLogo />, className: MARKETPLACE_COLORS.mercado_livre?.tile },
  shopee: { logo: <ShopeeLogo />, className: MARKETPLACE_COLORS.shopee?.tile },
  tiktok_shop: { logo: <TikTokLogo />, className: MARKETPLACE_COLORS.tiktok_shop?.tile },
};

/** The marketplace's logo on its brand color, so stores are told apart at a glance. */
export function MarketplaceMark({
  marketplace,
  className,
}: {
  marketplace: string;
  className?: string;
}) {
  const mark = MARKS[marketplace];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl",
        mark?.className ?? "bg-brand/15 text-brand-text",
        className,
      )}
    >
      {mark ? mark.logo : <Icon icon={Store01Icon} className="size-[45%]" />}
    </span>
  );
}

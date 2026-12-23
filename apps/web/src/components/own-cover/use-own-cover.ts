import { useState } from "react";
import type { SentCover } from "@/features/own-cover/send-own-cover";
import { useOwnCoverPicker } from "./use-own-cover-picker";

const LABELS = { send: "Usar esta foto", sending: "Enviando..." };

/**
 * The reseller's own cover on the publish screen. The AI one stays the default; once she sends a
 * photo she can go back and forth between the two.
 *
 * @param onChange - Told the stored file to publish with, or null for the AI cover.
 */
export function useOwnCover(productId: string, onChange: (fileName: string | null) => void) {
  const [cover, setCover] = useState<SentCover | null>(null);
  const [inUse, setInUse] = useState(false);

  function choose(next: SentCover | null) {
    setInUse(next !== null);
    onChange(next?.fileName ?? null);
  }

  const picker = useOwnCoverPicker({
    productId,
    labels: LABELS,
    onSent: (sent) => {
      setCover(sent);
      choose(sent);
    },
  });

  return {
    picker,
    /** Where to show the photo from, null while the AI cover is the one in use. */
    source: inUse ? (cover?.src ?? null) : null,
    wasSent: cover !== null,
    chooseOwn: () => choose(cover),
    chooseAi: () => choose(null),
  };
}

export type OwnCover = ReturnType<typeof useOwnCover>;

import { useState } from "react";

/** Keep the editor mounted when its newly stored id becomes part of the address. */
export function useDraftFormId(savedId: string | undefined): string {
  const [draft, setDraft] = useState(() => ({ savedId, id: savedId ?? crypto.randomUUID() }));
  if (draft.savedId === savedId) return draft.id;

  const id = savedId ?? crypto.randomUUID();
  setDraft({ savedId, id });
  return id;
}

/**
 * What the floating progress button says (Guilherme, 07/12/2026: "um botão flutuante rodando com
 * progresso"). Every batch still going out counts in one round, so overlapping batches share one
 * counter.
 */

export interface PublishActivityCounts {
  going: number;
  waitingForCover: number;
  published: number;
  failed: number;
}

export type PublishActivityKind = "publishing" | "waiting" | "done" | "needs-attention";

export interface PublishActivityRow {
  key: "published" | "going" | "waiting" | "failed";
  label: string;
  count: number;
}

export interface VisiblePublishActivity {
  kind: PublishActivityKind;
  label: string;
  done: number;
  total: number;
  /** The heading of the detail that opens on click. */
  heading: string;
  note: string | null;
  rows: PublishActivityRow[];
  action: { label: string; onlyErrors: boolean };
}

export type PublishActivityView = { kind: "hidden" } | VisiblePublishActivity;

const POLL_WHILE_PUBLISHING_IN_MS = 3000;
const POLL_WHILE_WAITING_IN_MS = 30_000;
const POLL_WHILE_IDLE_IN_MS = 60_000;

function plural(count: number, one: string, other: string): string {
  return `${count} ${count === 1 ? one : other}`;
}

function needYouText(failed: number): string {
  return failed === 1 ? "1 precisa de você" : `${failed} precisam de você`;
}

function rowsOf(counts: PublishActivityCounts): PublishActivityRow[] {
  const rows: PublishActivityRow[] = [
    { key: "published", label: "No ar", count: counts.published },
    { key: "going", label: "Publicando", count: counts.going },
    { key: "waiting", label: "Esperando a foto da capa", count: counts.waitingForCover },
    { key: "failed", label: "Com erro", count: counts.failed },
  ];
  return rows.filter((row) => row.count > 0);
}

function finishedLabel(counts: PublishActivityCounts): string {
  if (counts.failed === 0) {
    return plural(counts.published, "publicado", "publicados");
  }
  if (counts.published === 0) {
    return needYouText(counts.failed);
  }
  return `${plural(counts.published, "publicado", "publicados")} · ${needYouText(counts.failed)}`;
}

function inProgressView(
  counts: PublishActivityCounts,
  done: number,
  total: number,
): VisiblePublishActivity {
  const rows = rowsOf(counts);
  const action = { label: "Ver publicações", onlyErrors: false };
  if (counts.going > 0) {
    return {
      kind: "publishing",
      label: `Publicando ${done} de ${total}`,
      done,
      total,
      heading: "Publicando seus anúncios",
      note: "Pode fechar esta página: a publicação continua.",
      rows,
      action,
    };
  }
  return {
    kind: "waiting",
    label: `Esperando a foto da capa · ${done} de ${total}`,
    done,
    total,
    heading: "Esperando a foto da capa",
    note: "Os anúncios vão ao ar sozinhos assim que a foto ficar pronta.",
    rows,
    action,
  };
}

/** The button's state for the round; hidden when the round holds nothing. */
export function publishActivityView(counts: PublishActivityCounts): PublishActivityView {
  const inProgress = counts.going + counts.waitingForCover;
  const done = counts.published + counts.failed;
  const total = inProgress + done;
  if (total === 0) {
    return { kind: "hidden" };
  }
  if (inProgress > 0) {
    return inProgressView(counts, done, total);
  }
  const rows = rowsOf(counts);
  if (counts.failed > 0) {
    return {
      kind: "needs-attention",
      label: finishedLabel(counts),
      done,
      total,
      heading:
        counts.failed === 1
          ? "1 anúncio precisa de você"
          : `${counts.failed} anúncios precisam de você`,
      note: null,
      rows,
      action: {
        label: counts.failed === 1 ? "Ver o anúncio com erro" : `Ver os ${counts.failed} com erro`,
        onlyErrors: true,
      },
    };
  }
  return {
    kind: "done",
    label: finishedLabel(counts),
    done,
    total,
    heading: "Tudo publicado",
    note: null,
    rows,
    action: { label: "Ver publicações", onlyErrors: false },
  };
}

/** What screen readers hear: once per state, never on every number. */
export function publishActivityAnnouncement(view: PublishActivityView): string {
  if (view.kind === "hidden") {
    return "";
  }
  if (view.kind === "publishing") {
    return "Publicação em andamento.";
  }
  if (view.kind === "waiting") {
    return "Publicação esperando a foto da capa.";
  }
  return `Publicação concluída: ${view.label}.`;
}

/** Fast while listings go out, slow while they only wait for the cover, slowest when idle. */
export function publishActivityPollInMs(counts: PublishActivityCounts | undefined): number {
  if (counts === undefined) {
    return POLL_WHILE_IDLE_IN_MS;
  }
  if (counts.going > 0) {
    return POLL_WHILE_PUBLISHING_IN_MS;
  }
  if (counts.waitingForCover > 0) {
    return POLL_WHILE_WAITING_IN_MS;
  }
  return POLL_WHILE_IDLE_IN_MS;
}

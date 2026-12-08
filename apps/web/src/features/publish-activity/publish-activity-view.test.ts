import { describe, expect, it } from "vitest";
import {
  publishActivityAnnouncement,
  publishActivityPollInMs,
  publishActivityView,
} from "./publish-activity-view";

const NOTHING = { going: 0, waitingForCover: 0, published: 0, failed: 0 };

describe("publishActivityView", () => {
  it("hides the button when the round holds nothing", () => {
    expect(publishActivityView(NOTHING)).toEqual({ kind: "hidden" });
  });

  it("counts the finished listings out of the whole round while publishing", () => {
    const view = publishActivityView({ ...NOTHING, going: 9, published: 3 });

    expect(view).toMatchObject({
      kind: "publishing",
      label: "Publicando 3 de 12",
      done: 3,
      total: 12,
    });
  });

  it("adds overlapping batches into one counter", () => {
    const firstBatch = { going: 4, published: 8 };
    const secondBatch = { going: 5 };

    const view = publishActivityView({
      ...NOTHING,
      going: firstBatch.going + secondBatch.going,
      published: firstBatch.published,
    });

    expect(view).toMatchObject({ label: "Publicando 8 de 17" });
  });

  it("says it waits for the cover when nothing else is going out", () => {
    const view = publishActivityView({ ...NOTHING, waitingForCover: 9, published: 3 });

    expect(view).toMatchObject({
      kind: "waiting",
      label: "Esperando a foto da capa · 3 de 12",
      note: "Os anúncios vão ao ar sozinhos assim que a foto ficar pronta.",
    });
  });

  it("keeps saying publishing while some listings still go out beside the waiting ones", () => {
    const view = publishActivityView({ ...NOTHING, going: 1, waitingForCover: 2 });

    expect(view).toMatchObject({ kind: "publishing", label: "Publicando 0 de 3" });
  });

  it("never names the AI service or its credit", () => {
    const view = publishActivityView({ ...NOTHING, waitingForCover: 2 });
    const text = JSON.stringify(view).toLowerCase();

    expect(text).not.toMatch(/crédito|credito|openai|gemini|modelo|\bia\b/);
  });

  it("says how many went live when everything did", () => {
    expect(publishActivityView({ ...NOTHING, published: 12 })).toMatchObject({
      kind: "done",
      label: "12 publicados",
    });
    expect(publishActivityView({ ...NOTHING, published: 1 })).toMatchObject({
      label: "1 publicado",
    });
  });

  it("says how many need the reseller and links only the failed ones", () => {
    const view = publishActivityView({ ...NOTHING, published: 10, failed: 2 });

    expect(view).toMatchObject({
      kind: "needs-attention",
      label: "10 publicados · 2 precisam de você",
      action: { label: "Ver os 2 com erro", onlyErrors: true },
    });
  });

  it("uses the singular for one failure and drops the live count when none went", () => {
    expect(publishActivityView({ ...NOTHING, failed: 1 })).toMatchObject({
      label: "1 precisa de você",
      heading: "1 anúncio precisa de você",
    });
  });

  it("lists only the counts that are above zero in the detail", () => {
    const view = publishActivityView({ ...NOTHING, going: 2, published: 1 });

    expect(view.kind === "hidden" ? [] : view.rows.map((row) => row.key)).toEqual([
      "published",
      "going",
    ]);
  });
});

describe("publishActivityAnnouncement", () => {
  it("announces the state, not every new number", () => {
    const early = publishActivityView({ ...NOTHING, going: 9, published: 3 });
    const later = publishActivityView({ ...NOTHING, going: 2, published: 10 });

    expect(publishActivityAnnouncement(early)).toBe(publishActivityAnnouncement(later));
  });

  it("announces the result once the round ends", () => {
    const view = publishActivityView({ ...NOTHING, published: 10, failed: 2 });

    expect(publishActivityAnnouncement(view)).toBe(
      "Publicação concluída: 10 publicados · 2 precisam de você.",
    );
  });
});

describe("publishActivityPollInMs", () => {
  it("asks often while listings go out and rarely while they only wait for the cover", () => {
    const publishing = publishActivityPollInMs({ ...NOTHING, going: 1 });
    const waiting = publishActivityPollInMs({ ...NOTHING, waitingForCover: 1 });
    const idle = publishActivityPollInMs(NOTHING);

    expect(publishing).toBe(3000);
    expect(waiting).toBe(30_000);
    expect(idle).toBe(60_000);
  });
});

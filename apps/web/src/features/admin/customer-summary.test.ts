import { describe, expect, it } from "vitest";
import { rankingNotice } from "./customer-summary";

describe("rankingNotice", () => {
  it("says nothing when the ranking holds every account", () => {
    expect(rankingNotice({ rankingLimit: null })).toBeUndefined();
  });

  // Regression: past 5,000 accounts the list was cut to the newest ones without a word.
  it("says when the ranking only holds the newest accounts", () => {
    expect(rankingNotice({ rankingLimit: 5000 })).toBe(
      "Mostrando só as 5.000 contas mais recentes; busque pelo nome ou e-mail para achar as outras.",
    );
  });
});

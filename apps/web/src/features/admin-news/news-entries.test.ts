import { describe, expect, test } from "vitest";
import {
  describeNewsDay,
  formatNewsDay,
  filterNewsByAudience,
  groupNewsByDay,
  type NewsEntry,
  parseNewsFilter,
  todayInSaoPaulo,
  InvalidNewsEntryError,
  MAX_NEWS_TEXT_LENGTH,
  parseNewsEntries,
} from "./news-entries";
import { readNewsEntries } from "./news-files.server";

describe("parseNewsEntries", () => {
  test("returns entries newest first", () => {
    const files = {
      "./entries/2026-12-01-old.json": { date: "2026-12-01", text: "Antiga." },
      "./entries/2026-12-16-new.json": { date: "2026-12-16", text: "Nova." },
      "./entries/2026-12-08-middle.json": { date: "2026-12-08", text: "Do meio." },
    };

    const entries = parseNewsEntries(files);

    expect(entries.map((entry) => entry.date)).toEqual(["2026-12-16", "2026-12-08", "2026-12-01"]);
  });

  test("orders entries of the same day by file name, newest name first", () => {
    const files = {
      "./entries/2026-12-16-a.json": { date: "2026-12-16", text: "A." },
      "./entries/2026-12-16-b.json": { date: "2026-12-16", text: "B." },
    };

    const entries = parseNewsEntries(files);

    expect(entries.map((entry) => entry.text)).toEqual(["B.", "A."]);
  });

  test("trims the text", () => {
    const files = { "./entries/x.json": { date: "2026-12-16", text: "  Nova aba.  " } };

    const [entry] = parseNewsEntries(files);

    expect(entry?.text).toBe("Nova aba.");
  });

  test("returns an empty list when there are no files", () => {
    expect(parseNewsEntries({})).toEqual([]);
  });

  test.each([
    ["an empty text", { date: "2026-12-16", text: "   " }],
    ["a text over the limit", { date: "2026-12-16", text: "a".repeat(MAX_NEWS_TEXT_LENGTH + 1) }],
    ["a day in another format", { date: "16/12/2026", text: "Nova aba." }],
    ["a day that does not exist", { date: "2026-02-30", text: "Nova aba." }],
    ["a missing date", { text: "Nova aba." }],
    ["an unknown field", { date: "2026-12-16", text: "Nova aba.", pr: 643 }],
    ["something that is not an object", "Nova aba."],
  ])("throws InvalidNewsEntryError naming the file for %s", (_case, content) => {
    const files = { "./entries/broken.json": content };

    expect(() => parseNewsEntries(files)).toThrow(InvalidNewsEntryError);
    expect(() => parseNewsEntries(files)).toThrow(/broken\.json/);
  });
});

describe("groupNewsByDay", () => {
  test("keeps one block per day in the given order", () => {
    const entries: NewsEntry[] = [
      { date: "2026-12-16", audience: "team", text: "B." },
      { date: "2026-12-16", audience: "all", text: "A." },
      { date: "2026-12-08", audience: "reseller", text: "C." },
    ];

    const days = groupNewsByDay(entries);

    expect(days.map((day) => [day.date, day.entries.length])).toEqual([
      ["2026-12-16", 2],
      ["2026-12-08", 1],
    ]);
  });
});

describe("filterNewsByAudience", () => {
  const entries: NewsEntry[] = [
    { date: "2026-12-17", audience: "reseller", text: "R." },
    { date: "2026-12-17", audience: "supplier", text: "F." },
    { date: "2026-12-16", audience: "all", text: "T." },
    { date: "2026-12-15", audience: "team", text: "E." },
  ];

  test("keeps everything when there is no filter", () => {
    expect(filterNewsByAudience(entries, undefined)).toHaveLength(4);
  });

  test("keeps the chosen audience and the changes for everyone", () => {
    expect(filterNewsByAudience(entries, "reseller").map((entry) => entry.text)).toEqual([
      "R.",
      "T.",
    ]);
  });

  test("counts per day only what the filter keeps and drops empty days", () => {
    const days = groupNewsByDay(filterNewsByAudience(entries, "team"));

    expect(days.map((day) => [day.date, day.entries.length])).toEqual([
      ["2026-12-16", 1],
      ["2026-12-15", 1],
    ]);
  });

  test("returns no days when nothing matches", () => {
    const onlyReseller = entries.filter((entry) => entry.audience === "reseller");

    expect(groupNewsByDay(filterNewsByAudience(onlyReseller, "supplier"))).toEqual([]);
  });
});

describe("parseNewsFilter", () => {
  test("keeps a known audience and drops anything else", () => {
    expect(parseNewsFilter("team")).toBe("team");
    expect(parseNewsFilter("all")).toBeUndefined();
    expect(parseNewsFilter(["team"])).toBeUndefined();
    expect(parseNewsFilter(undefined)).toBeUndefined();
  });
});

describe("newsEntrySchema", () => {
  test("defaults the audience to everyone when the file leaves it out", () => {
    const [entry] = parseNewsEntries({ "./entries/x.json": { date: "2026-12-16", text: "Nova." } });

    expect(entry?.audience).toBe("all");
  });

  test("rejects an audience that does not exist", () => {
    const files = { "./entries/x.json": { date: "2026-12-16", audience: "admin", text: "Nova." } };

    expect(() => parseNewsEntries(files)).toThrow(InvalidNewsEntryError);
  });
});

describe("formatNewsDay", () => {
  test("writes the entry's own day, with no time zone shift", () => {
    expect(formatNewsDay("2026-12-01")).toBe("1 de dezembro de 2026");
  });
});

describe("the repository's entry files", () => {
  test("are all valid and come out newest first", () => {
    const entries = readNewsEntries();

    expect(entries.length).toBeGreaterThan(0);
    const dates = entries.map((entry) => entry.date);
    expect(dates).toEqual(dates.toSorted().toReversed());
  });
});

describe("describeNewsDay", () => {
  test("names today and yesterday", () => {
    expect(describeNewsDay("2026-12-17", "2026-12-17")).toBe("Hoje");
    expect(describeNewsDay("2026-12-16", "2026-12-17")).toBe("Ontem");
  });

  test("names older days without the year", () => {
    expect(describeNewsDay("2026-12-08", "2026-12-17")).toBe("8 de dezembro");
  });

  test("keeps the year for days of another year", () => {
    expect(describeNewsDay("2026-12-30", "2027-01-02")).toBe("30 de dezembro de 2026");
  });
});

describe("todayInSaoPaulo", () => {
  test("uses the Brazilian day, not the UTC one", () => {
    expect(todayInSaoPaulo(new Date("2026-12-18T01:30:00Z"))).toBe("2026-12-17");
  });
});

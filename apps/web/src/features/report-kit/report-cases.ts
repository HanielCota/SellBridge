import type { ReportCaseTab } from "./report-model";

export function caseCount(tab: ReportCaseTab): number {
  return tab.items.length + tab.more;
}

/** The tab the cases open on: the first, left to right, that has something to look at. */
export function openingCaseTab(tabs: readonly ReportCaseTab[]): string {
  const withCases = tabs.find((tab) => caseCount(tab) > 0);
  return withCases?.key ?? tabs[0]?.key ?? "";
}

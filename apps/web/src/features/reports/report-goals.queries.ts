import { queryOptions } from "@tanstack/react-query";
import { getReportGoals } from "./report-goals.functions";

export const reportGoalsQueryOptions = () =>
  queryOptions({
    queryKey: ["report-goals"],
    queryFn: () => getReportGoals(),
  });

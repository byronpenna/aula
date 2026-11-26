import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./apiClient";

export type ReportOption = { id: string; label: string };

export function defaultReportDates() {
  const now = new Date();
  const through_date = now.toISOString().slice(0, 10);
  now.setUTCDate(now.getUTCDate() - 29);
  return { from_date: now.toISOString().slice(0, 10), through_date };
}

export function useReportOptions(schoolId: string, userId: string) {
  return useQuery({
    queryKey: ["reports", "consolidated", schoolId, userId, "filters"],
    queryFn: async ({ signal }) =>
      (await apiClient.get<{ years: ReportOption[]; grades: ReportOption[]; courses: ReportOption[] }>(
        "/reports/consolidated/filters", { signal, params: { school_id: schoolId } },
      )).data,
  });
}

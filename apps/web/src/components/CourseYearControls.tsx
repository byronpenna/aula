import { useState } from "react";
import type { AcademicYear, Course } from "../lib/types";

export function useCourseYears(
  courses: Course[],
  years: AcademicYear[] | undefined,
  enabled = true,
) {
  const [selectedYear, setSelectedYear] = useState("");
  const [groupByYear, setGroupByYear] = useState(true);

  const yearOptions = [...(years ?? [])].sort((a, b) =>
    b.starts_on.localeCompare(a.starts_on) || a.label.localeCompare(b.label),
  );
  const yearId = enabled && yearOptions.some((year) => year.id === selectedYear) ? selectedYear : "";
  const visible = yearId ? courses.filter((course) => course.academic_year_id === yearId) : courses;
  const byYear = new Map<string, Course[]>();
  for (const course of visible) {
    const group = byYear.get(course.academic_year_id);
    if (group) group.push(course);
    else byYear.set(course.academic_year_id, [course]);
  }
  const groups = enabled && groupByYear
    ? [...byYear].map(([id, group]) => {
        const year = yearOptions.find((option) => option.id === id);
        return {
          id, label: year?.label ?? "Año académico sin identificar",
          startsOn: year?.starts_on ?? group[0].starts_on, courses: group,
        };
      }).sort((a, b) => b.startsOn.localeCompare(a.startsOn) || a.label.localeCompare(b.label))
    : [{ id: "all", label: null, courses: visible }];

  return { yearOptions, yearId, setSelectedYear, groupByYear, setGroupByYear, groups, count: visible.length };
}

export function CourseYearControls({ state, showYearFilter = true }: {
  state: ReturnType<typeof useCourseYears>;
  showYearFilter?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      {showYearFilter && (
        <label className="w-full sm:w-56">
          <span className="mb-1 block text-xs font-medium text-slate-600">Filtrar por año académico</span>
          <select
            className="focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            value={state.yearId}
            onChange={(event) => state.setSelectedYear(event.target.value)}
          >
            <option value="">Todos los años</option>
            {state.yearOptions.map((year) => <option key={year.id} value={year.id}>{year.label}</option>)}
          </select>
        </label>
      )}
      <label className="flex items-center gap-1.5 py-2 text-xs font-medium text-slate-700">
        <input
          type="checkbox"
          className="focus-ring accent-brand-600"
          checked={state.groupByYear}
          onChange={(event) => state.setGroupByYear(event.target.checked)}
        />
        Agrupar por año
      </label>
    </div>
  );
}

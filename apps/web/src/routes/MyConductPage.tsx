import { StudentConductCard } from "../components/StudentConductCard";

export function MyConductPage() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-brand-900">Mi conducta</h1>
      <StudentConductCard mine />
    </div>
  );
}

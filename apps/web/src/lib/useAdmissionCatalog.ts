import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { admissionsApi } from "./admissions";

export const catalogKey = (schoolId: string | null) => ["admission-catalog", schoolId];

/** Catálogo de bachilleratos del colegio activo, incluido lo desactivado. */
export function useAdmissionCatalog() {
  const { activeSchoolId } = useAuth();
  return useQuery({ queryKey: catalogKey(activeSchoolId), queryFn: admissionsApi.catalog });
}

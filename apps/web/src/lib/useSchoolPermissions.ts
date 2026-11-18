import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "./apiClient";
import type { Permissions } from "./types";

export function useSchoolPermissions(enabled = true) {
  const { activeSchoolId, me } = useAuth();
  return useQuery<Permissions>({
    queryKey: ["me", "permissions", activeSchoolId, me?.id],
    queryFn: async ({ signal }) =>
      (await apiClient.get("/me/permissions", { signal, params: { school_id: activeSchoolId } })).data,
    enabled: enabled && Boolean(activeSchoolId && me),
  });
}

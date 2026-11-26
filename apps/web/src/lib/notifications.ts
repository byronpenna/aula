import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "./apiClient";

export interface NotificationItem {
  key: string;
  kind: "assignment" | "grade" | "message" | "payment" | "conduct";
  title: string;
  detail: string;
  href: string;
  occurred_at: string;
  due_at: string | null;
  read: boolean;
}

interface NotificationPage {
  items: NotificationItem[];
  unread: number;
}

export function useNotifications() {
  const { activeSchoolId, me } = useAuth();
  const queryKey = ["notifications", activeSchoolId, me?.id];
  const params = { school_id: activeSchoolId };
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      (await apiClient.get<NotificationPage>("/notifications", { params, signal })).data,
    enabled: Boolean(activeSchoolId && me),
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
  return { query, queryKey, params };
}

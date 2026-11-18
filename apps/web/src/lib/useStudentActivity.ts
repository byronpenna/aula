import { useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "./apiClient";
import { useSessionStore } from "./session";

const slotMs = 15000;
const idleMs = 180000;
const sampleMs = 1000;
const activityEvents = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"];

export function useStudentActivity(enabled: boolean, bookId?: string, page?: string | number | null) {
  const { activeSchoolId, me } = useAuth();
  const studentId = me?.memberships.some(
    (membership) => membership.school_id === activeSchoolId && membership.roles.includes("student"),
  ) ? me?.id : undefined;

  useEffect(() => {
    if (!enabled || !activeSchoolId || !studentId) return;

    let lastSample = Date.now();
    let lastInteraction = lastSample;
    let activeSince = lastSample;
    const isForeground = () => document.visibilityState === "visible" && document.hasFocus();

    function reset() {
      activeSince = Date.now();
      lastSample = activeSince;
      if (isForeground()) lastInteraction = activeSince;
    }

    function recordInteraction() {
      if (!isForeground()) return;
      const now = Date.now();
      if (now - lastInteraction >= idleMs) activeSince = now;
      lastInteraction = now;
    }

    const timer = window.setInterval(() => {
      const now = Date.now();
      const previousSample = lastSample;
      lastSample = now;
      if (!isForeground() || now - previousSample > 3 * sampleMs || now < previousSample) {
        activeSince = now;
        return;
      }

      const end = Math.floor(now / slotMs) * slotMs;
      const start = end - slotMs;
      if (
        previousSample >= end ||
        start < activeSince ||
        end > lastInteraction + idleMs ||
        useSessionStore.getState().schoolId !== activeSchoolId
      ) return;

      void apiClient.post(
        "/student-activity/slots",
        { started_at_epoch: start / 1000, book_id: bookId },
        { params: { school_id: activeSchoolId } },
      ).catch(() => {
        // Telemetry failures should not interrupt the classroom or the reader.
      });
    }, sampleMs);

    document.addEventListener("visibilitychange", reset);
    window.addEventListener("focus", reset);
    window.addEventListener("blur", reset);
    for (const event of activityEvents) {
      document.addEventListener(event, recordInteraction, { capture: true, passive: true });
    }
    document.addEventListener("reader-page-change", recordInteraction);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("focus", reset);
      window.removeEventListener("blur", reset);
      for (const event of activityEvents) {
        document.removeEventListener(event, recordInteraction, true);
      }
      document.removeEventListener("reader-page-change", recordInteraction);
    };
  }, [enabled, activeSchoolId, studentId, bookId]);

  useEffect(() => {
    if (enabled && page != null) document.dispatchEvent(new Event("reader-page-change"));
  }, [enabled, page]);
}

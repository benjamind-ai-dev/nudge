import { useEffect, useState } from "react";

/**
 * The current time, refreshed every `intervalMs`, so relative labels
 * ("synced 4 min ago") stay true while a page sits open. UI clock only —
 * not job scheduling.
 */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

import { useEffect, useState } from "react";
import { api } from "./api";

const CHANGED = "deletions-changed";

export function deletionsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

export function useDeletions(refreshKey) {
  const [data, setData] = useState({ requests: [], pending: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    function load() {
      api("/api/delete-requests/")
        .then((d) => { if (active) { setData(d); setError(""); } })
        .catch((err) => { if (active) setError(err.message); })
        .finally(() => { if (active) setLoading(false); });
    }
    load();
    window.addEventListener(CHANGED, load);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, load);
      window.removeEventListener("focus", load);
    };
  }, [refreshKey]);

  return { ...data, loading, error };
}
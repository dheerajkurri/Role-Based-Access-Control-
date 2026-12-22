import { useEffect, useState } from "react";
import { api } from "./api";

// Red warning for the admin and auditor when someone signs in with a safety password.
// Checked when the page changes or the window gets focus. There is no timer, because
// that would keep the 30-minute idle session alive forever.
export default function DuressBanner({ view, onOpen }) {
  const [alerts, setAlerts] = useState([]);
  const [hidden, setHidden] = useState([]);

  useEffect(() => {
    let active = true;
    function load() {
      api("/api/alerts/")
        .then((d) => {
          if (active) setAlerts(d.alerts.filter((a) => a.rule === "Duress login"));
        })
        .catch(() => {});
    }
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [view]);

  const key = (a) => a.user_email + a.last_seen;
  return alerts.filter((a) => !hidden.includes(key(a))).map((a) => (
    <div key={key(a)} role="alert" className="notice"
         style={{ background: "#c62f3e", borderColor: "#c62f3e", color: "#fff", display: "flex",
                  gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 220 }}>
        <strong>Duress login: {a.user_email}</strong>
        <div>{new Date(a.last_seen).toLocaleString()}. {a.detail}</div>
      </div>
      <button className="btn btn-ghost btn-sm" onClick={onOpen}>Open alerts</button>
      <button className="btn btn-ghost btn-sm" onClick={() => setHidden([...hidden, key(a)])}>
        Dismiss
      </button>
    </div>
  ));
}

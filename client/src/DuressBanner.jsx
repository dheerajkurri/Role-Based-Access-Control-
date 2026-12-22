import { useEffect, useState } from "react";
import { api } from "./api";

// Warning for the admin and auditor: a forced login, a suspicious login (orange), or an
// intruder in Ghost Mode. The server shows each warning during two logins only.
// Checked when the page changes or the window gets focus. There is no timer, because
// that would keep the 30-minute idle session alive forever.
const PAGE = { "Duress login": "alerts", "Intruder trapped": "ghost", "Suspicious login": "ghost" };
const color = (a) => (a.rule === "Suspicious login" ? "#b45309" : "#c62f3e");

export default function DuressBanner({ view, onOpen }) {
  const [warnings, setWarnings] = useState([]);
  const [hidden, setHidden] = useState([]);

  useEffect(() => {
    let active = true;
    function load() {
      api("/api/warnings/")
        .then((d) => { if (active) setWarnings(d.warnings); })
        .catch(() => {});
    }
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [view]);

  function dismiss(a) {
    setHidden((keys) => [...keys, a.key]);
    api("/api/warnings/", { method: "POST", body: JSON.stringify({ key: a.key }) }).catch(() => {});
  }

  return warnings.filter((a) => !hidden.includes(a.key)).map((a) => (
    <div key={a.key} role="alert" className="notice"
         style={{ background: color(a), borderColor: color(a), color: "#fff", display: "flex",
                  gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 220 }}>
        <strong>{a.rule}: {a.user_email}</strong>
        <div>{new Date(a.last_seen).toLocaleString()}. {a.detail}</div>
      </div>
      <button className="btn btn-ghost btn-sm" onClick={() => onOpen(PAGE[a.rule])}>
        {PAGE[a.rule] === "ghost" ? "Watch" : "Open alerts"}
      </button>
      <button className="btn btn-ghost btn-sm" onClick={() => dismiss(a)}>Dismiss</button>
    </div>
  ));
}

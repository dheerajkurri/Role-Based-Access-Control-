import { useEffect, useState } from "react";
import { api } from "./api";
import { Notice } from "./ui";

const URL = "/api/safety-password/";

export default function SafetyPassword() {
  const [enabled, setEnabled] = useState(null); // null = not loaded, so nothing is shown
  const [password, setPassword] = useState("");
  const [safety, setSafety] = useState("");
  const [repeat, setRepeat] = useState("");
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(URL).then((d) => setEnabled(d.enabled)).catch(() => {});
  }, []);

  if (enabled === null) return null;

  async function save(newValue) {
    setNote(null);
    setBusy(true);
    try {
      const d = await api(URL, {
        method: "POST",
        body: JSON.stringify({ password, safety_password: newValue }),
      });
      setEnabled(d.enabled);
      setPassword(""); setSafety(""); setRepeat("");
      setNote({ kind: "success", text: d.enabled ? "Safety password saved." : "Safety password turned off." });
    } catch (err) {
      setNote({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function submit(e) {
    e.preventDefault();
    if (safety !== repeat) {
      setNote({ kind: "error", text: "The two safety passwords do not match" });
      return;
    }
    save(safety);
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h3 className="card-title">Safety password</h3>
          <p className="card-sub">
            If someone forces you to log in, use this password instead of your real one.
            They will see only sample documents, and the admin is warned silently.
          </p>
        </div>
        <span className={"badge " + (enabled ? "ok" : "warn")}>{enabled ? "On" : "Off"}</span>
      </div>

      {note && <Notice kind={note.kind}>{note.text}</Notice>}

      <form className="form-grid" onSubmit={submit} style={{ marginTop: 14 }}>
        <div className="field span-2">
          <label htmlFor="sp-current">Your real password</label>
          <input id="sp-current" className="input" type="password" autoComplete="current-password"
                 value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="sp-new">Safety password (10 or more characters)</label>
          <input id="sp-new" className="input" type="password" autoComplete="off"
                 value={safety} onChange={(e) => setSafety(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="sp-repeat">Repeat safety password</label>
          <input id="sp-repeat" className="input" type="password" autoComplete="off"
                 value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
        </div>
        <div className="form-actions span-2" style={{ display: "flex", gap: 10 }}>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "Saving..." : enabled ? "Change" : "Turn on"}
          </button>
          {enabled && (
            <button className="btn btn-ghost" type="button" disabled={busy || !password}
                    onClick={() => save("")}>
              Turn off
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

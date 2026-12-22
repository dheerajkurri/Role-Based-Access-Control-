import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { formatTime } from "./config";
import { Icon } from "./icons";
import { LevelBadge, Notice } from "./ui";

const REFRESH = 3000;            // live view, every 3 seconds
const IDLE = 10 * 60 * 1000;     // stop refreshing after 10 minutes without mouse or keys

// Repeated identical steps are shown once with a counter
function group(steps) {
  const out = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && last.text === s.text) last.count += 1;
    else out.push({ ...s, count: 1 });
  }
  return out;
}

export default function GhostPage({ user }) {
  const [data, setData] = useState({ trapped: [], traps: [], logins: [], accounts: [], hours: null });
  const [title, setTitle] = useState("Salary list 2026");
  const [level, setLevel] = useState("internal");
  const [email, setEmail] = useState("backup@" + user.email.split("@")[1]);
  const [password, setPassword] = useState("Welcome@123");
  const [hours, setHours] = useState(null);     // null = show what is saved
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const lastActive = useRef(0);
  const isAdmin = user.role === "admin";

  const load = useCallback(() =>
    api("/api/ghost/").then(setData)
      .catch((err) => setNote({ kind: "error", text: err.message })), []);

  useEffect(() => {
    const active = () => { lastActive.current = Date.now(); };
    active();
    load();
    const events = ["mousemove", "keydown", "click"];
    events.forEach((n) => window.addEventListener(n, active));
    const timer = setInterval(() => {
      if (!document.hidden && Date.now() - lastActive.current < IDLE) load();
    }, REFRESH);
    return () => {
      clearInterval(timer);
      events.forEach((n) => window.removeEventListener(n, active));
    };
  }, [load]);

  async function run(work, done) {
    setNote(null);
    setBusy(true);
    try {
      await work();
      setNote({ kind: "success", text: done });
      await load();
    } catch (err) {
      setNote({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function createTrap(e) {
    e.preventDefault();
    run(() => api("/api/ghost/", {
      method: "POST", body: JSON.stringify({ title, sensitivity: level }),
    }), `Trap "${title}" is now among the documents`);
  }

  function removeTrap(t) {
    if (!window.confirm(`Remove the trap "${t.title}"?`)) return;
    run(() => api(`/api/documents/${t.id}/`, { method: "DELETE" }), "Trap removed");
  }

  function decide(r, choice) {
    if (choice === "move" && !window.confirm(`Move ${r.email} to the fake portal? Every session of this account will see fake files.`)) return;
    run(() => api(`/api/ghost/logins/${r.id}/${choice}/`, { method: "POST", body: "{}" }),
        choice === "move" ? `${r.email} is now in the fake portal` : `${r.email} is marked as safe`);
  }

  function saveHours(e) {
    e.preventDefault();
    run(async () => {
      await api("/api/ghost/hours/", { method: "POST", body: JSON.stringify(shown) });
      setHours(null);
    }, "Work hours saved");
  }

  function createAccount(e) {
    e.preventDefault();
    run(() => api("/api/ghost/accounts/", {
      method: "POST", body: JSON.stringify({ email, password }),
    }), `Fake account ${email} is waiting for a visitor`);
  }

  function removeAccount(a) {
    if (!window.confirm(`Remove the fake account ${a.email}?`)) return;
    run(() => api(`/api/ghost/accounts/${a.id}/`, { method: "DELETE" }), "Fake account removed");
  }

  function release(p) {
    if (p.fake) {
      run(() => api(`/api/ghost/${p.id}/release/`, { method: "POST", body: "{}" }),
          `${p.email} is waiting for the next visitor`);
      return;
    }
    if (!window.confirm(`Return ${p.email} to the real portal? Do this only if it was a mistake, or after the password was changed.`)) return;
    run(() => api(`/api/ghost/${p.id}/release/`, { method: "POST", body: "{}" }),
        `${p.email} is back in the real portal`);
  }

  const shown = hours || data.hours || { start: 7, end: 21 };
  const hourSelect = (key, label) => (
    <div className="field">
      <label htmlFor={"g-" + key}>{label}</label>
      <select id={"g-" + key} className="input" value={shown[key]}
              onChange={(e) => setHours({ ...shown, [key]: Number(e.target.value) })}>
        {Array.from({ length: 25 }, (_, h) => (
          <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      {note && <Notice kind={note.kind}>{note.text}</Notice>}

      {data.logins.length > 0 && (
        <section className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Suspicious logins</h3>
              <p className="card-sub">
                These people still see the real portal. At 70 points Ghost Mode starts by itself.
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Account</th><th>Score</th><th>Why</th><th></th></tr></thead>
              <tbody>
                {data.logins.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-main">{r.email}
                      <div className="cell-sub">{formatTime(r.time)}<br />{r.ip}</div>
                    </td>
                    <td><span className="badge bad">{r.score}</span></td>
                    <td>{r.reasons.map((x) => <div key={x.text}>{x.text} (+{x.points})</div>)}</td>
                    <td>{isAdmin && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button className="btn btn-primary btn-sm" disabled={busy}
                                onClick={() => decide(r, "move")}>Move to Ghost</button>
                        <button className="btn btn-ghost btn-sm" disabled={busy}
                                onClick={() => decide(r, "safe")}>It is safe</button>
                      </div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data.trapped.length === 0 && (
        <section className="card">
          <div className="empty">
            <Icon name="check" size={36} />
            <div>Nobody is trapped right now.</div>
          </div>
        </section>
      )}

      {data.trapped.map((p) => (
        <section className="card" key={p.id}>
          <div className="card-head">
            <div>
              <h3 className="card-title">{p.email}</h3>
              <p className="card-sub">
                {p.why}. Since {formatTime(p.since)}. Everything they see now is fake.
              </p>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span className="badge bad">{p.total} steps</span>
              {isAdmin && (
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => release(p)}>
                  {p.fake ? "Clear" : "Release"}
                </button>
              )}
            </div>
          </div>
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
            <table className="table">
              <thead><tr><th>Time</th><th>What they did</th><th>IP</th></tr></thead>
              <tbody>
                {group(p.steps).map((s) => (
                  <tr key={s.id}>
                    <td className="mono">{new Date(s.time).toLocaleTimeString()}</td>
                    <td className="cell-main">
                      {s.text} {s.count > 1 && <span className="cell-sub">x{s.count}</span>}
                    </td>
                    <td className="mono">{s.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Trap files</h3>
            <p className="card-sub">
              Tell your staff never to open these. Anyone who does, except an admin, is moved to a fake portal.
            </p>
          </div>
        </div>
        {isAdmin && (
          <form className="form-grid" onSubmit={createTrap}>
            <div className="field">
              <label htmlFor="g-title">Tempting title</label>
              <input id="g-title" className="input" value={title} maxLength={100}
                     onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="g-level">Level (decides who sees it)</label>
              <select id="g-level" className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
                <option value="public">Public</option>
                <option value="internal">Internal</option>
                <option value="confidential">Confidential</option>
              </select>
            </div>
            <div className="form-actions span-2">
              <button className="btn btn-primary" disabled={busy}>Place trap</button>
            </div>
          </form>
        )}
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Title</th><th>Level</th><th>Placed</th><th></th></tr></thead>
            <tbody>
              {data.traps.map((t) => (
                <tr key={t.id}>
                  <td className="cell-main">{t.title}</td>
                  <td><LevelBadge level={t.sensitivity} /></td>
                  <td className="mono">{formatTime(t.created_at)}</td>
                  <td>{isAdmin && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => removeTrap(t)}>
                      Remove
                    </button>)}
                  </td>
                </tr>
              ))}
              {data.traps.length === 0 && (
                <tr><td colSpan="4" className="cell-sub">No traps yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Fake accounts</h3>
            <p className="card-sub">
              Nobody uses these. Anyone who logs in to one goes straight to a fake portal with invented files.
            </p>
          </div>
        </div>
        {isAdmin && (
          <form className="form-grid" onSubmit={createAccount} autoComplete="off">
            <div className="field">
              <label htmlFor="g-email">Email</label>
              <input id="g-email" type="email" className="input" value={email}
                     onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="g-password">Easy password (never a real one)</label>
              <input id="g-password" className="input" value={password} minLength={6} maxLength={100}
                     onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <div className="form-actions span-2">
              <button className="btn btn-primary" disabled={busy}>Add fake account</button>
            </div>
          </form>
        )}
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Email</th><th>Added</th><th></th></tr></thead>
            <tbody>
              {data.accounts.map((a) => (
                <tr key={a.id}>
                  <td className="cell-main">{a.email}</td>
                  <td className="mono">{formatTime(a.created_at)}</td>
                  <td>{isAdmin && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => removeAccount(a)}>
                      Remove
                    </button>)}
                  </td>
                </tr>
              ))}
              {data.accounts.length === 0 && (
                <tr><td colSpan="3" className="cell-sub">No fake accounts yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Work hours</h3>
            <p className="card-sub">A login outside these hours adds 20 points to the risk score.</p>
          </div>
        </div>
        <form className="form-grid" onSubmit={saveHours}>
          {hourSelect("start", "From")}
          {hourSelect("end", "To")}
          {isAdmin && (
            <div className="form-actions span-2">
              <button className="btn btn-primary" disabled={busy || !hours}>Save hours</button>
            </div>
          )}
        </form>
      </section>
    </>
  );
}

import { useEffect, useState } from "react";
import { api } from "./api";
import { AUDIT_ROLES, DOC_ROLES, LEVELS, ROLE_INFO, formatDate, formatTime } from "./config";
import { Icon } from "./icons";
import { LevelBadge, ResultBadge } from "./ui";
import "./Login.css";

const WEEK = 7 * 24 * 60 * 60 * 1000;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function Stat({ icon, tone, label, value, hint }) {
  return (
    <div className="stat">
      <div className={"stat-icon " + tone}><Icon name={icon} size={22} /></div>
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        {hint && <div className="stat-hint">{hint}</div>}
      </div>
    </div>
  );
}

export default function Overview({ user, onNavigate }) {
  const role = user.role;
  const [data, setData] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const jobs = [];
    if (role === "admin") jobs.push(["users", "/api/users/"]);
    if (DOC_ROLES.includes(role)) jobs.push(["docs", "/api/documents/"]);
    if (AUDIT_ROLES.includes(role)) {
      jobs.push(["audit", "/api/audit/"]);
      jobs.push(["alerts", "/api/alerts/"]);
    }
    Promise.all(
      jobs.map(([key, url]) => api(url).then((d) => [key, d]).catch(() => [key, null]))
    ).then((results) => {
      if (active) {
        setData(Object.fromEntries(results));
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [role]);

  const docs = data.docs?.documents || [];
  const users = data.users?.users || [];
  const entries = data.audit?.entries || [];
  const alerts = data.alerts?.alerts || [];

  const countLevel = (key) => docs.filter((d) => d.sensitivity === key).length;
  const byLevel = LEVELS.map(([key, label]) => ({ key, label, count: countLevel(key) }));
  const maxCount = Math.max(1, ...byLevel.map((l) => l.count));
  const issues = entries.filter((e) => e.result === "denied" || e.result === "failed").length;
  const mine = docs.filter((d) => d.owner === user.email).length;
  const expiring = docs.filter(
    (d) => d.external_expires_at && new Date(d.external_expires_at) - Date.now() < WEEK
  ).length;

  const v = (n) => (loading ? "-" : n);
  const stats = [];
  if (role === "admin") {
    stats.push(
      { icon: "users", tone: "tone-blue", label: "Total users", value: v(users.length) },
      { icon: "file", tone: "tone-orange", label: "Documents", value: v(docs.length) },
      { icon: "activity", tone: "tone-teal", label: "Audit entries", value: v(data.audit?.total ?? 0) },
      { icon: "bell", tone: "tone-pink", label: "Active alerts", value: v(alerts.length), hint: "Last 24 hours" },
    );
  } else if (role === "manager") {
    stats.push(
      { icon: "file", tone: "tone-orange", label: "Documents available", value: v(docs.length) },
      { icon: "upload", tone: "tone-blue", label: "Uploaded by you", value: v(mine) },
      { icon: "lock", tone: "tone-pink", label: "Confidential", value: v(countLevel("confidential")) },
    );
  } else if (role === "employee") {
    stats.push(
      { icon: "file", tone: "tone-orange", label: "Documents available", value: v(docs.length) },
      { icon: "check", tone: "tone-teal", label: "Public", value: v(countLevel("public")) },
      { icon: "lock", tone: "tone-blue", label: "Internal", value: v(countLevel("internal")) },
    );
  } else if (role === "external") {
    stats.push(
      { icon: "file", tone: "tone-orange", label: "Shared with you", value: v(docs.length) },
      { icon: "bell", tone: "tone-pink", label: "Expiring within 7 days", value: v(expiring) },
    );
  } else if (role === "auditor") {
    stats.push(
      { icon: "activity", tone: "tone-teal", label: "Audit entries", value: v(data.audit?.total ?? 0) },
      { icon: "bell", tone: "tone-pink", label: "Active alerts", value: v(alerts.length), hint: "Last 24 hours" },
      { icon: "lock", tone: "tone-orange", label: "Denied or failed", value: v(issues), hint: "In the latest 100 entries" },
    );
  }

  const local = user.email.split("@")[0];
  const name = local.charAt(0).toUpperCase() + local.slice(1);
  const showActivity = AUDIT_ROLES.includes(role);
  const showBreakdown = DOC_ROLES.includes(role);

  return (
    <>
      <section className="welcome">
        <div>
          <div className="welcome-eyebrow">{greeting()}</div>
          <h2>{name}</h2>
          <p>{ROLE_INFO[role].description}</p>
        </div>
        <div className="welcome-actions">
          {DOC_ROLES.includes(role) && (
            <button className="btn btn-light" onClick={() => onNavigate("documents")}>
              <Icon name="file" size={16} /> Open documents
            </button>
          )}
          {AUDIT_ROLES.includes(role) && (
            <button className="btn btn-light" onClick={() => onNavigate("audit")}>
              <Icon name="activity" size={16} /> Open audit log
            </button>
          )}
        </div>
      </section>

      <section className="stats">
        {stats.map((s) => <Stat key={s.label} {...s} />)}
      </section>

      <div className="grid-2">
        {showActivity ? (
          <section className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Recent activity</h3>
                <p className="card-sub">The latest events recorded in the audit log</p>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => onNavigate("audit")}>View all</button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Result</th></tr></thead>
                <tbody>
                  {entries.slice(0, 6).map((e) => (
                    <tr key={e.id}>
                      <td className="mono">{formatTime(e.timestamp)}</td>
                      <td>{e.user_email || "-"}</td>
                      <td>{e.action}</td>
                      <td><ResultBadge result={e.result} /></td>
                    </tr>
                  ))}
                  {!loading && entries.length === 0 && (
                    <tr><td colSpan="4" className="cell-sub">No activity yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Recent documents</h3>
                <p className="card-sub">Documents available to your role</p>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => onNavigate("documents")}>View all</button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Title</th><th>Level</th><th>Owner</th><th>Uploaded</th></tr></thead>
                <tbody>
                  {docs.slice(0, 6).map((d) => (
                    <tr key={d.id}>
                      <td className="cell-main">{d.title}</td>
                      <td><LevelBadge level={d.sensitivity} /></td>
                      <td>{d.owner}</td>
                      <td className="mono">{formatDate(d.created_at)}</td>
                    </tr>
                  ))}
                  {!loading && docs.length === 0 && (
                    <tr><td colSpan="4" className="cell-sub">No documents available.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {showBreakdown ? (
          <section className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Documents by sensitivity</h3>
                <p className="card-sub">What your role can see</p>
              </div>
            </div>
            <div className="bars">
              {byLevel.map((l) => (
                <div className="bar-row" key={l.key}>
                  <span>{l.label}</span>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: (l.count / maxCount) * 100 + "%" }} />
                  </div>
                  <span className="bar-count">{l.count}</span>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <section className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Your access</h3>
                <p className="card-sub">What this role can do</p>
              </div>
            </div>
            <ul className="access-list">
              {ROLE_INFO[role].actions.map((a) => (
                <li key={a}><Icon name="check" size={18} /> {a}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
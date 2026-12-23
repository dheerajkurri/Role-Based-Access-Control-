import { useEffect, useState } from "react";
import { api } from "./api";
import { AUDIT_ROLES, DOC_ROLES, LEVELS, ROLE_INFO, formatDate, formatTime } from "./config";
import { Icon } from "./icons";
import { LevelBadge, ResultBadge } from "./ui";
import "./Login.css";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const COLORS = { green: "#10b981", blue: "#2f80ed", cyan: "#06b6d4", violet: "#8b5cf6", red: "#ef4444" };

const QUICK = {
  admin: [
    ["documents", "Upload a document", "upload"],
    ["users", "Add a user", "plus"],
    ["audit", "Review audit log", "activity"],
    ["security", "Security settings", "lock"],
  ],
  manager: [
    ["documents", "Upload a document", "upload"],
    ["security", "Security settings", "lock"],
  ],
  employee: [
    ["documents", "Open documents", "file"],
    ["security", "Security settings", "lock"],
  ],
  auditor: [
    ["audit", "Review audit log", "activity"],
    ["alerts", "Review alerts", "bell"],
    ["security", "Security settings", "lock"],
  ],
  external: [
    ["documents", "Open shared documents", "file"],
    ["security", "Security settings", "lock"],
  ],
};

function lastDays(items, getTime) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, i) => {
    const from = start.getTime() - (6 - i) * DAY;
    return items.filter((x) => {
      const t = new Date(getTime(x)).getTime();
      return t >= from && t < from + DAY;
    }).length;
  });
}

function Spark({ values, color }) {
  const w = 104, h = 40;
  const max = Math.max(1, ...values);
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - 4 - (v / max) * (h - 10)}`)
    .join(" ");
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2.6"
                strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Stat({ icon, label, value, hint, series, color }) {
  return (
    <div className={"stat t-" + color}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        <span className="stat-ico"><Icon name={icon} size={18} /></span>
      </div>
      <div>
        <div className="stat-body">
          <div className="stat-value">{value}</div>
          {series && <Spark values={series} color={COLORS[color] || COLORS.blue} />}
        </div>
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
  const denied = entries.filter((e) => e.result === "denied" || e.result === "failed");
  const mine = docs.filter((d) => d.owner === user.email).length;
  const expiring = docs.filter(
    (d) => d.external_expires_at && new Date(d.external_expires_at) - Date.now() < WEEK
  ).length;

  const docSeries = lastDays(docs, (d) => d.created_at);
  const auditSeries = lastDays(entries, (e) => e.timestamp);
  const deniedSeries = lastDays(denied, (e) => e.timestamp);

  const v = (n) => (loading ? "-" : n);
  const stats = [];
  if (role === "admin") {
    stats.push(
      { icon: "users", label: "Total users", value: v(users.length), hint: "Accounts in the system", color: "blue" },
      { icon: "file", label: "Documents", value: v(docs.length), hint: "Uploads, last 7 days", series: docSeries, color: "green" },
      { icon: "activity", label: "Audit entries", value: v(data.audit?.total ?? 0), hint: "Activity, last 7 days", series: auditSeries, color: "cyan" },
      { icon: "bell", label: "Active alerts", value: v(alerts.length), hint: "Last 24 hours", color: "violet" },
    );
  } else if (role === "manager") {
    stats.push(
      { icon: "file", label: "Documents", value: v(docs.length), hint: "Uploads, last 7 days", series: docSeries, color: "green" },
      { icon: "upload", label: "Uploaded by you", value: v(mine), hint: "Your uploads", color: "blue" },
      { icon: "lock", label: "Confidential", value: v(countLevel("confidential")), hint: "Restricted by role", color: "cyan" },
    );
  } else if (role === "employee") {
    stats.push(
      { icon: "file", label: "Documents", value: v(docs.length), hint: "Uploads, last 7 days", series: docSeries, color: "green" },
      { icon: "check", label: "Public", value: v(countLevel("public")), hint: "Open to everyone", color: "blue" },
      { icon: "lock", label: "Internal", value: v(countLevel("internal")), hint: "Staff only", color: "cyan" },
    );
  } else if (role === "external") {
    stats.push(
      { icon: "file", label: "Shared with you", value: v(docs.length), hint: "Read-only access", series: docSeries, color: "green" },
      { icon: "bell", label: "Expiring soon", value: v(expiring), hint: "Within 7 days", color: "violet" },
    );
  } else if (role === "auditor") {
    stats.push(
      { icon: "activity", label: "Audit entries", value: v(data.audit?.total ?? 0), hint: "Activity, last 7 days", series: auditSeries, color: "cyan" },
      { icon: "bell", label: "Active alerts", value: v(alerts.length), hint: "Last 24 hours", color: "violet" },
      { icon: "lock", label: "Denied or failed", value: v(denied.length), hint: "Last 7 days", series: deniedSeries, color: "red" },
    );
  }

  const showActivity = AUDIT_ROLES.includes(role);
  const showBreakdown = DOC_ROLES.includes(role);
  const quick = QUICK[role] || [];

  return (
    <>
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
              <button className="btn btn-ghost btn-sm" onClick={() => onNavigate("audit")}>Full list</button>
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
              <button className="btn btn-ghost btn-sm" onClick={() => onNavigate("documents")}>Full list</button>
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

        <div className="side-col">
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
              {!loading && docs.length === 0 && (
                <p className="empty-note">No documents yet. Uploaded files will appear here.</p>
              )}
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

          <section className="card">
            <div className="card-head">
              <div>
                <h3 className="card-title">Quick actions</h3>
                <p className="card-sub">Jump straight to common tasks</p>
              </div>
            </div>
            <div className="quick">
              {quick.map(([id, label, icon]) => (
                <button key={id + label} className="quick-btn" onClick={() => onNavigate(id)}>
                  <span className="quick-ico"><Icon name={icon} size={16} /></span>
                  {label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
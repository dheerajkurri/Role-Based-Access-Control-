import { useState } from "react";
import UsersPage from "./UsersPage";
import DocumentsPage from "./DocumentsPage";
import AuditPage from "./AuditPage";
import AlertsPage from "./AlertsPage";
import { getCookie } from "./api";
import { COMPANY } from "./config";
import "./Login.css";

const ROLES = {
  admin: {
    title: "Admin Dashboard",
    description: "Full control of users, documents, logs and alerts.",
    actions: ["Manage users and roles", "Upload and manage documents",
              "View audit logs and alerts", "Verify log integrity"],
  },
  manager: {
    title: "Manager Dashboard",
    description: "Manage your team's documents.",
    actions: ["Upload documents", "View documents up to Confidential"],
  },
  employee: {
    title: "Employee Dashboard",
    description: "Access the documents available to you.",
    actions: ["View Public and Internal documents"],
  },
  auditor: {
    title: "Auditor Dashboard",
    description: "Read-only access to the evidence.",
    actions: ["View audit logs and alerts", "Verify log integrity"],
  },
  external: {
    title: "External Viewer",
    description: "Read-only access to documents shared with you.",
    actions: ["View shared documents (read-only)"],
  },
};

const DOC_ROLES = ["admin", "manager", "employee", "external"];
const AUDIT_ROLES = ["admin", "auditor"];

export default function Dashboard({ user, onLogout }) {
  const [view, setView] = useState("home");
  const info = ROLES[user.role] || { title: "Dashboard", description: "", actions: [] };

  async function handleLogout() {
    try {
      await fetch("/api/logout/", {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRFToken": getCookie("csrftoken") },
      });
    } finally {
      onLogout();
    }
  }

  const back = () => setView("home");
  if (view === "users" && user.role === "admin") return <UsersPage onBack={back} />;
  if (view === "documents" && DOC_ROLES.includes(user.role))
    return <DocumentsPage user={user} onBack={back} />;
  if (view === "audit" && AUDIT_ROLES.includes(user.role)) return <AuditPage onBack={back} />;
  if (view === "alerts" && AUDIT_ROLES.includes(user.role)) return <AlertsPage onBack={back} />;

  return (
    <div className="login-page">
      <div className="dash-card">
        <p className="company">{COMPANY}</p>
        <span className="role-chip">{user.role.toUpperCase()}</span>
        <h1>{info.title}</h1>
        <p className="email">Signed in as {user.email}</p>
        <p>{info.description}</p>

        <h3>What you can do</h3>
        <ul className="actions">
          {info.actions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>

        {DOC_ROLES.includes(user.role) && (
          <button className="btn-outline" onClick={() => setView("documents")}>DOCUMENTS</button>
        )}
        {AUDIT_ROLES.includes(user.role) && (
          <>
            <button className="btn-outline" onClick={() => setView("audit")}>AUDIT LOG</button>
            <button className="btn-outline" onClick={() => setView("alerts")}>ALERTS</button>
          </>
        )}
        {user.role === "admin" && (
          <button className="btn-outline" onClick={() => setView("users")}>MANAGE USERS</button>
        )}
        <button className="login-btn" onClick={handleLogout}>LOG OUT</button>
      </div>
    </div>
  );
}
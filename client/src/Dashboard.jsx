import { useEffect, useState } from "react";
import { getCookie } from "./api";
import { AUDIT_ROLES, COMPANY, DOC_ROLES, ROLE_INFO, ROLE_LABEL } from "./config";
import { Icon } from "./icons";
import Overview from "./Overview";
import DocumentsPage from "./DocumentsPage";
import DeleteRequestsPage from "./DeleteRequestsPage";
import DeleteBadge from "./DeleteBadge";
import AuditPage from "./AuditPage";
import AlertsPage from "./AlertsPage";
import UsersPage from "./UsersPage";
import PoliciesPage from "./PoliciesPage";
import SecurityPage from "./SecurityPage";
import SharePage from "./SharePage";
import SafetyPassword from "./SafetyPassword";
import DuressBanner from "./DuressBanner";
import GhostPage from "./GhostPage";
import "./Login.css";

function navFor(role) {
  const items = [{ id: "home", label: "Overview", icon: "home" }];
  if (DOC_ROLES.includes(role)) items.push({ id: "documents", label: "Documents", icon: "file" });
  if (DOC_ROLES.includes(role)) items.push({ id: "deletions", label: "Delete Requests", icon: "trash" });
  items.push({ id: "shares", label: role === "admin" ? "Share Links" : "Shared with me", icon: "file" });
  if (AUDIT_ROLES.includes(role)) {
    items.push({ id: "audit", label: "Audit Log", icon: "activity" });
    items.push({ id: "alerts", label: "Alerts", icon: "bell" });
    items.push({ id: "ghost", label: "Ghost Mode", icon: "eye" });
  }
  if (role === "admin") {
    items.push({ id: "users", label: "Users", icon: "users" });
    items.push({ id: "policies", label: "Policies", icon: "shield" });
  }
  items.push({ id: "security", label: "Security", icon: "lock" });
  return items;
}

export default function Dashboard({ user, onLogout, onUserChange }) {
  const [view, setView] = useState(
    new URLSearchParams(window.location.search).has("share") ? "shares" : "home");
  const [menuOpen, setMenuOpen] = useState(false);
  const [edits, setEdits] = useState(0);

  // Admin sees a badge when someone uploaded an edited version of a shared file
  useEffect(() => {
    if (user.role !== "admin" || user.mfa_setup_required) return;
    fetch("/api/shares/", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setEdits(d.shares.filter((s) => s.unseen).length))
      .catch(() => {});
  }, [view, user.role, user.mfa_setup_required]);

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

  // Roles that must use 2FA see nothing else until they have set it up
  if (user.mfa_setup_required) {
    return (
      <div className="gate">
        <div className="brand">
          <div className="brand-mark"><Icon name="shield" size={20} /></div>
          <div>
            <div className="brand-name">{COMPANY}</div>
            <div className="brand-sub">Secure Access Portal</div>
          </div>
        </div>
        <SecurityPage user={user} forced onUserChange={onUserChange} />
        <div>
          <button className="btn btn-ghost" onClick={handleLogout}>
            <Icon name="logout" size={16} /> Log out
          </button>
        </div>
      </div>
    );
  }

  const items = navFor(user.role);
  const current = items.find((i) => i.id === view) || items[0];
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  const local = user.email.split("@")[0];
  const firstName = local.charAt(0).toUpperCase() + local.slice(1);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  function go(id) {
    setView(id);
    setMenuOpen(false);
  }

  return (
    <div className="shell">
      <aside className={"sidebar" + (menuOpen ? " open" : "")}>
        <div className="brand">
          <div className="brand-mark"><Icon name="shield" size={20} /></div>
          <div>
            <div className="brand-name">{COMPANY}</div>
            <div className="brand-sub">Secure Access Portal</div>
          </div>
        </div>

        <nav className="nav">
          {items.map((item) => (
            <button key={item.id} onClick={() => go(item.id)}
                    className={"nav-item" + (current.id === item.id ? " active" : "")}>
              <Icon name={item.icon} /> {item.label}
              {item.id === "deletions" && user.role === "admin" && <DeleteBadge view={view} />}
              {item.id === "shares" && user.role === "admin" && edits > 0 && (
                <span className="badge bad" style={{ marginLeft: "auto" }}>{edits} new</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-card">
            <div className="avatar">{user.email.slice(0, 2).toUpperCase()}</div>
            <div className="user-meta">
              <div className="user-email">{user.email}</div>
              <div className="user-role">{ROLE_LABEL[user.role]}</div>
            </div>
          </div>
          <button className="nav-item" onClick={handleLogout}>
            <Icon name="logout" /> Log out
          </button>
        </div>
      </aside>

      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button className="menu-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Icon name="menu" />
            </button>
            {current.id === "home" ? (
              <div className="greet">
                <p className="greet-hello">Hello {firstName},</p>
                <p className="greet-time">{greeting}</p>
                <p className="greet-desc">{ROLE_INFO[user.role].description}</p>
              </div>
            ) : (
              <div>
                <h1 className="page-title">{current.label}</h1>
                <div className="page-sub">{today}</div>
              </div>
            )}
          </div>
          <span className="role-pill">{ROLE_LABEL[user.role]}</span>
        </header>

        <main className="content">
          {AUDIT_ROLES.includes(user.role) && <DuressBanner view={view} onOpen={go} />}
          {current.id === "home" && <Overview user={user} onNavigate={go} />}
          {current.id === "documents" && <DocumentsPage user={user} />}
          {current.id === "deletions" && <DeleteRequestsPage user={user} />}
          {current.id === "shares" && <SharePage user={user} onEdits={setEdits} />}
          {current.id === "audit" && <AuditPage />}
          {current.id === "alerts" && <AlertsPage />}
          {current.id === "ghost" && <GhostPage user={user} />}
          {current.id === "users" && <UsersPage />}
          {current.id === "policies" && <PoliciesPage />}
          {current.id === "security" && <SecurityPage user={user} onUserChange={onUserChange} />}
          {current.id === "security" && <SafetyPassword />}
        </main>
      </div>
    </div>
  );
}

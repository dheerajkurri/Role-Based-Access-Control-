import { useState } from "react";
import { getCookie } from "./api";
import { AUDIT_ROLES, COMPANY, DOC_ROLES, ROLE_LABEL } from "./config";
import { Icon } from "./icons";
import Overview from "./Overview";
import DocumentsPage from "./DocumentsPage";
import AuditPage from "./AuditPage";
import AlertsPage from "./AlertsPage";
import UsersPage from "./UsersPage";
import "./Login.css";

function navFor(role) {
  const items = [{ id: "home", label: "Overview", icon: "home" }];
  if (DOC_ROLES.includes(role)) items.push({ id: "documents", label: "Documents", icon: "file" });
  if (AUDIT_ROLES.includes(role)) {
    items.push({ id: "audit", label: "Audit Log", icon: "activity" });
    items.push({ id: "alerts", label: "Alerts", icon: "bell" });
  }
  if (role === "admin") items.push({ id: "users", label: "Users", icon: "users" });
  return items;
}

export default function Dashboard({ user, onLogout }) {
  const [view, setView] = useState("home");
  const [menuOpen, setMenuOpen] = useState(false);

  const items = navFor(user.role);
  const current = items.find((i) => i.id === view) || items[0];
  const initials = user.email.slice(0, 2).toUpperCase();
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });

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
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-card">
            <div className="avatar">{initials}</div>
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
            <div>
              <h1 className="page-title">{current.label}</h1>
              <div className="page-sub">{today}</div>
            </div>
          </div>
          <span className="role-pill">{ROLE_LABEL[user.role]}</span>
        </header>

        <main className="content">
          {current.id === "home" && <Overview user={user} onNavigate={go} />}
          {current.id === "documents" && <DocumentsPage user={user} />}
          {current.id === "audit" && <AuditPage />}
          {current.id === "alerts" && <AlertsPage />}
          {current.id === "users" && <UsersPage />}
        </main>
      </div>
    </div>
  );
}
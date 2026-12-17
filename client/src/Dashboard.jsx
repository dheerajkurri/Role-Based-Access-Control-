import "./Login.css";

const COMPANY = "Compliance Group Solutions Pvt Ltd";

function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

const ROLES = {
  admin: {
    title: "Admin Dashboard",
    description: "Full control of users, documents, logs and alerts.",
    actions: ["Manage users and roles", "Upload and manage documents",
              "View audit logs", "View alerts"],
  },
  manager: {
    title: "Manager Dashboard",
    description: "Manage your team's documents and approvals.",
    actions: ["Upload documents", "View team documents", "Approve access requests"],
  },
  employee: {
    title: "Employee Dashboard",
    description: "Access the documents assigned to you.",
    actions: ["View assigned documents"],
  },
  auditor: {
    title: "Auditor Dashboard",
    description: "Read-only access to the evidence.",
    actions: ["View audit logs", "Verify log integrity", "View alerts"],
  },
  external: {
    title: "External Viewer",
    description: "Read-only access to documents shared with you.",
    actions: ["View shared documents (read-only)"],
  },
};

export default function Dashboard({ user, onLogout }) {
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

        <button className="login-btn" onClick={handleLogout}>LOG OUT</button>
      </div>
    </div>
  );
}
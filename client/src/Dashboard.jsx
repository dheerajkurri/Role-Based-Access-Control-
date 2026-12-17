import "./Login.css";

const COMPANY = "Compliance Group Solutions Pvt Ltd";

function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

const ROLES = {
  admin: ["Admin Dashboard", "Manage users, roles, documents, logs and alerts."],
  manager: ["Manager Dashboard", "Upload and manage team documents, approve access requests."],
  employee: ["Employee Dashboard", "View the documents assigned to you."],
  auditor: ["Auditor Dashboard", "Read-only access to audit logs and alerts."],
  external: ["External Viewer", "Read-only access to documents shared with you."],
};

export default function Dashboard({ user, onLogout }) {
  const [title, description] = ROLES[user.role] || ["Dashboard", ""];

  async function handleLogout() {
    await fetch("/api/logout/", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRFToken": getCookie("csrftoken") },
    });
    onLogout();
  }

  return (
    <div className="login-page">
      <div className="dash-card">
        <p className="company">{COMPANY}</p>
        <span className="role-chip">{user.role.toUpperCase()}</span>
        <h1>{title}</h1>
        <p className="email">Signed in as {user.email}</p>
        <p>{description}</p>
        <button className="login-btn" onClick={handleLogout}>LOG OUT</button>
      </div>
    </div>
  );
}
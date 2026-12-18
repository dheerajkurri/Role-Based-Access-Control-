import { useEffect, useState } from "react";
import { api } from "./api";
import { COMPANY } from "./config";
import "./Login.css";

const ROLE_OPTIONS = [
  ["admin", "Admin"],
  ["manager", "Manager"],
  ["employee", "Employee"],
  ["auditor", "Auditor"],
  ["external", "External Viewer"],
];
const ROLE_LABEL = Object.fromEntries(ROLE_OPTIONS);

export default function UsersPage({ onBack }) {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("employee");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function loadUsers() {
    try {
      const data = await api("/api/users/");
      setUsers(data.users);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await api("/api/users/", {
        method: "POST",
        body: JSON.stringify({ email, password, role }),
      });
      setMessage(`User ${email} created`);
      setEmail("");
      setPassword("");
      setRole("employee");
      await loadUsers();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="login-page">
      <div className="wide-card">
        <div className="top-row">
          <div>
            <p className="company">{COMPANY}</p>
            <h1>Manage Users</h1>
          </div>
          <button className="btn-small" onClick={onBack}>Back</button>
        </div>

        {error && <div className="error-box">{error}</div>}
        {message && <div className="success-box">{message}</div>}

        <form className="user-form" onSubmit={handleCreate}>
          <input type="email" placeholder="Email" value={email}
                 onChange={(e) => setEmail(e.target.value)} required />
          <input type="password" placeholder="Password" value={password}
                 onChange={(e) => setPassword(e.target.value)} required
                 autoComplete="new-password" />
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLE_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <button className="login-btn" type="submit" disabled={saving}>
            {saving ? "ADDING..." : "ADD USER"}
          </button>
        </form>

        <div className="table-wrap">
          <table className="users-table">
            <thead>
              <tr><th>Email</th><th>Role</th><th>Status</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="3">Loading...</td></tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.email}</td>
                    <td><span className="badge">{ROLE_LABEL[u.role] || u.role}</span></td>
                    <td>{u.is_active ? "Active" : "Disabled"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
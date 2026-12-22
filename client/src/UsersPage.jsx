import { useEffect, useState } from "react";
import { api } from "./api";
import { DEPARTMENTS, LEVELS, LEVEL_LABEL, ROLE_LABEL } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

const ROLE_OPTIONS = Object.entries(ROLE_LABEL);

export default function UsersPage() {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("employee");
  const [department, setDepartment] = useState("");
  const [clearance, setClearance] = useState("");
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
        body: JSON.stringify({ email, password, role, department, clearance }),
      });
      setMessage(`User ${email} created`);
      setEmail("");
      setPassword("");
      setRole("employee");
      setDepartment("");
      setClearance("");
      await loadUsers();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function reset2fa(u) {
    if (!window.confirm(`Reset two-factor authentication for ${u.email}? They will be signed out.`)) return;
    setError("");
    setMessage("");
    try {
      await api(`/api/users/${u.id}/reset-2fa/`, { method: "POST", body: "{}" });
      setMessage(`Two-factor authentication reset for ${u.email}`);
      await loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Add a user</h3>
            <p className="card-sub">
              Department and clearance are attributes used by the access policies.
              Leave clearance empty to use the default for the role.
            </p>
          </div>
        </div>
        <form className="form-grid" onSubmit={handleCreate}>
          <div className="field">
            <label htmlFor="u-email">Email</label>
            <input id="u-email" className="input" type="email" value={email}
                   onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="u-pass">Password (at least 10 characters)</label>
            <input id="u-pass" className="input" type="password" value={password}
                   onChange={(e) => setPassword(e.target.value)}
                   autoComplete="new-password" required />
          </div>
          <div className="field">
            <label htmlFor="u-role">Role</label>
            <select id="u-role" className="input" value={role}
                    onChange={(e) => setRole(e.target.value)}>
              {ROLE_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="u-dept">Department</label>
            <select id="u-dept" className="input" value={department}
                    onChange={(e) => setDepartment(e.target.value)}>
              <option value="">None</option>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="u-clear">Clearance</label>
            <select id="u-clear" className="input" value={clearance}
                    onChange={(e) => setClearance(e.target.value)}>
              <option value="">Role default</option>
              {LEVELS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              <Icon name="plus" size={16} /> {saving ? "Adding..." : "Add user"}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">All users</h3>
            <p className="card-sub">{users.length} accounts</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>User</th><th>Role</th><th>Department</th><th>Clearance</th>
                <th>2FA</th><th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="7" className="cell-sub">Loading...</td></tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="user-cell">
                        <div className="avatar sm">{u.email.slice(0, 2).toUpperCase()}</div>
                        <span className="cell-main">{u.email}</span>
                      </div>
                    </td>
                    <td><span className="badge info">{ROLE_LABEL[u.role] || u.role}</span></td>
                    <td>{u.department || "-"}</td>
                    <td>{LEVEL_LABEL[u.clearance] || u.clearance}</td>
                    <td>
                      <span className={"badge " + (u.totp_enabled ? "ok" : "warn")}>
                        {u.totp_enabled ? "On" : "Off"}
                      </span>
                    </td>
                    <td>
                      <span className={"badge " + (u.is_active ? "ok" : "bad")}>
                        {u.is_active ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td>
                      {u.totp_enabled && (
                        <button className="btn btn-ghost btn-sm" onClick={() => reset2fa(u)}>
                          Reset 2FA
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
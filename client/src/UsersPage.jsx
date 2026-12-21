import { useEffect, useState } from "react";
import { api } from "./api";
import { ROLE_LABEL } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

const ROLE_OPTIONS = Object.entries(ROLE_LABEL);

export default function UsersPage() {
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
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Add a user</h3>
            <p className="card-sub">
              Only administrators create accounts. Passwords are stored as Argon2 hashes.
            </p>
          </div>
        </div>
        <form className="form-row" onSubmit={handleCreate}>
          <div className="field">
            <label htmlFor="u-email">Email</label>
            <input id="u-email" className="input" type="email" value={email}
                   onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="u-pass">Password</label>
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
          <button className="btn btn-primary" type="submit" disabled={saving}>
            <Icon name="plus" size={16} /> {saving ? "Adding..." : "Add user"}
          </button>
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
            <thead><tr><th>User</th><th>Role</th><th>Status</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="3" className="cell-sub">Loading...</td></tr>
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
                    <td>
                      <span className={"badge " + (u.is_active ? "ok" : "bad")}>
                        {u.is_active ? "Active" : "Disabled"}
                      </span>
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
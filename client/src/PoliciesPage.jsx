import { useEffect, useState } from "react";
import { api } from "./api";
import { LEVELS, LEVEL_LABEL, ROLE_LABEL } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

const DOC_ROLE_KEYS = ["admin", "manager", "employee", "external"];
const EMPTY = {
  name: "", description: "", roles: [], levels: [],
  require_clearance: true, require_same_department: false,
  hours_start: "", hours_end: "", ips: "",
};

function conditions(p) {
  const parts = [];
  if (p.require_clearance) parts.push("Clearance at or above the document level");
  if (p.require_same_department) parts.push("Same department as the document");
  if (p.hours_start !== null && p.hours_end !== null)
    parts.push(`Between ${p.hours_start}:00 and ${p.hours_end}:00`);
  if (p.allowed_ips.length) parts.push("From " + p.allowed_ips.join(", "));
  return parts.length ? parts : ["No extra conditions"];
}

const toggleIn = (list, value) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

export default function PoliciesPage() {
  const [policies, setPolicies] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      setPolicies((await api("/api/policies/")).policies);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  async function create(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await api("/api/policies/", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          roles: form.roles,
          levels: form.levels,
          require_clearance: form.require_clearance,
          require_same_department: form.require_same_department,
          hours_start: form.hours_start === "" ? null : Number(form.hours_start),
          hours_end: form.hours_end === "" ? null : Number(form.hours_end),
          allowed_ips: form.ips.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setMessage(`Policy "${form.name}" created`);
      setForm(EMPTY);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p) {
    setError("");
    setMessage("");
    try {
      await api(`/api/policies/${p.id}/`, {
        method: "PUT",
        body: JSON.stringify({ enabled: !p.enabled }),
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Delete the policy "${p.name}"?`)) return;
    setError("");
    setMessage("");
    try {
      await api(`/api/policies/${p.id}/`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function seed() {
    setError("");
    setMessage("");
    try {
      const data = await api("/api/policies/seed/", { method: "POST", body: "{}" });
      setMessage(`${data.created} default policies loaded`);
      await load();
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
            <h3 className="card-title">Access policies</h3>
            <p className="card-sub">
              Access is denied unless at least one enabled policy matches and all its conditions are met.
              Every change is written to the audit log.
            </p>
          </div>
          {policies.length === 0 && !loading && (
            <button className="btn btn-primary btn-sm" onClick={seed}>
              <Icon name="plus" size={15} /> Load default policies
            </button>
          )}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Policy</th><th>Applies to</th><th>Conditions</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="5" className="cell-sub">Loading...</td></tr>
              ) : policies.length === 0 ? (
                <tr><td colSpan="5" className="cell-sub">
                  No policies yet. With no policies, nobody can open a document. Load the defaults to start.
                </td></tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="cell-main">{p.name}</div>
                      {p.description && <div className="cell-sub">{p.description}</div>}
                    </td>
                    <td>
                      <div>{p.roles.length ? p.roles.map((r) => ROLE_LABEL[r]).join(", ") : "Any role"}</div>
                      <div className="cell-sub">
                        {p.levels.length ? p.levels.map((l) => LEVEL_LABEL[l]).join(", ") : "Any level"}
                      </div>
                    </td>
                    <td className="cell-sub">
                      {conditions(p).map((c) => <div key={c}>{c}</div>)}
                    </td>
                    <td>
                      <span className={"badge " + (p.enabled ? "ok" : "warn")}>
                        {p.enabled ? "Enabled" : "Disabled"}
                      </span>
                    </td>
                    <td>
                      <div className="toolbar">
                        <button className="btn btn-ghost btn-sm" onClick={() => toggle(p)}>
                          {p.enabled ? "Disable" : "Enable"}
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => remove(p)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">New policy</h3>
            <p className="card-sub">Leave roles or levels empty to match any.</p>
          </div>
        </div>
        <form className="form-grid" onSubmit={create}>
          <div className="field">
            <label htmlFor="p-name">Name</label>
            <input id="p-name" className="input" value={form.name}
                   onChange={(e) => set("name", e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="p-desc">Description (optional)</label>
            <input id="p-desc" className="input" value={form.description}
                   onChange={(e) => set("description", e.target.value)} />
          </div>

          <div className="field span-2">
            <label>Roles</label>
            <div className="checks">
              {DOC_ROLE_KEYS.map((r) => (
                <label className="check" key={r}>
                  <input type="checkbox" checked={form.roles.includes(r)}
                         onChange={() => set("roles", toggleIn(form.roles, r))} />
                  {ROLE_LABEL[r]}
                </label>
              ))}
            </div>
          </div>
          <div className="field span-2">
            <label>Document levels</label>
            <div className="checks">
              {LEVELS.map(([key, label]) => (
                <label className="check" key={key}>
                  <input type="checkbox" checked={form.levels.includes(key)}
                         onChange={() => set("levels", toggleIn(form.levels, key))} />
                  {label}
                </label>
              ))}
            </div>
          </div>

          <label className="check">
            <input type="checkbox" checked={form.require_clearance}
                   onChange={(e) => set("require_clearance", e.target.checked)} />
            Require clearance at or above the document level
          </label>
          <label className="check">
            <input type="checkbox" checked={form.require_same_department}
                   onChange={(e) => set("require_same_department", e.target.checked)} />
            Require the same department as the document
          </label>

          <div className="field">
            <label htmlFor="p-start">Allowed from hour (0 to 23, optional)</label>
            <input id="p-start" className="input" type="number" min="0" max="23"
                   value={form.hours_start} onChange={(e) => set("hours_start", e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="p-end">Until hour (1 to 24, optional)</label>
            <input id="p-end" className="input" type="number" min="1" max="24"
                   value={form.hours_end} onChange={(e) => set("hours_end", e.target.value)} />
          </div>
          <div className="field span-2">
            <label htmlFor="p-ips">Allowed IP addresses or ranges, comma separated (optional)</label>
            <input id="p-ips" className="input" placeholder="127.0.0.1, 10.0.0.0/24"
                   value={form.ips} onChange={(e) => set("ips", e.target.value)} />
          </div>

          <div className="form-actions span-2">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              <Icon name="plus" size={16} /> {saving ? "Creating..." : "Create policy"}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
import { useEffect, useState } from "react";
import { getCookie } from "./api";
import { Notice } from "./ui";

async function call(url, options = {}) {
  const res = await fetch(url, {
    credentials: "include", ...options,
    headers: { "X-CSRFToken": getCookie("csrftoken") },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

const EMPTY = { document: "", title: "", sensitivity: "internal", email: "",
                allowed_ip: "", permission: "read", hours: 24 };
const ROW = { display: "flex", gap: 8, alignItems: "center" };

export default function SharePage({ user, onEdits }) {
  const isAdmin = user.role === "admin";
  const linkToken = new URLSearchParams(window.location.search).get("share");
  const [shares, setShares] = useState([]);
  const [docs, setDocs] = useState([]);
  const [myIp, setMyIp] = useState("");
  const [message, setMessage] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [source, setSource] = useState("new");
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);

  const fail = (e) => setMessage({ kind: "error", text: e.message });
  const load = () =>
    call("/api/shares/")
      .then((d) => {
        setShares(d.shares); setDocs(d.documents); setMyIp(d.my_ip);
        // The "new edit" badge is only for the admin
        if (isAdmin) onEdits?.(d.shares.filter((s) => s.unseen).length);
      })
      .catch(fail);

  useEffect(() => {
    load();
    if (linkToken && !isAdmin) call(`/api/shares/${linkToken}/`).catch(fail);
  }, []);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const linkFor = (token) => `${window.location.origin}/?share=${token}`;
  const fileUrl = (token) => `/api/shares/${token}/file/`;

  async function create(e) {
    e.preventDefault();
    setMessage(null);
    const body = new FormData();
    Object.entries(form).forEach(([key, value]) => body.append(key, value));
    if (source === "new") body.append("file", file);
    try {
      const s = await call("/api/shares/", { method: "POST", body });
      setMessage({ kind: "success", text: "Link created: " + linkFor(s.token) });
      setForm(EMPTY); setFile(null); setFileKey((k) => k + 1);
      load();
    } catch (err) { fail(err); }
  }

  async function revoke(token) {
    try { await call(`/api/shares/${token}/`, { method: "DELETE" }); load(); }
    catch (err) { fail(err); }
  }

  async function upload(token, input) {
    const newFile = input.files[0];
    if (!newFile) return;
    const body = new FormData();
    body.append("file", newFile);
    try {
      await call(`/api/shares/${token}/update/`, { method: "POST", body });
      setMessage({ kind: "success", text: "Edited file sent to the admin" });
      load();
    } catch (err) { fail(err); }
    input.value = "";
  }

  const fromLink = shares.filter((s) => s.token === linkToken);
  const visible = !isAdmin && fromLink.length > 0 ? fromLink : shares;
  const unseen = shares.filter((s) => s.unseen);

  const openButton = (token, label) => (
    <a className="btn btn-ghost btn-sm" style={{ textDecoration: "none" }}
       href={fileUrl(token)} target="_blank" rel="noreferrer"
       onClick={() => setTimeout(load, 1500)}>{label}</a>
  );

  return (
    <>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      {isAdmin && unseen.map((s) => (
        <Notice key={s.token} kind="success">
          {s.edited_by} uploaded an edited version of "{s.title}".
        </Notice>
      ))}

      {isAdmin && (
        <form className="card form-grid" onSubmit={create}>
          <div className="field span-2">
            <label>What do you want to share?</label>
            <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="new">Upload a new file</option>
              <option value="existing">Choose an existing document</option>
            </select>
          </div>

          {source === "new" ? (
            <>
              <div className="field">
                <label>File</label>
                <input key={fileKey} className="input file" type="file" required
                       accept=".pdf,.png,.jpg,.jpeg,.txt,.docx,.xlsx"
                       onChange={(e) => setFile(e.target.files[0])} />
              </div>
              <div className="field">
                <label>Title (optional)</label>
                <input className="input" maxLength={100} value={form.title} onChange={set("title")} />
              </div>
              <div className="field">
                <label>Sensitivity</label>
                <select className="input" value={form.sensitivity} onChange={set("sensitivity")}>
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="confidential">Confidential</option>
                  <option value="restricted">Restricted</option>
                </select>
              </div>
            </>
          ) : (
            <div className="field span-2">
              <label>Document</label>
              <select className="input" value={form.document} onChange={set("document")} required>
                <option value="">Select a document</option>
                {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
              </select>
            </div>
          )}

          <div className="field">
            <label>Assigned email</label>
            <input className="input" type="email" value={form.email} onChange={set("email")} required />
          </div>
          <div className="field">
            <label>Allowed IP (yours is {myIp})</label>
            <input className="input" value={form.allowed_ip} onChange={set("allowed_ip")} required />
          </div>
          <div className="field">
            <label>Permission</label>
            <select className="input" value={form.permission} onChange={set("permission")}>
              <option value="read">Read only</option>
              <option value="edit">Edit (upload new version)</option>
            </select>
          </div>
          <div className="field">
            <label>Valid for (hours)</label>
            <input className="input" type="number" min="1" max="720" value={form.hours} onChange={set("hours")} required />
          </div>
          <div className="form-actions span-2">
            <button className="btn btn-primary">Create link</button>
          </div>
        </form>
      )}

      <section className="card">
        <h3 className="card-title">{isAdmin ? "Shared links" : "Shared with you"}</h3>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Document</th><th>Email</th><th>IP</th><th>Access</th><th>Expires</th><th></th></tr></thead>
            <tbody>
              {visible.map((s) => (
                <tr key={s.token}>
                  <td>
                    {s.title}
                    {s.edited_at && (
                      <div className="cell-sub">
                        {s.unseen && <span className="badge warn">New edit</span>}{" "}
                        Edited {new Date(s.edited_at).toLocaleString()}
                      </div>
                    )}
                  </td>
                  <td>{s.email}</td>
                  <td className="mono">{s.allowed_ip}</td>
                  <td>{s.permission === "edit" ? "Edit" : "Read only"}</td>
                  <td className="mono">{new Date(s.expires_at).toLocaleString()}</td>
                  <td>
                    <div style={ROW}>
                      {openButton(s.token, s.edited_at && isAdmin ? "Open edited" : "Open")}
                      {isAdmin ? (
                        <>
                          <input className="input" readOnly value={linkFor(s.token)} onFocus={(e) => e.target.select()} />
                          <button className="btn btn-ghost btn-sm" onClick={() => revoke(s.token)}>Revoke</button>
                        </>
                      ) : s.permission === "edit" && (
                        <label className="btn btn-ghost btn-sm">
                          Choose file
                          <input type="file" hidden onChange={(e) => upload(s.token, e.target)} />
                        </label>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && <tr><td colSpan="6" className="cell-sub">No shared links.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
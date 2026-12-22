import { useCallback, useEffect, useMemo, useState } from "react";
import { api, apiUpload } from "./api";
import { DEPARTMENTS, LEVELS, formatDate } from "./config";
import { Icon } from "./icons";
import DeleteButton from "./DeleteButton";
import { useFileViewer } from "./FileViewer";
import { useDeletions } from "./deletions";
import { LevelBadge, Notice } from "./ui";
import "./Login.css";

export default function DocumentsPage({ user }) {
  const [docs, setDocs] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [sensitivity, setSensitivity] = useState("internal");
  const [department, setDepartment] = useState("");
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [shared, setShared] = useState(false);
  const [expiry, setExpiry] = useState("");
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const canUpload = user.role === "admin" || user.role === "manager";
  const { requests: deleteRequests } = useDeletions(docs);
  const canShare = user.role === "admin";

  async function loadDocs() {
    try {
      const data = await api("/api/documents/");
      setDocs(data.documents);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDocs();
  }, []);

  async function handleUpload(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      const form = new FormData();
      form.append("title", title);
      form.append("description", description);
      form.append("sensitivity", sensitivity);
      form.append("department", department);
      form.append("file", file);
      form.append("shared_externally", shared ? "true" : "false");
      if (shared && expiry) form.append("external_expires_at", expiry);
      await apiUpload("/api/documents/", form);
      setMessage(`Uploaded "${title}"`);
      setTitle("");
      setDescription("");
      setSensitivity("internal");
      setDepartment("");
      setFile(null);
      setFileKey((k) => k + 1);
      setShared(false);
      setExpiry("");
      await loadDocs();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const showError = useCallback((err) => setError(err.message), []);
  const { openFile, viewer } = useFileViewer({ onError: showError, onSaved: loadDocs });

  function handleOpen(d) {
    setError("");
    setMessage("");
    // The admin can edit everything, other people only what they uploaded
    const canEdit = user.role === "admin" || d.owner === user.email;
    openFile({ title: d.title, filename: d.filename, fileUrl: `/api/documents/${d.id}/download/`,
               updateUrl: canEdit ? `/api/documents/${d.id}/update/` : "" });
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter(
      (d) =>
        (level === "all" || d.sensitivity === level) &&
        (!q || (d.title + " " + d.description).toLowerCase().includes(q))
    );
  }, [docs, query, level]);

  return (
    <>
      {viewer}
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {canUpload && (
        <section className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Upload a document</h3>
              <p className="card-sub">
                Level and department decide who can open the file, together with the access policies.
              </p>
            </div>
          </div>
          <form className="form-grid" onSubmit={handleUpload}>
            <div className="field">
              <label htmlFor="d-title">Title</label>
              <input id="d-title" className="input" type="text" value={title}
                     onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="d-level">Sensitivity</label>
              <select id="d-level" className="input" value={sensitivity}
                      onChange={(e) => setSensitivity(e.target.value)}>
                {LEVELS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="d-dept">Department</label>
              <select id="d-dept" className="input" value={department}
                      onChange={(e) => setDepartment(e.target.value)}>
                <option value="">All departments</option>
                {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="d-desc">Description (optional)</label>
              <input id="d-desc" className="input" type="text" value={description}
                     onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="field span-2">
              <label htmlFor="d-file">File (PDF, DOCX, XLSX, TXT, PNG, JPG - up to 10 MB)</label>
              <input id="d-file" key={fileKey} className="input file" type="file"
                     onChange={(e) => setFile(e.target.files[0] || null)} required />
            </div>
            {canShare && (
              <>
                <label className="check">
                  <input type="checkbox" checked={shared}
                         onChange={(e) => setShared(e.target.checked)} />
                  Share with external viewers
                </label>
                <div className="field">
                  <label htmlFor="d-expiry">External access ends (optional)</label>
                  <input id="d-expiry" className="input" type="date" value={expiry}
                         disabled={!shared} onChange={(e) => setExpiry(e.target.value)} />
                </div>
              </>
            )}
            <div className="form-actions span-2">
              <button className="btn btn-primary" type="submit" disabled={saving}>
                <Icon name="upload" size={16} /> {saving ? "Uploading..." : "Upload document"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Documents</h3>
            <p className="card-sub">{filtered.length} of {docs.length} shown</p>
          </div>
          <div className="toolbar">
            <div className="search">
              <Icon name="search" size={16} />
              <input className="input" placeholder="Search documents" value={query}
                     onChange={(e) => setQuery(e.target.value)} />
            </div>
            <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="all">All levels</option>
              {LEVELS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Title</th><th>Level</th><th>Department</th><th>Owner</th>
                <th>External</th><th>Uploaded</th><th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="7" className="cell-sub">Loading...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="7" className="cell-sub">No documents available for you.</td></tr>
              ) : (
                filtered.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <div className="cell-main">{d.title}</div>
                      {d.description && <div className="cell-sub">{d.description}</div>}
                    </td>
                    <td><LevelBadge level={d.sensitivity} /></td>
                    <td>{d.department || "All"}</td>
                    <td>{d.owner}</td>
                    <td>
                      {d.shared_externally
                        ? (d.external_expires_at ? "Until " + formatDate(d.external_expires_at) : "Yes")
                        : "No"}
                    </td>
                    <td className="mono">{formatDate(d.created_at)}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => handleOpen(d)}>
                          <Icon name="eye" size={15} /> Open
                        </button>
                        <DeleteButton user={user} doc={d} requests={deleteRequests}
                                      onDone={(text) => { setError(""); setMessage(text); loadDocs(); }} />
                      </div>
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
import { useEffect, useState } from "react";
import { api, apiUpload, downloadFile } from "./api";
import { COMPANY } from "./config";
import "./Login.css";

const SENSITIVITY = [
  ["public", "Public"],
  ["internal", "Internal"],
  ["confidential", "Confidential"],
  ["restricted", "Restricted"],
];
const LABEL = Object.fromEntries(SENSITIVITY);

export default function DocumentsPage({ user, onBack }) {
  const [docs, setDocs] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [sensitivity, setSensitivity] = useState("internal");
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [shared, setShared] = useState(false);
  const [expiry, setExpiry] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const canUpload = user.role === "admin" || user.role === "manager";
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
      form.append("file", file);
      form.append("shared_externally", shared ? "true" : "false");
      if (shared && expiry) form.append("external_expires_at", expiry);
      await apiUpload("/api/documents/", form);
      setMessage(`Uploaded "${title}"`);
      setTitle("");
      setDescription("");
      setSensitivity("internal");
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

  async function handleDownload(d) {
    setError("");
    setMessage("");
    try {
      await downloadFile(`/api/documents/${d.id}/download/`, d.filename);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="login-page">
      <div className="wide-card">
        <div className="top-row">
          <div>
            <p className="company">{COMPANY}</p>
            <h1>Documents</h1>
          </div>
          <button className="btn-small" onClick={onBack}>Back</button>
        </div>

        {error && <div className="error-box">{error}</div>}
        {message && <div className="success-box">{message}</div>}

        {canUpload && (
          <form className="doc-form" onSubmit={handleUpload}>
            <input type="text" placeholder="Title" value={title}
                   onChange={(e) => setTitle(e.target.value)} required />
            <select value={sensitivity} onChange={(e) => setSensitivity(e.target.value)}>
              {SENSITIVITY.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <input className="full" type="text" placeholder="Description (optional)"
                   value={description} onChange={(e) => setDescription(e.target.value)} />
            <input className="full" key={fileKey} type="file"
                   onChange={(e) => setFile(e.target.files[0] || null)} required />
            {canShare && (
              <>
                <label className="check">
                  <input type="checkbox" checked={shared}
                         onChange={(e) => setShared(e.target.checked)} />
                  Share with external viewers
                </label>
                <input type="date" value={expiry} disabled={!shared}
                       onChange={(e) => setExpiry(e.target.value)}
                       title="Access ends on this date (optional)" />
              </>
            )}
            <button className="login-btn full" type="submit" disabled={saving}>
              {saving ? "UPLOADING..." : "UPLOAD DOCUMENT"}
            </button>
          </form>
        )}

        <div className="table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th>Title</th><th>Level</th><th>Owner</th><th>External</th><th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="5">Loading...</td></tr>
              ) : docs.length === 0 ? (
                <tr><td colSpan="5">No documents available for your role.</td></tr>
              ) : (
                docs.map((d) => (
                  <tr key={d.id}>
                    <td>{d.title}</td>
                    <td><span className="badge">{LABEL[d.sensitivity]}</span></td>
                    <td>{d.owner}</td>
                    <td>
                      {d.shared_externally
                        ? (d.external_expires_at
                            ? `Until ${new Date(d.external_expires_at).toLocaleDateString()}`
                            : "Yes")
                        : "No"}
                    </td>
                    <td>
                      <button className="link-btn" onClick={() => handleDownload(d)}>
                        Download
                      </button>
                    </td>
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
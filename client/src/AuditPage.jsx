import { useEffect, useState } from "react";
import { api } from "./api";
import { formatTime } from "./config";
import { Icon } from "./icons";
import { Notice, ResultBadge } from "./ui";
import "./Login.css";

export default function AuditPage() {
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [check, setCheck] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);

  async function load() {
    try {
      const data = await api("/api/audit/");
      setEntries(data.entries);
      setTotal(data.total);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleVerify() {
    setError("");
    setVerifying(true);
    try {
      setCheck(await api("/api/audit/verify/"));
    } catch (err) {
      setError(err.message);
    } finally {
      setVerifying(false);
    }
  }

  const shown = onlyIssues
    ? entries.filter((e) => e.result === "denied" || e.result === "failed")
    : entries;

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {check && check.ok && (
        <Notice kind="success">
          Chain intact: {check.checked} entries checked, no tampering found.
        </Notice>
      )}
      {check && !check.ok && (
        <Notice kind="error">
          Tampering detected at entry #{check.broken_at_id}. Entries before it are valid.
        </Notice>
      )}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Activity log</h3>
            <p className="card-sub">
              {total} entries in total, newest 100 shown. Each entry carries the hash of the previous one.
            </p>
          </div>
          <div className="toolbar">
            <label className="check">
              <input type="checkbox" checked={onlyIssues}
                     onChange={(e) => setOnlyIssues(e.target.checked)} />
              Only denied or failed
            </label>
            <button className="btn btn-ghost btn-sm" onClick={handleVerify} disabled={verifying}>
              <Icon name="shield" size={16} /> {verifying ? "Checking..." : "Verify integrity"}
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>#</th><th>Time</th><th>User</th><th>Action</th>
                <th>Target</th><th>Result</th><th>IP</th><th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="8" className="cell-sub">Loading...</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan="8" className="cell-sub">No entries to show.</td></tr>
              ) : (
                shown.map((e) => (
                  <tr key={e.id}>
                    <td className="mono">{e.id}</td>
                    <td className="mono">{formatTime(e.timestamp)}</td>
                    <td>{e.user_email || "-"}</td>
                    <td>{e.action}</td>
                    <td className="cell-sub">{e.target || "-"}</td>
                    <td><ResultBadge result={e.result} /></td>
                    <td className="mono">{e.ip_address || "-"}</td>
                    <td className="mono">{e.entry_hash.slice(0, 8)}</td>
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
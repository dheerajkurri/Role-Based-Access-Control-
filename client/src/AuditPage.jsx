import { useEffect, useState } from "react";
import { api } from "./api";
import { COMPANY } from "./config";
import "./Login.css";

export default function AuditPage({ onBack }) {
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [check, setCheck] = useState(null);
  const [verifying, setVerifying] = useState(false);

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

  const good = (r) => r === "success" || r === "allowed";

  return (
    <div className="login-page">
      <div className="wide-card">
        <div className="top-row">
          <div>
            <p className="company">{COMPANY}</p>
            <h1>Audit Log</h1>
          </div>
          <button className="btn-small" onClick={onBack}>Back</button>
        </div>

        {error && <div className="error-box">{error}</div>}

        <div className="verify-row">
          <button className="btn-outline" style={{ width: "auto", padding: "10px 18px" }}
                  onClick={handleVerify} disabled={verifying}>
            {verifying ? "CHECKING..." : "VERIFY LOG INTEGRITY"}
          </button>
          <span className="hash">{total} entries in total, newest 100 shown</span>
        </div>

        {check && check.ok && (
          <div className="success-box">
            Chain intact: {check.checked} entries checked, no tampering found.
          </div>
        )}
        {check && !check.ok && (
          <div className="error-box">
            Tampering detected at entry #{check.broken_at_id}. Entries before it are valid.
          </div>
        )}

        <div className="table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th>#</th><th>Time</th><th>User</th><th>Action</th>
                <th>Target</th><th>Result</th><th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="7">Loading...</td></tr>
              ) : entries.map((e) => (
                <tr key={e.id}>
                  <td>{e.id}</td>
                  <td>{new Date(e.timestamp).toLocaleString()}</td>
                  <td>{e.user_email || "-"}</td>
                  <td>{e.action}</td>
                  <td>{e.target || "-"}</td>
                  <td>
                    <span className={"badge " + (good(e.result) ? "ok" : "bad")}>{e.result}</span>
                  </td>
                  <td className="hash">{e.entry_hash.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
import { useEffect, useState } from "react";
import { api } from "./api";
import { COMPANY } from "./config";
import "./Login.css";

export default function AlertsPage({ onBack }) {
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api("/api/alerts/")
      .then((data) => setAlerts(data.alerts))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="login-page">
      <div className="wide-card">
        <div className="top-row">
          <div>
            <p className="company">{COMPANY}</p>
            <h1>Security Alerts</h1>
          </div>
          <button className="btn-small" onClick={onBack}>Back</button>
        </div>

        {error && <div className="error-box">{error}</div>}
        <p className="hash">Rule-based alerts from the last 24 hours, computed from the audit log.</p>

        <div className="table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th>Severity</th><th>Rule</th><th>User</th><th>Detail</th><th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="5">Loading...</td></tr>
              ) : alerts.length === 0 ? (
                <tr><td colSpan="5">No alerts in the last 24 hours.</td></tr>
              ) : (
                alerts.map((a, i) => (
                  <tr key={i}>
                    <td>
                      <span className={"badge " + (a.severity === "high" ? "bad" : "warn")}>
                        {a.severity}
                      </span>
                    </td>
                    <td>{a.rule}</td>
                    <td>{a.user_email}</td>
                    <td>{a.detail}</td>
                    <td>{new Date(a.last_seen).toLocaleString()}</td>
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
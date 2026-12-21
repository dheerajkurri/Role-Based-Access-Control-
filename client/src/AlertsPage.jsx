import { useEffect, useState } from "react";
import { api } from "./api";
import { formatTime } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

export default function AlertsPage() {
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
    <>
      {error && <Notice kind="error">{error}</Notice>}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Security alerts</h3>
            <p className="card-sub">
              Rule-based alerts from the last 24 hours, computed from the tamper-evident audit log.
            </p>
          </div>
        </div>

        {!loading && alerts.length === 0 ? (
          <div className="empty">
            <Icon name="check" size={36} />
            <div>No alerts in the last 24 hours.</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Severity</th><th>Rule</th><th>User</th><th>Detail</th><th>Last seen</th></tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="5" className="cell-sub">Loading...</td></tr>
                ) : (
                  alerts.map((a, i) => (
                    <tr key={i}>
                      <td>
                        <span className={"badge " + (a.severity === "high" ? "bad" : "warn")}>
                          {a.severity}
                        </span>
                      </td>
                      <td className="cell-main">{a.rule}</td>
                      <td>{a.user_email}</td>
                      <td className="cell-sub">{a.detail}</td>
                      <td className="mono">{formatTime(a.last_seen)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
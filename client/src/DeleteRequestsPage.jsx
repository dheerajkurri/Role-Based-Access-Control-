import { useState } from "react";
import { api } from "./api";
import { formatTime } from "./config";
import { deletionsChanged, useDeletions } from "./deletions";
import { Icon } from "./icons";
import { LevelBadge, Notice } from "./ui";
import "./Deletions.css";

const TONE = { pending: "warn", approved: "ok", rejected: "bad" };

export default function DeleteRequestsPage({ user }) {
  const { requests, pending, loading, error: loadError } = useDeletions();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = user.role === "admin";

  async function decide(r, action) {
    if (action === "approve" &&
        !window.confirm(`Delete "${r.document_title}" for everyone? This cannot be undone.`)) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await api(`/api/delete-requests/${r.id}/${action}/`, { method: "POST", body: "{}" });
      setMessage(action === "approve"
        ? `Approved. "${r.document_title}" was deleted.`
        : `Rejected. "${r.document_title}" was kept.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      deletionsChanged();
    }
  }

  return (
    <>
      {(error || loadError) && <Notice kind="error">{error || loadError}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">{isAdmin ? "Delete requests" : "My delete requests"}</h3>
            <p className="card-sub">
              {isAdmin
                ? `${pending} waiting for your decision. A document is deleted only when you approve.`
                : "An admin approves or rejects each request."}
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>{isAdmin && <th>Requested by</th>}<th>Reason</th>
                <th>Requested</th><th>Status</th>{isAdmin && <th></th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="6" className="cell-sub">Loading...</td></tr>
              ) : requests.length === 0 ? (
                <tr><td colSpan="6" className="cell-sub">No delete requests.</td></tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="cell-main">{r.document_title}</div>
                      {r.sensitivity && <LevelBadge level={r.sensitivity} />}
                    </td>
                    {isAdmin && <td>{r.requested_by}</td>}
                    <td className="cell-sub reason">{r.reason || "-"}</td>
                    <td className="mono">{formatTime(r.created_at)}</td>
                    <td>
                      <span className={"badge " + TONE[r.status]}>{r.status}</span>
                      {r.decided_by && <div className="cell-sub">by {r.decided_by}</div>}
                    </td>
                    {isAdmin && (
                      <td>
                        {r.status === "pending" && (
                          <div className="row-actions">
                            <button className="btn btn-danger btn-sm" disabled={busy}
                                    onClick={() => decide(r, "approve")}>
                              <Icon name="trash" size={15} /> Approve and delete
                            </button>
                            <button className="btn btn-ghost btn-sm" disabled={busy}
                                    onClick={() => decide(r, "reject")}>
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    )}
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
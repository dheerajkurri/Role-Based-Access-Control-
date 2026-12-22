import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { deletionsChanged } from "./deletions";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Deletions.css";

// Admin: deletes the document. Everyone else: sends a request to the admin.
export default function DeleteButton({ user, doc, requests, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isAdmin = user.role === "admin";
  const waiting = !isAdmin &&
    requests.some((r) => r.document_id === doc.id && r.status === "pending");

  if (waiting) return <span className="badge warn">Delete requested</span>;

  function close() {
    if (busy) return;
    setOpen(false);
    setReason("");
    setError("");
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (isAdmin) {
        await api(`/api/documents/${doc.id}/`, { method: "DELETE" });
      } else {
        await api(`/api/documents/${doc.id}/delete-request/`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        });
      }
      setOpen(false);
      setReason("");
      deletionsChanged();
      onDone(isAdmin
        ? `Deleted "${doc.title}"`
        : `Request sent. "${doc.title}" stays until an admin approves it.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn btn-ghost btn-sm btn-delete" type="button" onClick={() => setOpen(true)}>
        <Icon name="trash" size={15} /> {isAdmin ? "Delete" : "Request delete"}
      </button>

      {open && createPortal(
        <div className="modal-back" onClick={close}
             onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          <form className="card modal" role="dialog" aria-modal="true" aria-label="Delete document"
                onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h3 className="card-title">
              {isAdmin ? "Delete this document?" : "Ask the admin to delete this document?"}
            </h3>
            <p className="cell-main">{doc.title}</p>
            <p className="card-sub">
              {isAdmin
                ? "The document and its file are removed for everyone. This cannot be undone."
                : "Nothing is deleted until an admin approves your request."}
            </p>
            {error && <Notice kind="error">{error}</Notice>}
            {!isAdmin && (
              <div className="field">
                <label htmlFor="del-reason">Reason (optional)</label>
                <input id="del-reason" className="input" type="text" maxLength={300} autoFocus
                       value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            )}
            <div className="modal-actions">
              <button className="btn btn-ghost" type="button" onClick={close} autoFocus={isAdmin}>
                Cancel
              </button>
              <button className={"btn " + (isAdmin ? "btn-danger" : "btn-primary")}
                      type="submit" disabled={busy}>
                {busy ? "Working..." : isAdmin ? "Delete" : "Send request"}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </>
  );
}
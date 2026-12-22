import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, apiUpload, fetchFile } from "./api";
import { Icon } from "./icons";
import "./FileViewer.css";

const PdfView = lazy(() => import("./PdfView"));
const WordView = lazy(() => import("./WordView"));
const ExcelView = lazy(() => import("./ExcelView"));

const extOf = (name) => name.slice(name.lastIndexOf(".")).toLowerCase();
const EDITABLE = [".txt", ".docx", ".xlsx"];
const KEEP_ALIVE = 5 * 60 * 1000;

function ImageView({ blob, title }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url && <img className="fv-image" src={url} alt={title} />;
}

function TextView({ blob, editing, register, onDirty }) {
  const [text, setText] = useState(null);
  useEffect(() => {
    let live = true;
    blob.arrayBuffer().then((data) => {
      const b = new Uint8Array(data);
      const wide = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : "";
      let out;
      try { out = new TextDecoder(wide || "utf-8", { fatal: true }).decode(b); }
      catch { out = new TextDecoder("windows-1252").decode(b); }
      if (live) setText(out);
    });
    return () => { live = false; };
  }, [blob]);
  useEffect(() => { register(async () => new Blob([text], { type: "text/plain" })); });
  if (text === null) return <div className="fv-center">Opening...</div>;
  return editing
    ? <textarea className="fv-text" autoFocus aria-label="Text" value={text}
                onChange={(e) => { setText(e.target.value); onDirty(); }} />
    : <pre className="fv-text">{text}</pre>;
}

// The file is loaded by the click, before the window opens, so each open is recorded once.
// file: { title, filename, fileUrl, updateUrl or "" when read only }
export function useFileViewer({ onError, onSaved }) {
  const [open, setOpen] = useState(null);
  const openFile = useCallback(async (file) => {
    try {
      setOpen({ ...file, blob: await fetchFile(file.fileUrl) });
      return true;
    } catch (err) {
      onError(err);
      return false;
    }
  }, [onError]);
  const viewer = open && <FileViewer key={open.fileUrl} file={open} onSaved={onSaved} onClose={() => setOpen(null)} />;
  return { openFile, viewer };
}

function FileViewer({ file, onSaved, onClose }) {
  const [blob, setBlob] = useState(file.blob);
  const [filename, setFilename] = useState(file.filename);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(null);          // { text, error }
  const [failed, setFailed] = useState("");
  const [round, setRound] = useState(0);           // a new number opens the file again
  const make = useRef(null);
  const typed = useRef(false);
  const ext = extOf(filename);
  const canEdit = Boolean(file.updateUrl);

  const register = useCallback((fn) => { make.current = fn; }, []);
  const onDirty = useCallback(() => { typed.current = true; setDirty(true); setNote(null); }, []);
  const onError = useCallback((text, small) => (small ? setNote({ text, error: true }) : setFailed(text)), []);

  // Typing does not contact the server, so tell it now and then that someone is working
  useEffect(() => {
    if (!editing) return;
    const timer = setInterval(() => {
      if (typed.current) { typed.current = false; api("/api/me/").catch(() => {}); }
    }, KEEP_ALIVE);
    return () => clearInterval(timer);
  }, [editing]);

  useEffect(() => {
    const warn = (e) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const discard = () => !dirty || window.confirm("Close without saving your changes?");
  const close = () => { if (!saving && discard()) onClose(); };
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });
  useEffect(() => {
    const key = (e) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", key);
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = before; };
  }, []);

  async function send(next, name) {
    const form = new FormData();
    form.append("file", next, name);
    form.append("base", filename);
    const saved = await apiUpload(file.updateUrl, form);
    setBlob(next);
    setFilename(saved.filename);
    setEditing(false);
    setDirty(false);
    setFailed("");
    setRound((n) => n + 1);
    setNote({ text: "Saved" });
    onSaved?.();
  }

  async function run(work) {
    setSaving(true);
    setNote(null);
    try { await work(); }
    catch (err) { setNote({ text: err.message, error: true }); }
    finally { setSaving(false); }
  }

  const save = () => run(async () => {
    const next = await make.current();
    if (next) await send(next, filename);
  });

  function cancel() {
    if (!discard()) return;
    setEditing(false);
    setDirty(false);
    setNote(null);
    setRound((n) => n + 1);
  }

  function replace(input) {
    const next = input.files[0];
    input.value = "";
    if (next && window.confirm(`Replace "${file.title}" with ${next.name}?`)) run(() => send(next, next.name));
  }

  const props = { blob, editing, register, onDirty, onError, title: file.title };
  const View = { ".pdf": PdfView, ".docx": WordView, ".xlsx": ExcelView, ".txt": TextView }[ext] || ImageView;

  return createPortal(
    <div className="fv" role="dialog" aria-modal="true" aria-label={file.title}
         onContextMenu={(e) => { if (!editing) e.preventDefault(); }}>
      <div className="fv-bar">
        <div className="fv-title">{file.title}
          <small>{editing ? "Editing" : canEdit ? "You can edit this file" : "Read only"}</small>
        </div>
        {editing ? (
          <>
            <button className="btn btn-primary btn-sm" disabled={saving || !dirty} onClick={save}>
              {saving ? "Saving..." : "Save"}
            </button>
            <button className="btn btn-ghost btn-sm" disabled={saving} onClick={cancel}>Cancel</button>
          </>
        ) : canEdit && (
          <>
            {EDITABLE.includes(ext) && !failed && (
              <button className="btn btn-primary btn-sm" onClick={() => { setNote(null); setEditing(true); }}>Edit</button>
            )}
            <label className="btn btn-ghost btn-sm">
              <Icon name="upload" size={15} /> Replace file
              <input type="file" hidden accept={ext} disabled={saving} onChange={(e) => replace(e.target)} />
            </label>
          </>
        )}
        <button className="btn btn-ghost btn-sm" disabled={saving} onClick={close}>Close</button>
      </div>
      {note && <div className={"fv-note" + (note.error ? " error" : "")} role="status">{note.text}</div>}
      <div className="fv-body">
        {failed ? <div className="fv-center">{failed}</div> : (
          <Suspense fallback={<div className="fv-center">Opening...</div>}>
            <View key={round} {...props} />
          </Suspense>
        )}
      </div>
    </div>, document.body);
}

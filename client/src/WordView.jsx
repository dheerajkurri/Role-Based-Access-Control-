import { useEffect, useRef, useState } from "react";
import { WordFile } from "./word";

// The frame has no "allow-scripts", so nothing inside a document can ever run
export default function WordView({ blob, editing, register, onDirty, onError }) {
  const frame = useRef(null);
  const [file, setFile] = useState(null);

  useEffect(() => {
    let live = true;
    WordFile.open(blob, frame.current, () => live).then((f) => { if (live) setFile(f); })
      .catch(() => live && onError("This Word file cannot be shown here."));
    return () => { live = false; };
  }, [blob, onError]);

  useEffect(() => {
    if (!file || !editing) return;
    file.startEditing(onDirty);
    register(() => file.save());
  }, [file, editing, register, onDirty]);

  return (
    <>
      {editing && file?.locked > 0 && (
        <div className="fv-note">
          Click a dashed box to type. {file.locked} part(s) with tabs, fields or text boxes can only be read here.
        </div>
      )}
      {!file && <div className="fv-center">Opening...</div>}
      <iframe ref={frame} className="fv-frame" title="Document" sandbox="allow-same-origin" />
    </>
  );
}

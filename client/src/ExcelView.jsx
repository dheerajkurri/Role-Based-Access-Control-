import { useEffect, useState } from "react";
import { Workbook, colName } from "./excel";

const MAX_ROWS = 1000, MAX_COLS = 60;

export default function ExcelView({ blob, editing, register, onDirty, onError }) {
  const [book, setBook] = useState(null);
  const [active, setActive] = useState(0);
  const [cell, setCell] = useState(null);      // the cell being typed in: { row, col, text }
  const [, redraw] = useState(0);

  useEffect(() => {
    let live = true;
    Workbook.open(blob).then((b) => { if (live) setBook(b); })
      .catch(() => live && onError("This Excel file cannot be shown here."));
    return () => { live = false; };
  }, [blob, onError]);

  function commit(next) {
    if (!cell) return true;
    try {
      if (book.setCell(book.sheets[active], cell.row, cell.col, cell.text)) onDirty();
    } catch (err) {
      onError(err.message, true);
      return false;
    }
    setCell(next || null);
    redraw((n) => n + 1);
    return true;
  }

  useEffect(() => {
    register(async () => {
      if (!commit()) return null;
      return book.save();
    });
  });

  if (!book) return <div className="fv-center">Opening...</div>;
  const sheet = book.sheets[active];
  if (!sheet) return <div className="fv-center">This file has no sheets.</div>;
  const rows = Math.min(MAX_ROWS, Math.max(sheet.rows + (editing ? 10 : 0), 1));
  const cols = Math.min(MAX_COLS, Math.max(sheet.cols + (editing ? 2 : 0), 1));
  const at = (row, col) => ({ row, col, text: book.editText(sheet.cells.get(`${row},${col}`)) });

  function onKey(e) {
    if (e.key === "Escape") { e.stopPropagation(); setCell(null); return; }
    const move = e.key === "Enter" ? [1, 0] : e.key === "Tab" ? [0, e.shiftKey ? -1 : 1] : null;
    if (!move) return;
    e.preventDefault();
    const row = cell.row + move[0], col = cell.col + move[1];
    const ok = row <= rows && col >= 1 && col <= cols && book.canEdit(sheet, row, col);
    commit(ok ? at(row, col) : null);
  }

  return (
    <>
      {(sheet.rows > MAX_ROWS || sheet.cols > MAX_COLS) && (
        <div className="fv-note">Only the first {MAX_ROWS} rows and {MAX_COLS} columns are shown. Saving keeps the rest.</div>
      )}
      <div className="fv-sheet">
        <table>
          <thead><tr><th></th>{Array.from({ length: cols }, (_, c) => <th key={c}>{colName(c + 1)}</th>)}</tr></thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r}>
                <th>{r + 1}</th>
                {Array.from({ length: cols }, (_, c) => {
                  const row = r + 1, col = c + 1, item = sheet.cells.get(`${row},${col}`);
                  if (cell && cell.row === row && cell.col === col) {
                    return (
                      <td key={c}>
                        <input autoFocus aria-label={colName(col) + row} value={cell.text} onKeyDown={onKey}
                               onChange={(e) => { setCell({ ...cell, text: e.target.value }); onDirty(); }}
                               onBlur={() => commit()} />
                      </td>
                    );
                  }
                  const can = editing && book.canEdit(sheet, row, col);
                  const kind = [typeof item?.value === "number" ? "num" : "", can ? "can" : "",
                                editing && item?.formula != null ? "fx" : "", item?.old ? "old" : ""].join(" ");
                  return (
                    <td key={c} className={kind} title={item?.formula != null ? "=" + item.formula : undefined}
                        onClick={can ? () => setCell(at(row, col)) : undefined}>{book.text(item)}</td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="fv-tabs">
        {book.sheets.map((s, i) => !s.hidden && (
          <button key={s.name} className={i === active ? "on" : ""}
                  onClick={() => { if (commit()) setActive(i); }}>{s.name}</button>
        ))}
      </div>
    </>
  );
}

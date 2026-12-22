import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// A page is drawn only when it comes near the screen, so long files open quickly
function Page({ pdf, number, size }) {
  const box = useRef(null);
  const [ratio, setRatio] = useState(size.height / size.width);

  useEffect(() => {
    let task, live = true;
    const watcher = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      watcher.disconnect();
      const page = await pdf.getPage(number);
      if (!live) return;
      const plain = page.getViewport({ scale: 1 });
      setRatio(plain.height / plain.width);
      const scale = (box.current.clientWidth / plain.width) * Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = page.render({ canvas, viewport });
      try {
        await task.promise;
        if (live) box.current.replaceChildren(canvas);
      } catch { /* the window was closed while drawing */ }
    }, { rootMargin: "800px" });
    watcher.observe(box.current);
    return () => { live = false; watcher.disconnect(); task?.cancel(); };
  }, [pdf, number]);

  return <div ref={box} className="fv-page" style={{ width: 900, aspectRatio: String(1 / ratio) }}
              role="img" aria-label={`Page ${number}`} />;
}

export default function PdfView({ blob, onError }) {
  const [view, setView] = useState(null);

  useEffect(() => {
    let live = true, loading;
    (async () => {
      try {
        loading = pdfjs.getDocument({ data: await blob.arrayBuffer() });
        const pdf = await loading.promise;
        const size = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (live) setView({ pdf, size });
      } catch (err) {
        if (live) onError(err?.name === "PasswordException" ? "This PDF is protected with its own password."
                                                            : "This PDF cannot be shown here.");
      }
    })();
    return () => { live = false; loading?.destroy(); };
  }, [blob, onError]);

  if (!view) return <div className="fv-center">Opening...</div>;
  return (
    <div className="fv-pages">
      {Array.from({ length: view.pdf.numPages }, (_, i) => (
        <Page key={i} pdf={view.pdf} number={i + 1} size={view.size} />
      ))}
    </div>
  );
}

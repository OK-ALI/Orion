import { useEffect, useMemo, useRef, useState } from "react";
import { getLibraryMediaType } from "../../shared/utils/library";
import {
  buildMyListExchangeFile,
  decodeMyListExchangeFile,
  exchangeFilename,
  EXCHANGE_MIME,
  myListRecordKey,
} from "./libraryExchangeDesktop";

export default function LibraryExchangeDialog({ saved = [], onImportItem, onClose }) {
  const [tab, setTab] = useState("share");
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [importPreview, setImportPreview] = useState(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const savedKeys = useMemo(
    () => new Set(saved.map((item) => myListRecordKey(getLibraryMediaType(item), Number(item?.id)))),
    [saved],
  );

  const toggleKey = (key) => {
    setError("");
    setStatus("");
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedKeys(new Set(saved.map((item) => myListRecordKey(getLibraryMediaType(item), Number(item?.id)))));
  };

  const clearSelection = () => setSelectedKeys(new Set());

  const handleExport = () => {
    setError("");
    setStatus("");
    const chosen = selectedKeys.size > 0
      ? saved.filter((item) => selectedKeys.has(myListRecordKey(getLibraryMediaType(item), Number(item?.id))))
      : saved;
    if (chosen.length === 0) {
      setError("Save at least one title in My List before sharing.");
      return;
    }
    try {
      const { text, count } = buildMyListExchangeFile(chosen, "my-list");
      const filename = exchangeFilename(count, chosen[0]?.title || chosen[0]?.name || "");
      const blob = new Blob([text], { type: EXCHANGE_MIME });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`Saved ${filename} (${count} ${count === 1 ? "title" : "titles"}). Viewing activity stays private.`);
    } catch (err) {
      setError(err?.message || "Could not create Orion file.");
    }
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setError("");
    setStatus("");
    setImportPreview(null);
    if (!file) return;
    try {
      const text = await file.text();
      const decoded = decodeMyListExchangeFile(text);
      const additions = decoded.items.filter((item) => !savedKeys.has(myListRecordKey(item.media_type, item.id)));
      setImportPreview({
        filename: file.name,
        total: decoded.items.length,
        existing: decoded.items.length - additions.length,
        additions,
      });
    } catch (err) {
      setError(err?.message || "Could not read this Orion file.");
    }
  };

  const handleCommitImport = () => {
    if (!importPreview || !onImportItem) return;
    let added = 0;
    for (const item of importPreview.additions) {
      if (!savedKeys.has(myListRecordKey(item.media_type, item.id))) {
        onImportItem(item);
        added += 1;
      }
    }
    setStatus(`Added ${added} new ${added === 1 ? "title" : "titles"} to My List. Already-saved titles stayed untouched.`);
    setImportPreview(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share or import Orion Library"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 900,
        background: "var(--media-scrim, var(--bg-base))",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 560,
          maxHeight: "82vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: 16,
          border: "1px solid var(--border)",
          background: "var(--bg-elevated)",
          color: "var(--text-primary)",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>Share & Import Library</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              Compatible with Orion Mobile & Desktop .orion.json files.
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose} aria-label="Close">Close</button>
        </div>

        <div style={{ display: "flex", gap: 8, padding: "12px 20px", borderBottom: "1px solid var(--border)" }}>
          <button type="button" className={tab === "share" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setTab("share"); setError(""); setStatus(""); }}>
            Share stories
          </button>
          <button type="button" className={tab === "import" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setTab("import"); setError(""); setStatus(""); }}>
            Import .orion.json
          </button>
        </div>

        <div style={{ padding: 20, overflowY: "auto", flex: 1 }}>
          {tab === "share" ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  {selectedKeys.size > 0 ? `${selectedKeys.size} selected` : `All ${saved.length} titles will be exported`}
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={selectAll}>Select all</button>
                  <button type="button" className="btn btn-secondary" onClick={clearSelection}>Clear</button>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto", marginBottom: 16 }}>
                {saved.length === 0 ? (
                  <div style={{ fontSize: 13, color: "var(--text-muted)", padding: "16px 0" }}>Your My List is empty.</div>
                ) : saved.map((item) => {
                  const key = myListRecordKey(getLibraryMediaType(item), Number(item?.id));
                  const checked = selectedKeys.has(key);
                  return (
                    <label key={key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 10, border: checked ? "1px solid var(--accent)" : "1px solid var(--border)", background: checked ? "var(--accent-soft)" : "var(--bg-surface)", cursor: "pointer" }}>
                      <input type="checkbox" checked={checked} onChange={() => toggleKey(key)} />
                      <span style={{ fontSize: 13, flex: 1 }}>{item.title || item.name}</span>
                      <span style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase" }}>{getLibraryMediaType(item)}</span>
                    </label>
                  );
                })}
              </div>
              <button type="button" className="btn btn-primary" disabled={saved.length === 0} onClick={handleExport}>
                Save .orion.json file
              </button>
            </>
          ) : (
            <>
              <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55, marginTop: 0 }}>
                Choose a received <strong>.orion.json</strong> recommendation file from Orion Mobile or Desktop. You can preview what will be added before confirming.
              </p>
              <input ref={fileInputRef} type="file" accept=".json,application/json,application/vnd.orion.library+json" onChange={handleFileChange} style={{ display: "none" }} />
              <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
                Choose .orion.json file
              </button>
              {importPreview && (
                <div style={{ marginTop: 16, padding: 14, borderRadius: 12, border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>{importPreview.filename}</div>
                  <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6 }}>
                    {importPreview.total} total · <strong>{importPreview.additions.length} new</strong> · {importPreview.existing} already in My List
                  </div>
                  {importPreview.additions.length > 0 && (
                    <ul style={{ margin: "10px 0 12px", paddingLeft: 18, fontSize: 12, color: "var(--text-secondary)", maxHeight: 140, overflowY: "auto" }}>
                      {importPreview.additions.slice(0, 20).map((item) => (
                        <li key={myListRecordKey(item.media_type, item.id)}>{item.title}</li>
                      ))}
                      {importPreview.additions.length > 20 && <li>…and {importPreview.additions.length - 20} more</li>}
                    </ul>
                  )}
                  <button type="button" className="btn btn-primary" disabled={importPreview.additions.length === 0 || !onImportItem} onClick={handleCommitImport}>
                    Add {importPreview.additions.length} to My List
                  </button>
                </div>
              )}
            </>
          )}
          {error && <div role="alert" style={{ marginTop: 12, fontSize: 12, color: "var(--accent)" }}>{error}</div>}
          {status && <div role="status" style={{ marginTop: 12, fontSize: 12, color: "var(--text-secondary)" }}>{status}</div>}
        </div>
      </div>
    </div>
  );
}

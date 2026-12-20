import { useEffect, useState } from "react";
import { isElectron } from "../../../services/settingsStore";

export function AppIconSection() {
  const [icons, setIcons] = useState([]);
  const [selectedId, setSelectedId] = useState("classic");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const canSwitch = isElectron && typeof window.electron?.listAppIcons === "function";

  useEffect(() => {
    if (!canSwitch) return;
    let alive = true;
    Promise.all([
      window.electron.listAppIcons(),
      window.electron.getAppIcon?.(),
    ])
      .then(([list, current]) => {
        if (!alive) return;
        setIcons(Array.isArray(list) ? list : []);
        setSelectedId(current?.id || list?.find((item) => item.active)?.id || "classic");
      })
      .catch(() => {
        if (alive) setStatus("Could not load Orion icons on this system.");
      });
    return () => { alive = false; };
  }, [canSwitch]);

  if (!canSwitch || icons.length === 0) return null;

  const handleSelect = async (iconId) => {
    if (busy || iconId === selectedId) return;
    setBusy(true);
    setStatus("");
    try {
      const result = await window.electron.setAppIcon(iconId);
      if (result?.ok) {
        setSelectedId(result.id);
        setIcons((prev) => prev.map((item) => ({ ...item, active: item.id === result.id })));
        const label = icons.find((item) => item.id === result.id)?.label || result.id;
        setStatus(
          result.shortcutsUpdated > 0
            ? `${label} applied to window, tray, and ${result.shortcutsUpdated} shortcut${result.shortcutsUpdated === 1 ? "" : "s"}.`
            : `${label} applied to window and system tray.`
        );
      } else {
        setStatus(result?.error || "Could not update app icon.");
      }
    } catch {
      setStatus("Could not update app icon.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 40 }}>
      <div className="settings-section-title">App Icon</div>
      <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 14, lineHeight: 1.55 }}>
        Choose which Orion emblem appears on your window, taskbar, system tray, and available shortcuts.
        The executable and installer keep Orion Classic, and pinned taskbar icons may need to be re-pinned if Windows caches them.
      </div>
      <div
        role="radiogroup"
        aria-label="Orion app icon"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(136px, 1fr))",
          gap: 12,
        }}
      >
        {icons.map((icon) => {
          const active = icon.id === selectedId;
          return (
            <button
              key={icon.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={busy}
              onClick={() => handleSelect(icon.id)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                padding: "14px 10px",
                borderRadius: 12,
                border: active ? "1.5px solid var(--accent)" : "1px solid var(--border)",
                background: active ? "var(--accent-soft)" : "var(--bg-elevated)",
                color: "var(--text-primary)",
                cursor: busy ? "wait" : "pointer",
                transition: "border-color 140ms ease, background 140ms ease",
              }}
            >
              {icon.previewDataUrl && (
                <img
                  src={icon.previewDataUrl}
                  alt=""
                  width={56}
                  height={56}
                  style={{ borderRadius: 12, display: "block" }}
                />
              )}
              <span style={{ fontSize: 13, fontWeight: 700 }}>{icon.label}</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", lineHeight: 1.3 }}>
                {active ? "Active" : icon.description}
              </span>
            </button>
          );
        })}
      </div>
      {status && (
        <div role="status" style={{ marginTop: 12, fontSize: 12, color: "var(--text-secondary)" }}>
          {status}
        </div>
      )}
    </div>
  );
}

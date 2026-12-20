const fs = require("fs");
const path = require("path");
const { app } = require("electron");

const VALID_ICON_IDS = new Set([
  "classic",
  "nebula",
  "minimal",
  "layer",
  "orbit",
  "infinity",
]);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

function readSelectedIconId() {
  try {
    const statePath = path.join(app.getPath("userData"), "app-icon.json");
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return typeof parsed?.iconId === "string" && VALID_ICON_IDS.has(parsed.iconId)
      ? parsed.iconId
      : "classic";
  } catch {
    return "classic";
  }
}

function loadOrionIconDataUrl() {
  const iconId = readSelectedIconId();
  const baseIconsDir = app.isPackaged
    ? path.join(process.resourcesPath, "icons")
    : path.join(app.getAppPath(), "public", "icons");
  const candidates = [
    path.join(baseIconsDir, iconId, "preview.png"),
    path.join(baseIconsDir, "classic", "preview.png"),
    app.isPackaged
      ? path.join(process.resourcesPath, "icon.png")
      : path.join(app.getAppPath(), "public", "brand-mark.png"),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const b64 = fs.readFileSync(file).toString("base64");
        return `data:image/png;base64,${b64}`;
      }
    } catch {
      // Ignore unreadable fallback candidate and continue.
    }
  }
  return "";
}

function getAuthResponsePage(isSuccess, title, message, detailText = "") {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safeDetail = detailText ? escapeHtml(detailText) : "";
  const iconDataUrl = loadOrionIconDataUrl();

  const statusPill = isSuccess ? "Connected" : "Sign-in interrupted";
  const statusGlyph = isSuccess
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
  const faviconTag = iconDataUrl
    ? `<link rel="icon" type="image/png" href="${iconDataUrl}">`
    : "";
  const logoTag = iconDataUrl
    ? `<img class="brand-icon" src="${iconDataUrl}" alt="Orion">`
    : `<div class="brand-dot" aria-hidden="true"></div>`;
  const footerText = isSuccess
    ? "You can safely close this browser tab and return to Orion."
    : "Return to Orion to try signing in again.";

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${safeTitle} — Orion</title>
    ${faviconTag}
    <style>
      :root {
        color-scheme: dark;
      }
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background:
          radial-gradient(640px 420px at 50% 18%, rgba(196, 28, 36, 0.20), transparent 70%),
          radial-gradient(520px 360px at 20% 85%, rgba(120, 18, 26, 0.14), transparent 70%),
          #080708;
        color: #f4f2f2;
        font-family: "Inter", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif;
        -webkit-font-smoothing: antialiased;
        overflow: hidden;
      }
      .card {
        position: relative;
        width: 100%;
        max-width: 440px;
        padding: 40px 36px 32px;
        border-radius: 22px;
        background: linear-gradient(180deg, rgba(22, 19, 20, 0.94) 0%, rgba(14, 12, 13, 0.96) 100%);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow:
          0 28px 80px rgba(0, 0, 0, 0.72),
          0 0 0 1px rgba(196, 28, 36, 0.08),
          inset 0 1px 0 rgba(255, 255, 255, 0.08);
        text-align: center;
        animation: orionFade 0.45s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .card::before {
        content: "";
        position: absolute;
        inset: -1px 28% auto;
        height: 1px;
        background: linear-gradient(90deg, transparent, rgba(229, 57, 65, 0.65), transparent);
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 12px;
        margin-bottom: 28px;
      }
      .brand-icon {
        width: 40px;
        height: 40px;
        display: block;
        filter: drop-shadow(0 6px 18px rgba(220, 28, 36, 0.34));
      }
      .brand-dot {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background: linear-gradient(135deg, #d9262e, #7f1218);
      }
      .brand-name {
        font-family: "Outfit", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
        font-size: 20px;
        font-weight: 700;
        letter-spacing: -0.02em;
        color: #f7f4f4;
      }
      .brand-tag {
        font-size: 11px;
        font-weight: 500;
        color: rgba(244, 242, 242, 0.46);
        letter-spacing: 0.01em;
        margin-top: 1px;
        text-align: left;
      }
      .brand-text {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        line-height: 1.1;
      }
      .status-pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 14px;
        border-radius: 999px;
        margin-bottom: 18px;
        font-size: 12.5px;
        font-weight: 600;
        letter-spacing: 0.01em;
        background: ${isSuccess ? "rgba(52, 211, 153, 0.11)" : "rgba(229, 57, 65, 0.14)"};
        border: 1px solid ${isSuccess ? "rgba(52, 211, 153, 0.28)" : "rgba(229, 57, 65, 0.36)"};
        color: ${isSuccess ? "#6ee7b7" : "#fca5a5"};
      }
      .status-pill svg {
        width: 15px;
        height: 15px;
      }
      h1 {
        margin: 0 0 10px;
        font-family: "Outfit", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
        font-size: 25px;
        font-weight: 700;
        letter-spacing: -0.025em;
        color: #ffffff;
      }
      p {
        margin: 0;
        font-size: 14.5px;
        line-height: 1.55;
        color: rgba(244, 242, 242, 0.68);
      }
      .detail {
        margin-top: 18px;
        padding: 11px 14px;
        border-radius: 12px;
        background: rgba(229, 57, 65, 0.09);
        border: 1px solid rgba(229, 57, 65, 0.24);
        color: #fecaca;
        font-size: 12.5px;
        line-height: 1.45;
        word-break: break-word;
      }
      .footer {
        margin-top: 26px;
        padding-top: 18px;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        font-size: 12.5px;
        color: rgba(244, 242, 242, 0.45);
      }
      @keyframes orionFade {
        from {
          opacity: 0;
          transform: translateY(10px) scale(0.985);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .card {
          animation: none;
        }
      }
    </style>
  </head>
  <body>
    <main class="card" role="status" aria-live="polite">
      <div class="brand">
        ${logoTag}
        <div class="brand-text">
          <span class="brand-name">Orion</span>
          <span class="brand-tag">Google account</span>
        </div>
      </div>
      <div class="status-pill">
        ${statusGlyph}
        <span>${statusPill}</span>
      </div>
      <h1>${safeTitle}</h1>
      <p>${safeMessage}</p>
      ${safeDetail ? `<div class="detail">${safeDetail}</div>` : ""}
      <div class="footer">${footerText}</div>
    </main>
  </body>
</html>`;
}

module.exports = { getAuthResponsePage, escapeHtml };

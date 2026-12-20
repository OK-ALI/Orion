import { useEffect, useRef } from "react";
import { DESKTOP_GUIDES } from "./guideContent";
import "./orionGuide.css";

function renderBody(body) {
  if (typeof body === "string") return body;
  if (!Array.isArray(body)) return null;
  return body.map((part, idx) => {
    if (part.emphasis === "accent") {
      return <span key={idx} className="orion-guide-accent">{part.text}</span>;
    }
    if (part.emphasis === "strong") {
      return <strong key={idx} className="orion-guide-strong">{part.text}</strong>;
    }
    return <span key={idx}>{part.text}</span>;
  });
}

export default function OrionGuideModal({ guideId, onClose }) {
  const guide = DESKTOP_GUIDES[guideId];
  const closeBtnRef = useRef(null);
  const openerRef = useRef(null);

  useEffect(() => {
    openerRef.current = document.activeElement;
    closeBtnRef.current?.focus?.();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (openerRef.current && typeof openerRef.current.focus === "function") {
        openerRef.current.focus();
      }
    };
  }, [onClose]);

  if (!guide) return null;

  return (
    <div
      className="orion-guide-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="orion-guide-title"
      onClick={onClose}
    >
      <div className="orion-guide-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="orion-guide-header">
          <div>
            <span className="orion-guide-eyebrow">Orion Guide</span>
            <h2 id="orion-guide-title" className="orion-guide-title">{guide.title}</h2>
            <p className="orion-guide-subtitle">{guide.subtitle}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            aria-label={`Close ${guide.title}`}
          >
            Close
          </button>
        </div>
        <div className="orion-guide-scroll">
          {guide.sections.map((section) => (
            <section key={section.heading} className="orion-guide-section">
              <h3>{section.heading}</h3>
              <p>{renderBody(section.body)}</p>
            </section>
          ))}
        </div>
        <div className="orion-guide-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {guide.actionLabel || "Got it"}
          </button>
        </div>
      </div>
    </div>
  );
}

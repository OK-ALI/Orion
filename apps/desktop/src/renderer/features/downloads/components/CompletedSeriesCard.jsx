import { useId } from "react";
import { ChevronRightIcon, DownloadIcon } from "../../../components/common/Icons";
import { formatDownloadBytes } from "../services/downloadPresentation";

export default function CompletedSeriesCard({
  group,
  expanded,
  onToggle,
  renderEpisode,
  selectable = false,
  selected = false,
  indeterminate = false,
  onToggleSelect,
}) {
  const regionId = useId();
  const seasonCount = group.seasons.filter((season) => season.season !== null).length;
  const summary = [seasonCount ? `${seasonCount} season${seasonCount === 1 ? "" : "s"}` : null,
    `${group.items.length} episode${group.items.length === 1 ? "" : "s"}`, formatDownloadBytes(group.bytes)].filter(Boolean).join(" · ");
  const headerButton = (
    <button className="download-series-toggle" aria-expanded={expanded} aria-controls={regionId}
      aria-label={`${group.name}, ${group.items.length} downloaded episode${group.items.length === 1 ? "" : "s"}`} onClick={onToggle}>
      {group.posterPath ? <img src={`https://image.tmdb.org/t/p/w185${group.posterPath}`} alt="" />
        : <span className="download-series-poster"><DownloadIcon size={24} /></span>}
      <span className="download-series-heading"><strong>{group.name}</strong><span>{summary}</span>
        <span className="download-series-hint">{expanded ? "Choose an episode to watch" : "Show downloaded episodes"}</span></span>
      <span className="download-status completed">Completed</span>
      <ChevronRightIcon className="download-series-chevron" aria-hidden="true" />
    </button>
  );
  return (
    <article className={`download-series${selected || indeterminate ? " is-selected" : ""}`} data-series-key={group.key}>
      {selectable ? (
        <div className="download-series-header-row">
          <button
            type="button"
            role="checkbox"
            aria-checked={selected ? "true" : indeterminate ? "mixed" : "false"}
            aria-label={`Select all ${group.items.length} episodes of ${group.name}`}
            className={`download-select-check${selected ? " is-checked" : indeterminate ? " is-mixed" : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect?.(group.items);
            }}
          >
            {selected ? "✓" : indeterminate ? "−" : ""}
          </button>
          {headerButton}
        </div>
      ) : headerButton}
      {expanded && <div id={regionId} className="download-series-episodes" role="region" aria-label={`${group.name} episodes`}>
        {group.seasons.map((season) => <section className="download-series-season" key={season.season ?? "unknown"}>
          <h3>{season.title}<span>{season.items.length} episode{season.items.length === 1 ? "" : "s"}{season.bytes ? ` · ${formatDownloadBytes(season.bytes)}` : ""}</span></h3>
          {season.items.map((item) => renderEpisode(item, true))}
        </section>)}
      </div>}
    </article>
  );
}

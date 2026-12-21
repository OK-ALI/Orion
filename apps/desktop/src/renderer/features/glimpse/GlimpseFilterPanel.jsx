import { REGION_PRESETS, SUBFILTER_PRESETS } from "../../shared/utils/discoverRegions";

export default function GlimpseFilterPanel({
  filters,
  genreOptions,
  activeFilterCount,
  currentYear,
  onUpdateFilter,
  onClearFilters,
}) {
  return (
    <div className="glimpse-filter-panel">
      <label className="glimpse-filter-field">
        <span>Type</span>
        <div className="glimpse-select-wrap">
          <select value={filters.type} onChange={(e) => onUpdateFilter("type", e.target.value)}>
            <option value="all">All</option>
            <option value="movie">Movies</option>
            <option value="tv">TV Shows</option>
            <option value="anime">Anime</option>
          </select>
        </div>
      </label>

      <label className="glimpse-filter-field">
        <span>Genre</span>
        <div className="glimpse-select-wrap">
          <select
            value={filters.genre?.id || ""}
            onChange={(e) => {
              const id = Number(e.target.value);
              const found = genreOptions.find((g) => g.id === id) || null;
              onUpdateFilter("genre", found);
            }}
          >
            <option value="">All genres</option>
            {genreOptions.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
      </label>

      <label className="glimpse-filter-field">
        <span>Region</span>
        <div className="glimpse-select-wrap">
          <select value={filters.region} onChange={(e) => onUpdateFilter("region", e.target.value)}>
            {Object.entries(REGION_PRESETS).map(([id, preset]) => (
              <option key={id} value={id}>{preset.name}</option>
            ))}
          </select>
        </div>
      </label>

      {filters.region !== "all" && SUBFILTER_PRESETS[filters.region] && (
        <label className="glimpse-filter-field">
          <span>Language / Area</span>
          <div className="glimpse-select-wrap">
            <select value={filters.subfilter} onChange={(e) => onUpdateFilter("subfilter", e.target.value)}>
              {SUBFILTER_PRESETS[filters.region].map((sf) => (
                <option key={sf.id} value={sf.id}>{sf.name}</option>
              ))}
            </select>
          </div>
        </label>
      )}

      <label className="glimpse-filter-field">
        <span>Year</span>
        <div className="glimpse-select-wrap">
          <select value={filters.year} onChange={(e) => onUpdateFilter("year", e.target.value)}>
            <option value="">Any year</option>
            {Array.from({ length: 30 }, (_, i) => currentYear - i).map((y) => (
              <option key={y} value={String(y)}>{y}</option>
            ))}
          </select>
        </div>
      </label>

      <label className="glimpse-filter-field">
        <span>Rating</span>
        <div className="glimpse-select-wrap">
          <select value={filters.rating} onChange={(e) => onUpdateFilter("rating", e.target.value)}>
            <option value="0">Any rating</option>
            <option value="8">8.0+</option>
            <option value="7">7.0+</option>
            <option value="6">6.0+</option>
            <option value="5">5.0+</option>
          </select>
        </div>
      </label>

      {activeFilterCount > 0 && (
        <button type="button" className="btn btn-secondary" onClick={onClearFilters}>
          Clear filters
        </button>
      )}
    </div>
  );
}

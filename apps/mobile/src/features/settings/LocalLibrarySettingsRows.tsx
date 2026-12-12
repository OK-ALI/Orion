import { useMemo } from 'react';
import { summarizeMobileWatchedRecords } from '../library/viewingStatePortableAdapter';
import { useLibrary } from '../../context/LibraryContext';
import { AccountSyncDomainRow } from './AccountSyncDomainRow';

function quantity(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

function watchedSummary(watched: Record<string, unknown>) {
  try {
    const counts = summarizeMobileWatchedRecords(watched);
    const detail = [
      quantity(counts.movies, 'movie', 'movies'),
      quantity(counts.episodes, 'exact episode', 'exact episodes'),
      quantity(counts.seriesSummaries, 'derived whole-series summary', 'derived whole-series summaries'),
      counts.duplicates > 0 ? quantity(counts.duplicates, 'duplicate entry', 'duplicate entries') : '',
      counts.unsupported > 0 ? quantity(counts.unsupported, 'unsupported entry', 'unsupported entries') : '',
    ];
    const stored = quantity(counts.stored, 'stored entry', 'stored entries');
    return counts.stored > 0 ? stored + '\n' + detail.filter(Boolean).join(' · ') : stored;
  } catch {
    // Preserve the stored count if legacy data cannot be projected.
    return quantity(Object.keys(watched).length, 'stored entry', 'stored entries');
  }
}

/** These counts describe the Library currently bound on this device. */
export function LocalLibrarySettingsRows() {
  const { saved, watched, history, progress } = useLibrary();
  const watchedCountSummary = useMemo(() => watchedSummary(watched), [watched]);
  return <>
    <AccountSyncDomainRow icon="bookmark-outline" title="My List"
      summary={quantity(Object.keys(saved).length, 'title', 'titles')} status="Saved on this device" />
    <AccountSyncDomainRow icon="checkmark-done-outline" title="Watched"
      summary={watchedCountSummary} status="Saved on this device" />
    <AccountSyncDomainRow icon="time-outline" title="Viewing Activity"
      summary={`${quantity(history.length, 'history entry', 'history entries')} · ${quantity(Object.keys(progress).length, 'stored playback position', 'stored playback positions')}`}
      status="Available offline" />
  </>;
}

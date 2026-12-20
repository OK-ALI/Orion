import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import DownloadsPage from '../../../src/renderer/features/downloads/DownloadsPage.jsx';
import { buildDownloadRows, completedSeasons, visibleDownloadRows } from '../../../src/renderer/features/downloads/services/downloadPresentation.js';
vi.mock('../../../src/renderer/features/downloads/components/LocalPlayer.jsx', () => ({ default: ({ download }) => <div role="dialog" aria-label="Saved playback">{download.id}</div> }));
vi.mock('../../../src/renderer/components/SubtitleDownloaderModal.jsx', () => ({ default: ({ dl, onSubtitlesSaved }) => <div role="dialog" aria-label="Episode subtitles"><button onClick={() => onSubtitlesSaved([{ path: '/fixture.vtt' }])}>{dl.id}</button></div> }));
const episode = (id, other = {}) => ({ id, mediaId: 1396, mediaType: 'tv', name: `Breaking Bad (2008) S01 E${String(id).padStart(2, '0')}`,
  season: 1, episode: Number(id), status: 'completed', progress: 100, totalBytes: 100000000, downloadedBytes: 100000000,
  startedAt: 1000, completedAt: 2000, filePath: `/fixture/${id}.mp4`, subtitlePaths: [{ path: `/fixture/${id}.vtt` }], ...other });
const groupButton = () => screen.getByRole('button', { name: /Breaking Bad.*downloaded episodes?/ });
const card = (id) => within(document.querySelector(`[data-download-id="${id}"]`));
beforeEach(() => { window.electron = { pauseDownload: vi.fn().mockResolvedValue({ ok: true }), resumeDownload: vi.fn().mockResolvedValue({ ok: true }),
  deleteDownload: vi.fn().mockResolvedValue({ ok: true }), openPathAtTime: vi.fn(), showInFolder: vi.fn(), runDownload: vi.fn() }; });
afterEach(cleanup);
describe('Completed TV/Anime download hierarchy', () => {
  it('groups only completed episodes with the same media identity; movies and pending tasks stay independent', () => {
    const items = Object.freeze([episode('2'), episode('1'), episode('active', { status: 'downloading' }),
      episode('anime', { mediaType: 'anime' }), episode('other', { mediaId: 12, name: 'Breaking Bad' }),
      episode('movie', { mediaType: 'movie' }), episode('unknown1', { mediaId: null }), episode('unknown2', { mediaId: null })]);
    const rows = buildDownloadRows(items);
    expect(rows).toHaveLength(7);
    expect(rows.find((row) => row.key === 'tv:1396').items.map((item) => item.id)).toEqual(['2', '1']);
    expect(rows.find((row) => row.key === 'anime:1396').items).toHaveLength(1);
    expect(rows.filter((row) => row.kind === 'task').map((row) => row.item.id)).toEqual(['active', 'movie', 'unknown1', 'unknown2']);
    expect(items[0].episode).toBe(2);
  });
  it('orders seasons, specials and episodes numerically and keeps unnumbered anime episodes', () => {
    const seasons = completedSeasons([episode('10', { season: '2' }), episode('2', { season: 2 }), episode('1', { season: 0 }),
      episode('4', { season: null, mediaType: 'anime' }), episode('3', { season: 1 })]);
    expect(seasons.map((season) => season.title)).toEqual(['Specials', 'Season 1', 'Season 2', 'Episodes']);
    expect(seasons[2].items.map((item) => item.id)).toEqual(['2', '10']);
    expect(seasons[2].bytes).toBe(200000000);
  });
  it('search keeps the title hierarchy and size sorting uses all completed episodes', () => {
    const rows = buildDownloadRows([episode('1'), episode('2', { sourceHost: 'fixture-host' }), episode('movie', { mediaType: 'movie', totalBytes: 150000000 })]);
    const options = { tab: 'all', mediaFilter: 'all', query: '', sortBy: 'size' };
    expect(visibleDownloadRows(rows, options)[0].kind).toBe('series');
    const matches = visibleDownloadRows(rows, { ...options, query: 'fixture-host' });
    expect(matches).toHaveLength(1); expect(matches[0].items).toHaveLength(2);
    expect(visibleDownloadRows(rows, { ...options, mediaFilter: 'anime' })).toEqual([]);
  });
  it('expands one completed title into episode actions; active episodes and movies remain separate', () => {
    render(<DownloadsPage downloads={[episode('2'), episode('1'), episode('active', { status: 'paused', progress: 37 }), episode('movie', { mediaType: 'movie' })]} />);
    expect(groupButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Completed 2', exact: true })).toBeVisible();
    expect(document.querySelector('[data-download-id="1"]')).toBeNull();
    expect(card('active').getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    expect(card('movie').getByRole('button', { name: 'Play in Orion', exact: true })).toBeVisible();
    fireEvent.click(groupButton());
    const region = screen.getByRole('region', { name: 'Breaking Bad (2008) episodes' });
    expect([...region.querySelectorAll('[data-download-id]')].map((el) => el.dataset.downloadId)).toEqual(['1', '2']);
    fireEvent.click(groupButton()); expect(screen.queryByRole('region')).toBeNull();
    expect(window.electron.runDownload).not.toHaveBeenCalled();
  });
  it('plays the exact chosen episode and passes its own subtitles to external playback', () => {
    render(<DownloadsPage downloads={[episode('1'), episode('2', { episodeTitle: 'Cat’s in the Bag…' })]} />); fireEvent.click(groupButton());
    expect(card('1').getByRole('heading', { name: 'Episode 1' })).toBeVisible();
    expect(card('2').getByRole('heading', { name: 'Cat’s in the Bag…' })).toBeVisible();
    fireEvent.click(card('2').getByRole('button', { name: 'Play in Orion', exact: true }));
    expect(screen.getByRole('dialog', { name: 'Saved playback' })).toHaveTextContent('2');
    fireEvent.click(card('1').getByRole('button', { name: 'Open externally', exact: true }));
    expect(window.electron.openPathAtTime).toHaveBeenCalledExactlyOnceWith('/fixture/1.mp4', 0, [{ path: '/fixture/1.vtt' }]);
  });
  it('subtitle updates and deletion remain scoped to a single episode', async () => {
    const onUpdateDownload = vi.fn(), onDeleteDownload = vi.fn();
    render(<DownloadsPage downloads={[episode('1'), episode('2')]} onUpdateDownload={onUpdateDownload} onDeleteDownload={onDeleteDownload} />); fireEvent.click(groupButton());
    fireEvent.click(card('2').getByRole('button', { name: 'Subtitles', exact: true }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Episode subtitles' })).getByRole('button', { name: '2' }));
    expect(onUpdateDownload).toHaveBeenCalledExactlyOnceWith('2', { subtitlePaths: [{ path: '/fixture.vtt' }] });
    fireEvent.click(card('1').getByRole('button', { name: 'Delete file', exact: true }));
    await waitFor(() => expect(onDeleteDownload).toHaveBeenCalledExactlyOnceWith('1'));
    expect(window.electron.deleteDownload).toHaveBeenCalledExactlyOnceWith({ id: '1', filePath: '/fixture/1.mp4' });
  });
  it('an existing episode link opens its title and reveals the exact highlighted episode', async () => {
    const props = { downloads: [episode('1'), episode('2')], onClearHighlight: vi.fn() };
    const view = render(<DownloadsPage {...props} />);
    fireEvent.change(screen.getByPlaceholderText('Search downloads'), { target: { value: 'hidden' } });
    view.rerender(<DownloadsPage {...props} highlightId="2" />);
    const highlighted = document.querySelector('[data-download-id="2"]');
    const scroll = vi.fn(); highlighted.scrollIntoView = scroll;
    await waitFor(() => expect(groupButton()).toHaveAttribute('aria-expanded', 'true'));
    expect(screen.getByPlaceholderText('Search downloads')).toHaveValue('');
    expect(document.querySelector('[data-download-id="2"]')).toHaveClass('highlighted');
    await waitFor(() => expect(props.onClearHighlight).toHaveBeenCalledOnce());
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  });
  it('joins an episode to its title only after native completion without losing the other task', () => {
    const one = episode('1'), two = episode('2', { status: 'processing', progress: 99 });
    const view = render(<DownloadsPage downloads={[one, two]} />);
    expect(groupButton()).toHaveAccessibleName('Breaking Bad (2008), 1 downloaded episode');
    expect(card('2').getByText('99%')).toBeVisible();
    view.rerender(<DownloadsPage downloads={[one, { ...two, status: 'completed', progress: 100 }]} />);
    expect(document.querySelector('[data-download-id="2"]')).toBeNull();
    fireEvent.click(groupButton()); expect(card('2').getByRole('button', { name: 'Play in Orion', exact: true })).toBeVisible();
  });
  it('anime without season numbers uses an Episodes section and the Anime filter', () => {
    render(<DownloadsPage downloads={[episode('2', { mediaType: 'anime', season: null, name: 'Anime fixture' }), episode('1', { mediaType: 'anime', season: null, name: 'Anime fixture' }), episode('movie', { mediaType: 'movie' })]} />);
    fireEvent.change(screen.getByLabelText('Filter media type'), { target: { value: 'anime' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anime fixture, 2 downloaded episodes' }));
    expect(screen.getByRole('heading', { name: /Episodes/ })).toBeVisible();
    expect(document.querySelector('[data-download-id="movie"]')).toBeNull();
  });
});

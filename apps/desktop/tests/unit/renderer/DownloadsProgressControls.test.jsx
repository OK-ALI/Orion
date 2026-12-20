import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import DownloadsPage from '../../../src/renderer/features/downloads/DownloadsPage.jsx';
vi.mock('../../../src/renderer/features/downloads/components/LocalPlayer.jsx', () => ({ default: () => null }));
vi.mock('../../../src/renderer/components/SubtitleDownloaderModal.jsx', () => ({ default: () => null }));
const item = (id, status, other = {}) => ({ id, name: 'Fixture ' + id, status, mediaType: 'movie', progress: 37,
  downloadedBytes: 37000000, totalBytes: 100000000, startedAt: Date.now(), lastMessage: 'Fragment 37 / 100', ...other });
const card = id => within(document.querySelector('[data-download-id="' + id + '"]'));
let update;
beforeEach(() => {
  update = vi.fn();
  window.electron = { pauseDownload: vi.fn().mockResolvedValue({ ok: true }), resumeDownload: vi.fn().mockResolvedValue({ ok: true }),
    runDownload: vi.fn(), deleteDownload: vi.fn(), clearStreamCandidates: vi.fn() };
});
afterEach(cleanup);
describe('Download list progress and interruption controls', () => {
  it('Pause acts on the exact downloading task without deleting or replacing it', async () => {
    render(<DownloadsPage downloads={[item('live', 'downloading'), item('done', 'completed')]} onUpdateDownload={update} />);
    fireEvent.click(card('live').getByRole('button', { name: 'Pause', exact: true }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('live', expect.objectContaining({ status: 'paused' })));
    expect(window.electron.pauseDownload).toHaveBeenCalledExactlyOnceWith('live');
    expect(window.electron.runDownload).not.toHaveBeenCalled(); expect(window.electron.deleteDownload).not.toHaveBeenCalled();
    expect(card('done').queryByRole('button', { name: 'Pause', exact: true })).toBeNull();
  });
  it('Resume keeps the task ID and stored progress', async () => {
    const task = item('paused', 'paused');
    render(<DownloadsPage downloads={[task]} onUpdateDownload={update} />);
    expect(screen.getByText('37%')).toBeVisible();
    fireEvent.click(card('paused').getByRole('button', { name: 'Resume', exact: true }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('paused', expect.objectContaining({ status: 'downloading' })));
    expect(window.electron.resumeDownload).toHaveBeenCalledExactlyOnceWith({ id: 'paused' });
    expect(update.mock.calls[0][1]).not.toHaveProperty('progress'); expect(task.progress).toBe(37);
    expect(window.electron.runDownload).not.toHaveBeenCalled();
  });
  it('a failed Retry reports the native error while preserving the job', async () => {
    window.electron.resumeDownload.mockResolvedValue({ ok: false, error: 'Fixture source still offline' });
    render(<DownloadsPage downloads={[item('failed', 'failed')]} onUpdateDownload={update} />);
    fireEvent.click(card('failed').getByRole('button', { name: 'Retry', exact: true }));
    expect(await screen.findByText('Fixture source still offline')).toBeVisible();
    expect(window.electron.resumeDownload).toHaveBeenCalledExactlyOnceWith({ id: 'failed' });
    expect(update).not.toHaveBeenCalled(); expect(window.electron.deleteDownload).not.toHaveBeenCalled();
  });
  it('Pause all touches downloading tasks and excludes paused, failed and completed records', async () => {
    render(<DownloadsPage downloads={[item('a', 'downloading'), item('b', 'downloading'), item('c', 'paused'), item('d', 'failed'), item('e', 'completed')]} onUpdateDownload={update} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause all', exact: true }));
    await waitFor(() => expect(window.electron.pauseDownload).toHaveBeenCalledTimes(2));
    expect(window.electron.pauseDownload.mock.calls).toEqual([['a'], ['b']]);
  });
  it('Resume interrupted touches paused/interrupted records without retrying other jobs', async () => {
    render(<DownloadsPage downloads={[item('a', 'paused'), item('b', 'interrupted'), item('c', 'downloading'), item('d', 'failed'), item('e', 'completed')]} onUpdateDownload={update} />);
    fireEvent.click(screen.getByRole('button', { name: 'Resume interrupted', exact: true }));
    await waitFor(() => expect(window.electron.resumeDownload).toHaveBeenCalledTimes(2));
    expect(window.electron.resumeDownload.mock.calls).toEqual([[{ id: 'a' }], [{ id: 'b' }]]);
  });
  it('progress remains visible through Pause and resumes from subsequent native updates', () => {
    const props = { onUpdateDownload: update };
    const view = render(<DownloadsPage {...props} downloads={[item('a', 'downloading')]} />);
    expect(screen.getByText('37%')).toBeVisible();
    view.rerender(<DownloadsPage {...props} downloads={[item('a', 'paused', { progress: 52, downloadedBytes: 52000000 })]} />);
    expect(screen.getByText('52%')).toBeVisible(); expect(card('a').getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    view.rerender(<DownloadsPage {...props} downloads={[item('a', 'downloading', { progress: 61, downloadedBytes: 61000000 })]} />);
    expect(screen.getByText('61%')).toBeVisible(); expect(card('a').getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    expect(window.electron.runDownload).not.toHaveBeenCalled();
  });
});

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DownloadModal from '../../../src/renderer/components/DownloadModal';
import { storage, STORAGE_KEYS } from '../../../src/renderer/services/settingsStore';

const bad={id:'document',sessionId:'live',sourceId:'vidsrc-ir',kind:'hls',score:100};
const good={...bad,id:'media',score:80};
function setup(candidates,check=async id=>id==='media'?{ok:true,verified:true,isMaster:false}:{ok:false,code:'not_media',error:'The source returned a document instead of media bytes.'}){
  storage.set(STORAGE_KEYS.DOWNLOAD_PATH,'C:\\Orion Media');
  window.electron={listStreamCandidates:vi.fn(async()=>candidates),getDownloaderStatus:vi.fn(async()=>({exists:true})),
    preflightStream:vi.fn(check),runDownload:vi.fn(),beginStreamCapture:vi.fn(),endStreamCapture:vi.fn()};
  render(<DownloadModal captureSessionId='live' currentPlaybackSourceId='vidsrc-ir' mediaId={1396} mediaType='tv' season={1} episode={6} mediaName='Control' onClose={vi.fn()}/>);
  return window.electron;
}
describe('live Download verifies alternate captures from the same provider',()=>{
  it('uses a verified alternative when the preferred capture returns a document',async()=>{
    const native=setup([bad,good]);fireEvent.click(screen.getByRole('button',{name:'Continue'}));
    await screen.findByText('Ready ✓');
    expect(native.preflightStream).toHaveBeenCalledWith(good.id);
    expect(native.runDownload).not.toHaveBeenCalled();expect(native.beginStreamCapture).not.toHaveBeenCalled();
  });
  it('retains failure and the native reason when all captures fail',async()=>{
    const native=setup([bad,good],async()=>({ok:false,code:'not_media',error:'The source returned a document instead of media bytes.'}));
    fireEvent.click(screen.getByRole('button',{name:'Continue'}));await screen.findByText('Not available');
    await screen.findByText('The source returned a document instead of media bytes.');
    expect(native.preflightStream).toHaveBeenCalledTimes(2);expect(native.runDownload).not.toHaveBeenCalled();
  });
  it('does not verify an alternative belonging to another source or capture',async()=>{
    const native=setup([bad,{...good,sourceId:'vixsrc'},{...good,id:'foreign',sessionId:'other'}]);
    fireEvent.click(screen.getByRole('button',{name:'Continue'}));await screen.findByText('Not available');
    expect(native.preflightStream.mock.calls).toEqual([[bad.id]]);expect(native.runDownload).not.toHaveBeenCalled();
  });
  it('leaves a manually chosen failed capture selected',async()=>{
    const native=setup([good]);fireEvent.click(screen.getByRole('button',{name:'Continue'}));await screen.findByText('Ready ✓');
    native.listStreamCandidates.mockResolvedValue([good,bad]);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Choose captured source (2)'})).toBeInTheDocument(),{timeout:2200});
    fireEvent.click(screen.getByRole('button',{name:'Choose captured source (2)'}));
    fireEvent.change(screen.getAllByRole('combobox').find(e=>Array.from(e.options).some(o=>o.value==='document')),{target:{value:'document'}});
    await screen.findByText('Not available');
    expect(native.preflightStream.mock.calls.filter(([id])=>id===good.id)).toHaveLength(1);
    expect(native.runDownload).not.toHaveBeenCalled();
  });
  it('bounds alternative verification to four same-source captures',async()=>{
    const native=setup([bad,...Array.from({length:8},(_,i)=>({...good,id:'extra-'+i,score:80-i}))],async()=>({ok:false,code:'not_media',error:'Document received.'}));
    fireEvent.click(screen.getByRole('button',{name:'Continue'}));await screen.findByText('Not available');
    expect(native.preflightStream).toHaveBeenCalledTimes(5);expect(native.runDownload).not.toHaveBeenCalled();
  });
});

import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import ReleaseNotesButton from '../../../src/renderer/features/releaseNotes/ReleaseNotesButton';
import {parseReleaseNotes,safeNoteLink} from '../../../src/renderer/features/releaseNotes/releaseNotesModel';
import {cacheReleaseNotes,releaseDocument} from '../../../src/renderer/features/releaseNotes/releaseNotesStore';
describe('Orion Release Notes presentation',()=>{
  it('rejects unsafe links, HTML execution, images and fenced content',()=>{
    for(const value of ['javascript:alert(1)','file:///private','https://127.0.0.1/a','https://user:pass@example.com/a','http://example.com','https://example.local'])expect(safeNoteLink(value)).toBeUndefined();
    const blocks=parseReleaseNotes('# Release\n\n<script>alert(1)</script>\n![image](https://example.com/tracker.png)\n- **Useful** change\n\n'+String.fromCharCode(96).repeat(3)+'js\nsecret code\n'+String.fromCharCode(96).repeat(3));
    expect(JSON.stringify(blocks)).not.toContain('<script>');expect(JSON.stringify(blocks)).not.toContain('tracker.png');expect(JSON.stringify(blocks)).not.toContain('secret code');
  });
  it('omits unsupported table syntax while retaining nearby native notes',()=>{
    const blocks=parseReleaseNotes('# Release\n\n| Platform | Artifact |\n| --- | --- |\n| Android | sample.apk |\n\n- A useful change');
    expect(JSON.stringify(blocks)).not.toContain('sample.apk');expect(blocks.at(-1).kind).toBe('bullet');
  });
  it('opens native headings/lists, routes only safe external links and restores focus on Escape',async()=>{
    window.electron={openExternal:vi.fn()};const {container}=render(<ReleaseNotesButton platform="mobile" version="4.0.0" notes={'# Stories\n## Features\n- **Clips**\n- [Official](https://github.com/OK-ALI/Orion/releases)\n![remote](https://example.com/x.png)'}/>);
    const button=screen.getByRole('button',{name:/View Release Notes/});button.focus();fireEvent.click(button);
    expect(screen.getByRole('dialog')).toBeVisible();expect(screen.getByRole('heading',{name:'Features'})).toBeVisible();expect(screen.getByRole('dialog').querySelectorAll('li')).toHaveLength(2);expect(screen.getByRole('dialog').querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('link',{name:'Official'}));expect(window.electron.openExternal).toHaveBeenCalledWith('https://github.com/OK-ALI/Orion/releases');
    fireEvent.keyDown(document,{key:'Escape'});await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(button).toHaveFocus();
  });
  it('separates offline caches by platform/channel/version and bundles published Mobile notes',()=>{
    cacheReleaseNotes('desktop','preview','4.0.0','# Desktop preview');cacheReleaseNotes('mobile','stable','4.0.0','# Mobile stable');
    expect(releaseDocument('desktop','preview','4.0.0').notes).toBe('# Desktop preview');
    expect(releaseDocument('desktop','stable','4.0.0').notes).not.toBe('# Desktop preview');
    expect(releaseDocument('mobile','stable','4.0.0').source).toBe('cached');
    expect(releaseDocument('mobile','preview','4.0.0').source).toBe('bundled');
    expect(releaseDocument('mobile','stable','5.0.0').source).toBe('bundled');
    expect(releaseDocument('mobile','stable','6.0.0')).toBeNull();
  });
});

import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,describe,it,expect,vi} from 'vitest';
const check=vi.hoisted(()=>vi.fn());vi.mock('../../../src/renderer/shared/utils/updates',()=>({checkForUpdates:check}));
import UpdateModal from '../../../src/renderer/components/UpdateModal';
import {VersionSection} from '../../../src/renderer/features/settings/sections/GeneralSettings';
import OfficialUpdateLink,{officialDesktopUpdateUrl} from '../../../src/renderer/features/updates/OfficialUpdateLink';
const releases='https://github.com/OK-ALI/Orion/releases',version='4.1.0',envelope={fixture:'not a release signature'};
const info=()=>({latest:version,current:'4.0.0',changelog:'# Changes',channel:'stable',assets:{exe:releases+'/download/v4.1.0/Orion.Setup.4.1.0.exe'},assetNames:{exe:'Orion.Setup.4.1.0.exe'},integrity:{envelope,byFormat:{exe:{ok:true,expectedSize:12,expectedSha256:'a'.repeat(64),expectedSignerSha256:'b'.repeat(64)}}}});
beforeEach(()=>{check.mockReset().mockRejectedValue(new Error('offline'));window.electron={getAppVersion:vi.fn().mockResolvedValue('4.0.0'),detectUpdateFormat:vi.fn().mockResolvedValue('exe'),downloadAndInstallUpdate:vi.fn(),openExternal:vi.fn().mockResolvedValue(undefined),onUpdateProgress:vi.fn().mockReturnValue(()=>{}),offUpdateProgress:vi.fn()};});
describe('Desktop official update recovery',()=>{
 it('constructs only official release pages and never consumes an arbitrary asset URL',()=>{
  expect(officialDesktopUpdateUrl('v4.1.0-preview.2')).toBe(releases+'/tag/v4.1.0-preview.2');
  for(const value of [undefined,'https://evil.test','4.1.0/../../else','javascript:alert(1)',{},'4.1.0?redirect=evil'])expect(officialDesktopUpdateUrl(value)).toBe(releases);
 });
 it('preserves the exact official tag when its display version is normalized',()=>{
  for(const tag of ['v4.1','v4.1.0+build.2'])expect(officialDesktopUpdateUrl('4.1.0',releases+'/tag/'+tag)).toBe(releases+'/tag/'+tag);
  for(const value of ['https://evil.test/tag/v4.1','https://github.com.evil/OK-ALI/Orion/releases/tag/v4.1','http://github.com/OK-ALI/Orion/releases/tag/v4.1','https://user:secret@github.com/OK-ALI/Orion/releases/tag/v4.1',releases+'/download/v4.1/file.exe',releases+'/tag/v4.1?redirect=evil'])expect(officialDesktopUpdateUrl(undefined,value)).toBe(releases);
 });
 it.each(['Windows installer signing identity verification failed.','Network socket timed out.','Installer could not start.'])('offers recovery after %s without starting another check or install',async error=>{
  window.electron.downloadAndInstallUpdate.mockResolvedValue({ok:false,error});render(<UpdateModal updateInfo={info()} onClose={vi.fn()}/>);
  const install=screen.getByRole('button',{name:'Download & install'});await waitFor(()=>expect(install).toBeEnabled());fireEvent.click(install);
  await screen.findByRole('button',{name:'Try again'});const link=screen.getByRole('link',{name:/Open official update page/});expect(link).toHaveAttribute('href',releases+'/tag/v4.1.0');fireEvent.click(link);
  expect(window.electron.openExternal).toHaveBeenCalledWith(releases+'/tag/v4.1.0');expect(window.electron.downloadAndInstallUpdate).toHaveBeenCalledTimes(1);expect(check).not.toHaveBeenCalled();
  expect(window.electron.downloadAndInstallUpdate.mock.calls[0][0].releaseEnvelope).toBe(envelope);
  if(error.includes('verification'))expect(screen.getByText(/automatic installation was stopped/)).toBeVisible();
 });
 it('keeps unverified installation disabled while offering its official page',async()=>{
  const value=info();value.integrity.byFormat.exe.ok=false;render(<UpdateModal updateInfo={value}/>);await waitFor(()=>expect(window.electron.detectUpdateFormat).toHaveBeenCalled());
  expect(screen.getByRole('button',{name:'Download & install'})).toBeDisabled();fireEvent.click(screen.getByRole('link',{name:/Open official update page/}));expect(window.electron.downloadAndInstallUpdate).not.toHaveBeenCalled();
 });
 it('handles format-detection rejection and retained failed transactions',async()=>{
  window.electron.detectUpdateFormat.mockRejectedValue(new Error('unavailable'));render(<UpdateModal updateInfo={{...info(),updateTransaction:{phase:'failed',message:'signature invalid'}}}/>);
  expect(await screen.findByText(/could not prepare this update/)).toBeVisible();expect(screen.getByRole('link',{name:/Open official update page/})).toBeVisible();
 });
 it('provides official downloads when checking itself fails without repeating the check',async()=>{
  render(<VersionSection/>);const link=await screen.findByRole('link',{name:/Open official update page/});expect(link).toHaveAttribute('href',releases);expect(check).toHaveBeenCalledTimes(1);fireEvent.click(link);expect(check).toHaveBeenCalledTimes(1);expect(window.electron.openExternal).toHaveBeenCalledWith(releases);
 });
 it.each(['rejected','unavailable'])('keeps the link readable and copyable if the external browser is %s',async outcome=>{
  if(outcome==='rejected')window.electron.openExternal.mockRejectedValue(new Error('blocked'));else window.electron.openExternal.mockResolvedValue({ok:false});render(<OfficialUpdateLink version={version}/>);fireEvent.click(screen.getByRole('link'));expect(await screen.findByRole('status')).toHaveTextContent(releases+'/tag/v4.1.0');
 });
});

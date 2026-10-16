import {describe,expect,it,vi} from 'vitest';
import {currentRequestAnimeLookup} from '../../../src/renderer/features/anime/services/currentRequestAnimeLookup';
const titles=['Example'],catalog={tmdbId:'123',mediaType:'tv',titles,year:2020,season:4,episode:17},entries=[{id:7}];
describe('Desktop request-local fresh Anime lookup reuse',()=>{
 it('reuses only this request’s fresh completed graph, forwarding diagnostics and leaving another request independent',async()=>{
  const lookup=vi.fn(async(_titles,_signal,options)=>{options.diagnostic({stage:'lookup',scope:'search',cached:false});return entries;});
  const read=currentRequestAnimeLookup(lookup),diagnostic=vi.fn();expect(await read(titles,undefined,{catalog,diagnostic})).toBe(entries);
  expect(await read(titles,undefined,{catalog,diagnostic,forceRefresh:true})).toBe(entries);expect(lookup).toHaveBeenCalledTimes(1);expect(diagnostic).toHaveBeenCalledTimes(1);
  await currentRequestAnimeLookup(lookup)(titles,undefined,{catalog,forceRefresh:true});expect(lookup).toHaveBeenCalledTimes(2);
 });
 it.each([true,undefined])('still refreshes cached or unproven metadata (%s)',async cached=>{
  const lookup=vi.fn(async(_titles,_signal,options)=>{options.diagnostic({stage:'lookup',scope:'search',cached});return entries;});const read=currentRequestAnimeLookup(lookup);
  await read(titles,undefined,{catalog});await read(titles,undefined,{catalog,forceRefresh:true});expect(lookup).toHaveBeenCalledTimes(2);expect(lookup.mock.calls[1][2].forceRefresh).toBe(true);
 });
 it('does not substitute proof for a changed episode and rejects cancellation even after a fresh result',async()=>{
  const lookup=vi.fn(async(_titles,_signal,options)=>{options.diagnostic({stage:'lookup',scope:'search',cached:false});return entries;});const read=currentRequestAnimeLookup(lookup),controller=new AbortController();
  await read(titles,controller.signal,{catalog});await read(titles,undefined,{catalog:{...catalog,episode:18},forceRefresh:true});expect(lookup).toHaveBeenCalledTimes(2);
  controller.abort();await expect(read(titles,controller.signal,{catalog,forceRefresh:true})).rejects.toMatchObject({reason:'lookup-cancelled'});expect(lookup).toHaveBeenCalledTimes(2);
 });
 it('discards an earlier proof if a later refresh attempt fails',async()=>{
  const lookup=vi.fn(async(_titles,_signal,options)=>{options.diagnostic({stage:'lookup',scope:'search',cached:false});return entries;});const read=currentRequestAnimeLookup(lookup);
  await read(titles,undefined,{catalog});lookup.mockRejectedValueOnce(new Error('offline'));
  await expect(read(titles,undefined,{catalog})).rejects.toThrow('offline');await read(titles,undefined,{catalog,forceRefresh:true});expect(lookup).toHaveBeenCalledTimes(3);
 });
 it('never retains failed or cancelled fetch results',async()=>{
  const controller=new AbortController(),lookup=vi.fn(async()=>{controller.abort();return entries;});const read=currentRequestAnimeLookup(lookup);
  await expect(read(titles,controller.signal,{catalog})).rejects.toMatchObject({reason:'lookup-cancelled'});
  await read(titles,undefined,{catalog,forceRefresh:true});expect(lookup).toHaveBeenCalledTimes(2);
 });
});

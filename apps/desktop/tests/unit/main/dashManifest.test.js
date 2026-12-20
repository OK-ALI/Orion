const test = require('node:test'), assert = require('node:assert/strict');
const { rewriteDash } = require('../../../src/main/downloader/dashManifest');
const root = 'https://cdn.example/path/master.mpd', proxy = 'http://127.0.0.1:1234/secret';
const manifest = content => `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT60S">${content}</MPD>`;
function routes(plan) { return [...plan.body.matchAll(/(?:media|initialization|sourceURL)="([^"]+)"/g)].map(m => m[1]); }
test('DASH preserves audio/video, hierarchical bases, XML entities and formatted template slots', () => {
  const plan = rewriteDash(manifest('<BaseURL>https://media.example/a/</BaseURL><Period><BaseURL>b/</BaseURL><AdaptationSet><SegmentTemplate initialization="$RepresentationID$/init.mp4?k=1&amp;x=2" media="$RepresentationID$/$Number%05d$-$Time$.m4s"/><Representation id="v1" bandwidth="500000"/><Representation id="a1" bandwidth="50000"/></AdaptationSet></Period>'), root, proxy);
  const [init, media] = routes(plan);
  assert.equal(plan.resolve(new URL(init.replace('$RepresentationID$', 'a1')).pathname.replace('/secret', '')), 'https://media.example/a/b/a1/init.mp4?k=1&x=2');
  assert.equal(plan.resolve(new URL(media.replace('$RepresentationID$', 'v1').replace('$Number%05d$', '00004').replace('$Time$', '900')).pathname.replace('/secret', '')), 'https://media.example/a/b/v1/00004-900.m4s');
  assert.match(plan.body, /Representation id="a1"/);
  assert.doesNotMatch(plan.body, /https:\/\/media.example/);
});
test('DASH SegmentList and SegmentBase keep exact media and byte-range declarations', () => {
  const plan = rewriteDash(manifest('<Period><AdaptationSet><Representation id="x"><BaseURL>video.mp4?token=abc&amp;k=2</BaseURL><SegmentBase indexRange="100-199"><Initialization range="0-99"/></SegmentBase></Representation><Representation id="y"><SegmentList><Initialization sourceURL="init.mp4"/><SegmentURL media="one.m4s" mediaRange="100-200"/></SegmentList></Representation></AdaptationSet></Period>'), root, proxy);
  const base = plan.body.match(/<BaseURL>([^<]+)<\/BaseURL>/)[1];
  assert.equal(plan.resolve(new URL(base).pathname.replace('/secret', '')), 'https://cdn.example/path/video.mp4?token=abc&k=2');
  assert.match(plan.body, /indexRange="100-199"/); assert.match(plan.body, /mediaRange="100-200"/);
  assert.equal(plan.resolve(new URL(routes(plan)[1]).pathname.replace('/secret', '')), 'https://cdn.example/path/one.m4s');
});
test('DASH rejects arbitrary routes, unknown representation and template path injection', () => {
  const plan = rewriteDash(manifest('<Period><AdaptationSet><SegmentTemplate media="$RepresentationID$-$Bandwidth$-$Number$.m4s"/><Representation id="video" bandwidth="1000"/></AdaptationSet></Period>'), root, proxy);
  const pattern = new URL(routes(plan)[0]).pathname.replace('/secret', '');
  const valid = pattern.replace('$RepresentationID$', 'video').replace('$Bandwidth$', '1000').replace('$Number$', '12');
  assert.equal(plan.resolve(valid), 'https://cdn.example/path/video-1000-12.m4s');
  for (const bad of [valid.replace('video', 'foreign'), valid.replace('/12/', '/..%2Fsecret/'), valid.replace('/1000/', '/9999/'), '/asset/999/media', '/proxy?url=http://localhost/']) assert.equal(plan.resolve(bad), null);
});
test('DASH rejects DTD, external entities, DRM, dynamic, XML base, malformed and oversized documents', () => {
  for (const value of ['<!DOCTYPE MPD [<!ENTITY x SYSTEM "file:///private">]><MPD>&x;</MPD>', '<MPD><ContentProtection/></MPD>', '<MPD type="dynamic"/>', '<MPD xml:base="http://localhost/"/>', '<MPD><Period></MPD>', '<MPD>'+ ' '.repeat(1024 * 1024)+'</MPD>']) assert.throws(() => rewriteDash(value, root, proxy));
});

test("XML declaration is consumed as document metadata, not serialized as a reserved processing instruction",()=>{
 const p=rewriteDash('<?xml version="1.0" encoding="UTF-8"?>'+manifest('<Period><AdaptationSet><SegmentTemplate media="$RepresentationID$/$Number%05d$.m4s"/><Representation id="video" bandwidth="500000"/></AdaptationSet></Period>'),root,proxy);
 assert.match(p.body,/^<MPD/);assert.doesNotMatch(p.body,/<\?xml/);assert.equal(p.resolve("/asset/0/video/00001/media"),"https://cdn.example/path/video/00001.m4s");
});

test('inherited templates follow each representation base and retain inherited attributes',()=>{
 const plan=rewriteDash(manifest('<Period><SegmentTemplate initialization="init-$RepresentationID$.mp4" timescale="1000"/><AdaptationSet><SegmentTemplate media="$Number$.m4s"/><Representation id="a" bandwidth="100"><BaseURL>audio/</BaseURL></Representation><Representation id="v" bandwidth="1000"><BaseURL>video/</BaseURL></Representation></AdaptationSet></Period>'),root,proxy);
 const doc=require('@xmldom/xmldom').DOMParser;
 const parsed=new doc().parseFromString(plan.body,'application/xml');
 for(const [i,base,id] of [[0,'audio','a'],[1,'video','v']]){
  const template=parsed.getElementsByTagName('Representation')[i].getElementsByTagName('SegmentTemplate')[0];
  assert.equal(template.getAttribute('timescale'),'1000');
  const media=new URL(template.getAttribute('media').replace('$Number$','2')).pathname.replace('/secret','');
  const init=new URL(template.getAttribute('initialization').replace('$RepresentationID$',id)).pathname.replace('/secret','');
  assert.equal(plan.resolve(media),'https://cdn.example/path/'+base+'/2.m4s');
  assert.equal(plan.resolve(init),'https://cdn.example/path/'+base+'/init-'+id+'.mp4');
 }
});

test('static timelines reject open-ended or excessive repeated segment expansion',()=>{
 for(const timeline of ['<S d="1" r="-1"/>','<S d="1" r="200000"/>','<S d="1" r="100000"/><S d="1" r="100000"/>'])assert.throws(()=>rewriteDash(manifest('<Period><AdaptationSet><Representation id="v"><SegmentTemplate media="$Number$.m4s"><SegmentTimeline>'+timeline+'</SegmentTimeline></SegmentTemplate></Representation></AdaptationSet></Period>'),root,proxy));
});

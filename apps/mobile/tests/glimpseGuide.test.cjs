'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {createGuideHarness, testing, React, dom} = require('./helpers/guideDomHarness.cjs');

test.afterEach(() => testing.cleanup());
test.after(() => dom.window.close());

test('Glimpse uses the canonical 44dp badge and exposes all twelve sections, in order, in the scroll view', async () => {
  const harness = createGuideHarness({themeId:'projector-silver', reduced:true});
  harness.unmount();
  const {GlimpseGuide, GLIMPSE_GUIDE} = harness.load(path.join(__dirname,'../src/features/glimpse/GlimpseGuide.tsx'));
  testing.render(React.createElement(GlimpseGuide));
  const opener = harness.screen.getByRole('button',{name:'Open Glimpse Guide'});
  assert.equal(getComputedStyle(opener).minWidth,'44px');
  assert.equal(getComputedStyle(opener).minHeight,'44px');
  assert.equal(getComputedStyle(opener).marginTop,'0px');
  assert.equal(getComputedStyle(harness.screen.getByTestId('guide-badge-glimpse')).width,'26px');
  harness.act(() => opener.focus());
  harness.fireEvent.click(opener);
  const headings = harness.screen.getAllByRole('heading').map(node => node.textContent);
  assert.deepEqual(headings,['Glimpse Guide','Welcome to Glimpse','Discover','Liked','Navigating Clips','Scrolling & Navigation',
    'Like & Manage','Search','Sorting','Filters','Remember My Place','Playback Controls','Landscape Experience']);
  const scroll = harness.screen.getByTestId('guide-scroll-glimpse');
  for (const section of GLIMPSE_GUIDE.sections) {
    assert.ok(scroll.contains(harness.screen.getByRole('heading',{name:section.title})),section.id);
    const copy = harness.screen.getByTestId('guide-body-glimpse-'+section.id);
    assert.equal(copy.textContent,section.body.map(run => run.text).join(''));
  }
  const close = harness.screen.getByRole('button',{name:'Got it'});
  assert.ok(scroll.contains(close));
  harness.fireEvent.click(close);
  await harness.waitFor(() => assert.ok(document.activeElement===opener));
  assert.deepEqual([harness.events.writes,harness.events.routes,harness.events.network],[[],[],[]]);
});

test('Glimpse delegates Android Back and accessibility focus to the existing Guide sheet', async () => {
  const harness = createGuideHarness({platform:'android', reduced:true, width:891, height:411});
  harness.unmount();
  const {GlimpseGuide} = harness.load(path.join(__dirname,'../src/features/glimpse/GlimpseGuide.tsx'));
  testing.render(React.createElement(GlimpseGuide));
  const opener = harness.screen.getByRole('button',{name:'Open Glimpse Guide'});
  harness.fireEvent.click(opener);
  assert.ok(harness.screen.getByRole('heading',{name:'Glimpse Guide'}));
  harness.nativeBack();
  await harness.waitFor(() => assert.ok(harness.events.nativeFocus.length));
  assert.equal(opener.getAttribute('aria-expanded'),'false');
  assert.deepEqual(harness.events.routes,[]);
});

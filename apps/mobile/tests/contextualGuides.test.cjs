'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createGuideHarness, testing, React, dom } = require('./helpers/guideDomHarness.cjs');
const { landscapeFixture, modes, findAll, flatten, fixtureConnect, fixtureLibraryHistory } = require('./phoneLandscapeNavigation.test.cjs');

const approved = [
  ['library', 'Library', 'My List', 'Continue Watching', 'Watch History'],
  ['downloads', 'Downloads', 'Find a download', 'Watch offline', 'Manage downloads'],
  ['connect', 'Connect', 'Get your devices ready', 'Pair the devices', 'Use your phone as a remote'],
  ['feedback', 'Feedback', 'Choose the feedback type', 'Review what you send', 'Find a report or add context'],
];

test.afterEach(() => testing.cleanup());
test.after(() => dom.window.close());

for (const [id, component, ...sections] of approved) {
  const title = (id === 'connect' ? 'Orion Connect' : component) + ' Guide';
  const getGuide = harness => {
    harness.unmount();
    const module = harness.load(path.join(__dirname, '../src/features', id, `${component}Guide.tsx`));
    testing.render(React.createElement(module[`${component}Guide`]));
    return harness.screen.getByRole('button', {name:`Open ${title}`});
  };
  test(`${title} uses a real fitting-sized trigger, headed content and a scrollable dismissal`, async () => {
    const harness = createGuideHarness({themeId:'projector-silver', reduced:true});
    const trigger = getGuide(harness);
    assert.equal(getComputedStyle(trigger).minWidth,'44px');
    assert.equal(getComputedStyle(trigger).minHeight,'44px');
    assert.equal(getComputedStyle(trigger).marginTop,'0px');
    harness.act(() => trigger.focus());
    harness.fireEvent.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'),'true');
    const sheet = harness.screen.getByTestId(`guide-sheet-${id}`);
    await harness.waitFor(() => assert.ok(sheet.contains(document.activeElement)));
    for (const heading of [title, ...sections]) assert.ok(harness.screen.getByRole('heading',{name:heading}));
    const viewport = harness.screen.getByTestId(`guide-scroll-${id}`);
    const action = harness.screen.getByRole('button',{name:'Got it'});
    assert.ok(viewport.contains(action));
    assert.equal(viewport.querySelectorAll(`[data-testid^="guide-run-${id}-"]`).length,sections.length*2);
    harness.fireEvent.click(action);
    await harness.waitFor(() => assert.ok(document.activeElement === trigger, 'Focus did not return to the opener'));
    assert.equal(trigger.getAttribute('aria-expanded'),'false');
    assert.deepEqual([harness.events.writes,harness.events.routes,harness.events.network],[[],[],[]]);
  });
  test(`${title} delegates Android Back and native focus to the shared sheet`, async () => {
    const harness = createGuideHarness({platform:'android', reduced:true, width:891, height:411});
    const trigger = getGuide(harness);
    harness.fireEvent.click(trigger);
    assert.ok(harness.screen.getByRole('button',{name:`Close ${title}`}));
    harness.nativeBack();
    await harness.waitFor(() => assert.ok(harness.events.nativeFocus.length));
    assert.equal(trigger.getAttribute('aria-expanded'),'false');
    assert.deepEqual(harness.events.routes,[]);
  });
}

const event = (width,height) => ({nativeEvent:{layout:{width,height,x:0,y:0}}});
const action = {type:'Pressable',props:{accessibilityLabel:'Existing action'}};
const guide = {type:'PageGuide',props:{}};

test('The existing header row places its opt-in 44dp target outside the normal layout', async () => {
  const fixture = landscapeFixture(modes[0]);
  const Header = fixture.load('src/components/MobilePageHeader.tsx').MobilePageHeader;
  const options = {eyebrow:'A SECTION', title:'Sample', subtitle:'Page description', trailing:action};
  fixture.hook.start(Header,options);
  const before = fixture.hook.result;
  fixture.hook.update({...options,guide});
  let row = fixture.hook.result.props.children[0];
  assert.ok(!row.props.children[1]);
  row.props.onLayout(event(300,48));
  row.props.children[0].props.onLayout(event(120,16));
  row.props.children[2].props.onLayout(event(48,48));
  await fixture.hook.settle();
  row = fixture.hook.result.props.children[0];
  assert.deepEqual(flatten(row.props.children[1].props.style),{
    position:'absolute',width:44,height:44,end:56,top:2,
  });
  assert.equal(row.props.children[1].props.children,guide);
  assert.equal(row.props.children[2].props.children,action);
  assert.deepEqual(row.props.style,before.props.children[0].props.style);
  assert.deepEqual(fixture.hook.result.props.children.slice(1),before.props.children.slice(1));
  row.props.onLayout(event(230,48));
  await fixture.hook.settle();
  assert.equal(fixture.hook.result.props.children[0].props.children[1],false);
  fixture.hook.dispose();
});

test('The real Library and unpaired Connect routes wire the Guide without replacing their existing actions', () => {
  const history = fixtureLibraryHistory(modes[1]);
  const unpaired = fixtureConnect(modes[1],false);
  const live = fixtureConnect(modes[1],true);
  assert.equal(history.props.guide.type.name,'LibraryGuide');
  assert.equal(history.props.trailing.props.accessibilityLabel,'Clear watch history');
  assert.equal(unpaired.props.guide.type.name,'ConnectGuide');
  assert.equal(unpaired.props.trailing.props.accessibilityLabel,'Pair Orion Desktop');
  assert.equal(live.props.guide,undefined);
  assert.equal(live.props.trailing.props.accessibilityLabel,'Disconnect Orion Desktop');
  for (const entry of [history,unpaired,live]) entry.fixture.hook.dispose();
});

test('The actual Downloads route keeps its gear in the appropriate location in both modes', () => {
  for (const [index, env] of modes.slice(0,2).entries()) {
    const fixture = landscapeFixture(env);
    fixture.hook.start(fixture.load('app/(tabs)/downloads.tsx').default, {});
    const page = fixture.hook.result;
    const header = findAll(page).find(node => node.type === 'PageHeader');
    assert.equal(header.props.guide.type.name,'DownloadsGuide');
    assert.equal(header.props.trailing?.props.accessibilityLabel,index ? 'Open download settings' : undefined);
    assert.equal(findAll(page).filter(node => node.props.accessibilityLabel === 'Open download settings').length,index ? 0 : 1);
    fixture.hook.dispose();
  }
});

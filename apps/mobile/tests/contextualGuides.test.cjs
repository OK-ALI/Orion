'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createGuideHarness, testing, React, dom } = require('./helpers/guideDomHarness.cjs');
const { landscapeFixture, modes, findAll, flatten, fixtureConnect, fixtureLibraryHistory } = require('./phoneLandscapeNavigation.test.cjs');

const approved = [
  {
    id: 'library',
    component: 'Library',
    sections: [
      {
        id: 'my-list',
        title: 'My List',
        body: 'Add to My List from a title’s details to save it for later. When My List is open, tap My List again and choose Shared to find received stories. Both collections use the same filters and sorting. To play a downloaded video offline, open it in Downloads.',
        emphasis: [['Add to My List', 'accent'], ['My List', 'accent'], ['Shared', 'accent']],
      },
      {
        id: 'continue',
        title: 'Continue Watching',
        body: 'Continue shows titles with eligible resume progress. A series shows its latest eligible episode. Choose Resume to pick up where you left off. Mark a title as watched to record completion, or remove it from Continue to clear that resume entry.',
        emphasis: [['Continue', 'strong'], ['Resume', 'accent']],
      },
      {
        id: 'history',
        title: 'Watch History and Watched',
        body: 'History lists viewing activity. Watched tracks movie and episode completion. Resume progress stores where you stopped. Remove a single History entry from its row, or use Clear watch history to review clearing the history list. Watched records and resume positions have separate controls.',
        emphasis: [['History', 'strong'], ['Watched', 'strong'], ['Clear watch history', 'accent']],
      },
      {
        id: 'library-profile',
        title: 'Which Library am I seeing?',
        body: 'While signed out, you’re using your independent Local Profile. When Google is connected, you use the Account Library on this device. Orion Cloud is a separate connection that can sync supported collections for that account.\n\nGo to Settings → Account to see the active profile. If Compare Libraries is available, its Watched and active resume counts can be smaller than the stored counts shown for Local Profile.',
        emphasis: [['Local Profile', 'strong'], ['Account Library', 'strong'], ['Orion Cloud', 'strong'], ['Settings → Account', 'accent'], ['Compare Libraries', 'accent']],
      },
      {
        id: 'library-management',
        title: 'Share stories from My List',
        body: 'Open Library management from the three dots in My List or from Settings → Account. Choose Share stories, then Share My List for the whole list or Share received stories when viewing Shared. Your viewing activity stays private.\n\nTo send a smaller set, apply filters in My List and choose Share current filters when offered. Or tap Choose filters, pick a type and watched status, then tap Continue.',
        emphasis: [['Library management', 'accent'], ['Share stories', 'accent'], ['Share My List', 'accent'], ['Share received stories', 'accent'], ['Share current filters', 'accent'], ['Choose filters', 'accent'], ['Continue', 'accent']],
      },
      {
        id: 'library-selection',
        title: 'Share one or more titles',
        body: 'Tap the share badge on a saved title to preview just that story. To pick several, press and hold the badge to select the first one, or open Share stories and tap Select titles.\n\nTap titles to select or deselect them. Filtering and sorting keep your picks, even when hidden. Check the total and tap Share with the count. Use Cancel to leave selection mode.\n\nCheck the preview, tap Share and choose an app in Android. Finish sending there. Opening the chooser clears your selection, even if you cancel.',
        emphasis: [['share badge', 'accent'], ['Share stories', 'accent'], ['Select titles', 'accent'], ['Share', 'accent'], ['Cancel', 'accent'], ['Share', 'accent']],
      },
      {
        id: 'library-backup',
        title: 'Keep a private backup',
        body: 'In Library management, choose Export Library. Check the counts and any skipped items, then tap Save backup and choose a location. Keep this file private.\n\nA backup can include My List, Watched, watch history, resume positions and playback source preferences. Older positions for watched stories may be skipped. Downloads and account details are excluded.',
        emphasis: [['Export Library', 'accent'], ['Save backup', 'accent']],
      },
      {
        id: 'library-import',
        title: 'Open stories or restore a backup',
        body: 'Choose Import Library in Library management and pick an Orion file, or open the .orion.json file with Orion if Android offers it. Preview the contents first. For received stories, tap Add to My List. New titles appear under Shared. Titles you already saved stay where they are.\n\nFor a backup, check the active profile and select collections. History, progress and source preferences restore together. Review merge keeps saved and watched titles and adds newer activity. Review replacement shows which collections will be overwritten. Back up first.\n\nCheck the changes before confirming. Other collections stay as they are. If sync is on, changes may reach Orion Cloud. The progress bar shows Orion’s work. Wait for the result before trying again. If Orion asks you to reopen after an interruption, reopen the app first. Don’t clear app data.',
        emphasis: [['Import Library', 'accent'], ['Add to My List', 'accent'], ['Review merge', 'accent'], ['Review replacement', 'accent']],
      },
    ],
  },
  {
    id: 'downloads',
    component: 'Downloads',
    sections: [
      {
        id: 'status',
        title: 'Find a download',
        body: 'Active shows work in progress. Completed shows titles ready for offline viewing. Needs attention helps you find files Orion cannot currently access.',
        emphasis: [['Active', 'strong'], ['Completed', 'accent'], ['Needs attention', 'strong']],
      },
      {
        id: 'offline',
        title: 'Watch offline',
        body: 'Play in Orion plays a completed download in Orion. When available, use Play Locally if you want to open the file with another compatible player.',
        emphasis: [['Play in Orion', 'accent'], ['Play Locally', 'accent']],
      },
      {
        id: 'manage',
        title: 'Manage downloads',
        body: 'Manage lets you select completed downloads for management. Use the Downloads settings gear to review the storage location, default quality and subtitle preferences.',
        emphasis: [['Manage', 'accent'], ['settings gear', 'accent']],
      },
    ],
  },
  {
    id: 'connect',
    component: 'Connect',
    sections: [
      {
        id: 'prepare',
        title: 'Get your devices ready',
        body: 'Orion Connect must be open on Orion Desktop. Connect both devices to the same local network before pairing.',
        emphasis: [['Orion Connect', 'strong'], ['same local network', 'accent']],
      },
      {
        id: 'pair',
        title: 'Pair the devices',
        body: 'Pair Desktop opens pairing. Enter the short-lived code shown on Desktop, or choose Scan QR Code and point the camera at the QR shown on Desktop. If the keyboard does not appear, tap Enter code.',
        emphasis: [['Pair Desktop', 'accent'], ['Scan QR Code', 'accent'], ['Enter code', 'strong']],
      },
      {
        id: 'remote',
        title: 'Use your phone as a remote',
        body: 'Once connected you can use the touchpad, directional pad, playback controls or keyboard. Use the connection indicator to disconnect when finished.',
        emphasis: [['connection indicator', 'accent']],
      },
    ],
  },
  {
    id: 'feedback',
    component: 'Feedback',
    sections: [
      {
        id: 'type',
        title: 'Choose the feedback type',
        body: 'Report a Problem describes something that did not work. Suggest a Feature explains an improvement. Choose General Feedback to share other thoughts.',
        emphasis: [['Report a Problem', 'accent'], ['Suggest a Feature', 'accent'], ['General Feedback', 'accent']],
      },
      {
        id: 'private',
        title: 'Review what you send',
        body: 'View included information lets you review diagnostics for a Problem report when enabled. Screenshots and a reply email are optional. Orion sends the report when you choose Send.',
        emphasis: [['View included information', 'accent'], ['Send', 'accent']],
      },
      {
        id: 'follow-up',
        title: 'Find a report or add context',
        body: 'View Feedback History shows sent reports on this device. Open one to copy its Feedback ID or select Add more information. Use Continue draft if you have an unfinished report.',
        emphasis: [['View Feedback History', 'accent'], ['Add more information', 'accent'], ['Continue draft', 'strong']],
      },
    ],
  },
];

function rgbColor(hex) {
  const channels = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
  return `rgb(${channels.join(', ')})`;
}

test.afterEach(() => testing.cleanup());
test.after(() => dom.window.close());

for (const {id, component, sections} of approved) {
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
    const viewport = harness.screen.getByTestId(`guide-scroll-${id}`);
    const headings = harness.within(viewport).getAllByRole('heading');
    assert.deepEqual(headings.map(node => node.textContent), [title, ...sections.map(section => section.title)]);
    const paragraphs = [...viewport.querySelectorAll(`[data-testid^="guide-body-${id}-"]`)];
    assert.deepEqual(paragraphs.map(node => [node.dataset.testid, node.textContent]),
      sections.map(section => [`guide-body-${id}-${section.id}`, section.body]));

    const {theme} = harness.env;
    const {studioAccentForeground} = harness.load(path.join(__dirname, '../src/features/appearance/appearanceStudioContrast.ts'));
    const accent = rgbColor(studioAccentForeground(theme, theme.elevated));
    const neutral = rgbColor(theme.text);
    const normal = rgbColor(theme.textSecondary);
    for (const [index, section] of sections.entries()) {
      const paragraph = paragraphs[index];
      assert.equal(getComputedStyle(paragraph).color, normal, section.title);
      const emphasized = [...paragraph.querySelectorAll('[data-testid^="guide-run-"]')].flatMap(node => {
        const {color, fontWeight} = getComputedStyle(node);
        return color === normal && fontWeight !== '700' ? [] : [[node.textContent, color, fontWeight]];
      });
      assert.deepEqual(emphasized, section.emphasis.map(([phrase, kind]) => [
        phrase, kind === 'accent' ? accent : neutral, '700',
      ]), section.title);
    }

    const action = harness.screen.getByRole('button',{name:'Got it'});
    assert.ok(viewport.contains(action));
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

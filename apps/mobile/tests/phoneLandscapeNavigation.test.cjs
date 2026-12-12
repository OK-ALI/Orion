'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { loader, read } = require('./helpers/animeModules.cjs');
const { hookHarness } = require('./helpers/playerHookHarness.cjs');
const ts = require('typescript');

const base = 'apps/mobile/';
const node = (type, props = {}) => ({ type, props });
const jsx = { jsx: node, jsxs: node, Fragment: 'Fragment' };
const noop = () => {};
const findAll = tree => Array.isArray(tree) ? tree.flatMap(findAll)
  : tree?.props ? [tree, ...findAll(tree.props.children)] : [];
const flatten = styles => Object.assign({}, ...[styles].flat(Infinity).filter(Boolean));
const label = (tree, name) => findAll(tree).find(item => item.props.accessibilityLabel === name);
const presets = loader({ react: { createContext: noop }, 'react-native': {},
  '../services/storageAdapter': {}, '../hooks/useSystemReducedMotion': {} })(base + 'src/context/ThemeContext.tsx');

function landscapeFixture(env, extra = {}) {
  const hook = hookHarness();
  const routes = [];
  const theme = env.theme ?? presets.ORION_MOBILE_THEMES['projector-silver'];
  const appearance = { theme, preferences: { reducedMotion: !!env.reduced }, effectiveAppearanceThemeId: theme.id };
  const themeContext = { useOrionTheme: () => appearance };
  const router = { push: value => routes.push(value), setParams: value => routes.push(value) };
  const rn = Object.fromEntries(['View', 'Text', 'Pressable', 'ScrollView', 'FlatList', 'Modal', 'TextInput', 'Image', 'KeyboardAvoidingView'].map(key => [key, key]));
  const mocks = {
    'react/jsx-runtime': jsx, react: hook.react,
    'react-native': { ...rn, useWindowDimensions: () => env, Platform: { OS: 'android' }, I18nManager: env.direction,
      Animated: { Value: class { setValue() {} }, View: 'View', timing: noop, parallel: () => ({start: done => done()}) },
      Keyboard: { addListener: () => ({ remove: noop }), isVisible: () => false },
      StyleSheet: { create: x => x, hairlineWidth: 1, absoluteFill: { position: 'absolute', inset: 0 } } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => env.insets },
    'expo-router': { useRouter: () => router, usePathname: () => '/downloads', useIsFocused: () => true, useFocusEffect: noop,
      useLocalSearchParams: () => ({ tab: env.tab }) },
    '@expo/vector-icons': { Ionicons: 'Icon' }, 'expo-blur': { BlurView: 'View' }, 'expo-linear-gradient': { LinearGradient: 'View' },
    '../context/ThemeContext': themeContext, '../../context/ThemeContext': themeContext, '../../src/context/ThemeContext': themeContext,
    '../context/NetworkContext': { useNetworkStatus: () => ({ remoteReady: true }) },
    './SidebarDrawer': { SidebarDrawer: 'SidebarDrawer' },
    '../../src/components/MobilePageHeader': { MobilePageHeader: 'PageHeader' },
    '../../components/MobilePageHeader': { MobilePageHeader: 'PageHeader' },
    '../../src/components/OrionDialog': { OrionDialog: 'Dialog' },
    '../../src/services/downloadManager': { getMobileDownloadCapability: () => ({ available: true }) },
    '../../src/features/downloads/DownloadActivityList': { DownloadActivityList: 'DownloadList' },
    '../../src/features/downloads/downloadCandidateCapture': {}, '../../src/features/downloads/downloadIdentity': {},
    '../../src/features/playback/mobileSources': {}, '../../src/features/downloads/DownloadManagementSheet': { DownloadManagementSheet: 'Management' },
    '../../src/features/downloads/downloadRepository': {
      deriveMobileDownloadLibrarySummaryV1: () => ({ completedTitleCount: 1, needsAttentionCount: 0, storedBytes: 1048576 }),
      listMobileDownloadAssetsV1: () => env.empty ? [] : [{ assetId: 'fixture' }],
      listMobileDownloadJobsV1: () => env.empty ? [] : [{ id: 'job', state: 'downloading' }],
      listOfflineMediaEntriesV1: () => env.empty ? [] : [{ entryId: 'fixture' }], subscribeMobileDownloadRepositoryV1: () => noop,
    },
    '../../src/features/downloads/nativeDownloadEngine': {},
    '../../src/features/downloads/downloadPreferences': { getMobileDownloadPreferencesV1: () => ({ preferredQuality: 'best' }), subscribeMobileDownloadPreferencesV1: () => noop },
    ...extra,
  };
  const load = loader(mocks);
  return { hook, load: file => load(base + file), routes, theme };
}

function originalHeaderProps(file) {
  const source = ts.createSourceFile(file, read(base + file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let attributes;
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'MobilePageHeader') {
      assert.equal(attributes, undefined, file);
      attributes = new Map(node.attributes.properties.map(attribute => [attribute.name.getText(source), attribute.initializer]));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(attributes, file);
  const props = Object.fromEntries(['eyebrow','title','subtitle'].map(key => [key,attributes.get(key)?.text]));
  props.reserveFloatingTriggerInLandscape = attributes.has('reserveFloatingTriggerInLandscape');
  return props;
}

const routes = ['app/(tabs)/settings.tsx', 'app/(tabs)/downloads.tsx', 'src/features/library/LibraryScreen.tsx', 'src/features/connect/ConnectScreen.tsx'];
const modes = [
  { name: 'portrait', width: 390, height: 844, fontScale: 1, handsetLandscape: false, expected: 18, insets: { top: 24, bottom: 20, left: 0, right: 0 } },
  { name: 'landscape left cutout', width: 891, height: 411, fontScale: 1, handsetLandscape: true, expected: 119, insets: { top: 24, bottom: 20, left: 47, right: 0 } },
  { name: 'compact reverse cutout', width: 568, height: 320, fontScale: 1.3, handsetLandscape: true, expected: 72, insets: { top: 24, bottom: 20, left: 0, right: 44 } },
  { name: 'increased display zoom and text', width: 520, height: 290, fontScale: 2, handsetLandscape: true, expected: 96, insets: { top: 28, bottom: 16, left: 24, right: 30 } },
  { name: 'tablet', width: 1080, height: 720, fontScale: 1.3, handsetLandscape: false, expected: 32, insets: { top: 24, bottom: 20, left: 0, right: 0 } },
];

if (require.main === module) {
  for (const env of modes) test(`Phone navigation and all four header offsets in ${env.name}`, () => {
    const f = landscapeFixture(env);
    const { MobilePageHeader } = f.load('src/components/MobilePageHeader.tsx');
    const { FloatingSidebarTrigger } = f.load('src/components/FloatingSidebarTrigger.tsx');
    f.hook.start(FloatingSidebarTrigger, {});
    const trigger = label(f.hook.result, 'Open navigation');
    if (Math.min(env.width, env.height) >= 600) assert.equal(trigger, undefined);
    else assert.ok(trigger);
    for (const file of routes) {
      const props = originalHeaderProps(file);
      assert.equal(props.reserveFloatingTriggerInLandscape, true, file);
      const trailing = node('Pressable', { accessibilityLabel: 'Existing trailing action' });
      const header = MobilePageHeader({...props, trailing});
      assert.equal(flatten(header.props.style).paddingLeft, env.expected, file);
      assert.equal(flatten(header.props.style).width, '100%', file);
      assert.equal(label(header, 'Existing trailing action'), trailing);
      if (env.handsetLandscape) {
        const face = flatten(trigger.props.style({ pressed: false }));
        const contents = flatten(trigger.props.children.props.style);
        const container = findAll(f.hook.result).find(view => view.props.children === trigger);
        const hitRight = flatten(container.props.style).left + contents.width + 2 * face.borderWidth + trigger.props.hitSlop;
        assert.ok(hitRight < flatten(header.props.style).paddingLeft, `the full nominal target ends at ${hitRight}`);
      }
    }
    f.hook.dispose();
  });

  test('Reserve geometry leaves the drawer owner and open/close paths in use', async () => {
    const f = landscapeFixture(modes[2]);
    f.hook.start(f.load('src/components/FloatingSidebarTrigger.tsx').FloatingSidebarTrigger, {});
    const drawer = () => findAll(f.hook.result).find(item => item.type === 'SidebarDrawer');
    assert.equal(drawer().props.visible,false);
    label(f.hook.result,'Open navigation').props.onPress();
    await f.hook.settle();
    assert.equal(drawer().props.visible,true);
    drawer().props.onClose();
    await f.hook.settle();
    assert.equal(drawer().props.visible,false);
    f.hook.dispose();
  });
}

const home = 'app/(tabs)/index.tsx';
const discover = 'src/features/discover/DiscoverScreen.tsx';
const glimpse = 'src/features/glimpse/GlimpseScreen.tsx';
const layoutEvent = width => ({nativeEvent:{layout:{x:0,y:0,width,height:120}}});
const zero = { ...modes[2], name:'zero residual landscape', insets:{left:0,right:0,top:24,bottom:20} };
const sampleAction = node('Pressable',{ accessibilityLabel:'Trailing test action', hitSlop:4, style:{width:48,height:48} });

function fixtureHeader(env, props){
  const fixture=landscapeFixture(env);
  fixture.hook.start(fixture.load('src/components/MobilePageHeader.tsx').MobilePageHeader,props);
  return fixture;
}

function fixtureConnect(env, connected){
  const calls=[];
  const controller={isConnected:connected,connectionState:connected?'connected':'idle',pulseAnim:0,showPairingModal:false,
    setPairingMethod:method=>calls.push(method), setPinCode:pin=>calls.push(pin),
    setShowPairingModal:visible=>calls.push(visible),setShowDisconnectModal:visible=>calls.push(visible)};
  const fixture=landscapeFixture(env,{
    './useConnectController':{useConnectController:()=>controller},
    './SmartConnectPairingModal':{SmartConnectPairingModal:'Pairing'}, './UnifiedRemoteSurface':{UnifiedRemoteSurface:'RemoteSurface'},
    '../../components/OrionDialog':{OrionDialog:'Notice'},
  });
  fixture.hook.start(fixture.load('src/features/connect/ConnectScreen.tsx').default,{});
  return { fixture, calls, props:findAll(fixture.hook.result).find(x=>x.type==='PageHeader').props };
}

function fixtureLibraryHistory(env){
  const pan={};
  for(const method of ['activeOffsetX','failOffsetY','onBegin','onUpdate','onEnd']) pan[method]=()=>pan;
  const fixture=landscapeFixture({...env,tab:'history'}, {
    'react-native-gesture-handler':{Gesture:{Pan:()=>pan},GestureDetector:'GestureDetector'},
    'react-native-reanimated':{default:{View:'View'},runOnJS:fn=>fn,useAnimatedStyle:fn=>fn(),useSharedValue:value=>({value}),withTiming:value=>value},
    '../../context/LibraryContext':{useLibrary:()=>({saved:{},savedOrder:[],history:[{id:1}],progress:{},watched:{},getContinueWatching:()=>[]})},
    '../account/LibraryProfileContext':{useOrionLibraryProfile:()=>({session:null})},
    '../../context/PerformanceContext':{usePerformanceProfile:()=>({resolvedProfile:'balanced'})},
    '../../services/storageAdapter':{mmkvStorageAdapter:{get:()=>null}},
    '../../components/MediaCard':{MediaCard:'MediaCard'}, '../../components/OrionDialog':{OrionDialog:'Dialog'},
    './ContinueWatchingCard':{ContinueWatchingCard:'ContinueCard'}, './HistoryRow':{HistoryRow:'HistoryRow'},
    './LibrarySortDialog':{LibrarySortDialog:'SortDialog'}, './playbackLibrary':{historyEntryKey:()=> 'fixture',selectLatestHistory:items=>items},
  });
  fixture.hook.start(fixture.load('src/features/library/LibraryScreen.tsx').default,{});
  return { fixture, props:findAll(fixture.hook.result).find(x=>x.type==='PageHeader').props };
}

function nominalMenu(fixture){
  const trigger=label(fixture.hook.result,'Open navigation');
  const host=findAll(fixture.hook.result).find(view=>view.props.children===trigger);
  const face=flatten(trigger.props.style({pressed:false}));
  const artwork=flatten(trigger.props.children.props.style);
  const {left,top}=flatten(host.props.style);
  return { left:left-trigger.props.hitSlop, right:left+artwork.width+2*face.borderWidth+trigger.props.hitSlop,
    top:top-trigger.props.hitSlop, bottom:top+artwork.height+2*face.borderWidth+trigger.props.hitSlop };
}

if(require.main===module){
  for(const {name,env,left,right} of [
    {name:'zero horizontal residuals',env:zero,left:72,right:18},
    {name:'full 47dp left residual',env:modes[1],left:119,right:18},
    {name:'full 44dp right residual',env:modes[2],left:72,right:62},
    {name:'constrained 200% text and display zoom',env:modes[3],left:96,right:48},
    {name:'side cutout already consumed by host',env:{...zero,width:477,rawInsets:{left:47,right:44}},left:72,right:18},
    {name:'outside the window frame, no side residual',env:{...zero,rawInsets:{left:47,right:0}},left:72,right:18},
  ]) test(`Phone landscape safe edges and nominal 50dp target: ${name}`,()=>{
    const props={...originalHeaderProps(routes[0]),trailing:sampleAction};
    const f=fixtureHeader(env,props);
    const head=flatten(f.hook.result.props.style);
    const triggerEnv=landscapeFixture(env);
    triggerEnv.hook.start(triggerEnv.load('src/components/FloatingSidebarTrigger.tsx').FloatingSidebarTrigger,{});
    const target=nominalMenu(triggerEnv);
    assert.deepEqual([head.paddingLeft,head.paddingRight],[left,right]);
    assert.equal(target.right-target.left,50);
    assert.equal(target.bottom-target.top,50);
    assert.equal(target.left-env.insets.left,12);
    assert.equal(head.paddingLeft-target.right,10);
    assert.ok(target.top>=env.insets.top);
    assert.equal(head.paddingRight-env.insets.right,18);
    assert.equal(label(f.hook.result,'Trailing test action'),sampleAction);
    assert.equal(styleHeaderWidth(f),'100%');
    triggerEnv.hook.dispose();
    f.hook.dispose();
  });

  for(const file of [home,discover,glimpse]) test(`Existing landscape reservation is aligned with the hamburger for ${file}`, async()=>{
    const env={...modes[3],insets:{...modes[3].insets,left:47,right:44}};
    const props={...originalHeaderProps(file),trailing:file===home?undefined:sampleAction};
    assert.equal(props.reserveFloatingTriggerInLandscape,true);
    const f=fixtureHeader(env,props);
    f.hook.result.props.onLayout(layoutEvent(file===glimpse?260:env.width));
    await f.hook.settle();
    const style=flatten(f.hook.result.props.style);
    assert.equal(style.paddingLeft,119);
    assert.equal(style.paddingRight,file===glimpse?18:62);
    const topRow=f.hook.result.props.children[0];
    if(props.trailing) assert.equal(flatten(topRow.props.children[0].props.style).flexShrink,1);
    assert.equal(flatten(f.hook.result.props.children[1].props.style).fontSize,30);
    f.hook.dispose();
  });

  test('Header only applies the locally relevant residual after a right-side ancestor or pane has consumed some of it',async()=>{
    const env={...modes[2]};
    const f=fixtureHeader(env,{...originalHeaderProps(routes[0]),trailing:sampleAction});
    for(const [used,expected] of [[0,62],[20,42],[44,18],[80,18]]){
      f.hook.result.props.onLayout(layoutEvent(env.width-used));
      await f.hook.settle();
      assert.equal(flatten(f.hook.result.props.style).paddingRight,expected);
    }
    env.width=680;
    f.hook.update({ ...originalHeaderProps(routes[0]),trailing:sampleAction });
    assert.equal(flatten(f.hook.result.props.style).paddingRight,62,'a stale measurement from the old width cannot under-protect a new window');
    f.hook.dispose();
  });

  for(const swap of [true,false]) test(`RTL layouts use the actual inset when React Native style swapping is ${swap?'on':'off'}`,async()=>{
    const env={...modes[1],direction:{isRTL:true,doLeftAndRightSwapInRTL:swap},
      insets:{...modes[1].insets,left:47,right:44}};
    const menu=landscapeFixture(env);
    menu.hook.start(menu.load('src/components/FloatingSidebarTrigger.tsx').FloatingSidebarTrigger,{});
    const target=nominalMenu(menu);
    assert.equal(target.left,12+(swap?44:47));
    const f=fixtureHeader(env,{...originalHeaderProps(glimpse),trailing:sampleAction});
    const initial=flatten(f.hook.result.props.style);
    assert.deepEqual([initial.paddingLeft,initial.paddingRight],swap?[116,65]:[119,62]);
    assert.equal(initial.paddingLeft-target.right,10);
    f.hook.result.props.onLayout(layoutEvent(260));
    await f.hook.settle();
    const narrow=flatten(f.hook.result.props.style);
    assert.deepEqual([narrow.paddingLeft,narrow.paddingRight],swap?[116,18]:[72,62]);
    menu.hook.dispose();
    f.hook.dispose();
  });

  for(const env of [modes[0],modes[4],{...modes[0],width:720,height:1080,name:'tablet portrait',expected:32}])
    test(`Horizontal window offset leaves ${env.name} geometry unchanged`,()=>{
      const f=fixtureHeader({...env,insets:{...env.insets,left:47,right:44}},{...originalHeaderProps(routes[0]),trailing:sampleAction});
      const style=flatten(f.hook.result.props.style);
      assert.equal(style.paddingLeft,env.expected);
      assert.equal(style.paddingRight,env.expected);
      assert.equal(f.hook.result.props.onLayout,undefined);
      f.hook.dispose();
    });

  test('Reverse landscape separates actual Downloads actions and keeps Settings and reduced-motion Search destinations',async()=>{
    const env={...modes[2],reduced:true};
    const screen=landscapeFixture(env);
    screen.hook.start(screen.load('app/(tabs)/downloads.tsx').default,{});
    const props=findAll(screen.hook.result).find(x=>x.type==='PageHeader').props;
    const header=fixtureHeader(env,props);
    const gear=label(header.hook.result,'Open download settings');
    const face=flatten(gear.props.style({pressed:false}));
    const head=flatten(header.hook.result.props.style);
    const gearRight=env.width-head.paddingRight;
    assert.deepEqual([face.width,face.height],[48,48]);
    assert.equal(env.width-env.insets.right-gearRight,18);
    const shortcut=landscapeFixture(env);
    shortcut.hook.start(shortcut.load('src/components/GlobalSearchShortcut.tsx').GlobalSearchShortcut,{});
    const search=label(shortcut.hook.result,'Search Orion');
    const searchTop=env.height-flatten(shortcut.hook.result.props.style).bottom
      -flatten(search.props.style({pressed:false})).height-search.props.hitSlop;
    assert.ok(head.paddingTop+face.height<searchTop);
    gear.props.onPress();
    search.props.onPress();
    assert.deepEqual(screen.routes,[{pathname:'/(tabs)/settings',params:{section:'downloads'}}]);
    assert.equal(shortcut.routes[0].pathname,'/discover');
    screen.hook.dispose();
    header.hook.dispose();
    shortcut.hook.dispose();
  });

  test('Actual Library History action and Connect Pair/Live actions receive the reserved right edge',async()=>{
    const env=modes[2];
    const library=fixtureLibraryHistory(env);
    const pair=fixtureConnect(env,false);
    const live=fixtureConnect(env,true);
    for(const [f,action] of [[library,'Clear watch history'],[pair,'Pair Orion Desktop'],[live,'Disconnect Orion Desktop']]){
      const header=fixtureHeader(env,f.props);
      const button=label(header.hook.result, action);
      assert.ok(button);
      assert.equal(flatten(header.hook.result.props.style).paddingRight,62);
      button.props.onPress();
      await f.fixture.hook.settle();
      header.hook.dispose();
      f.fixture.hook.dispose();
    }
    assert.deepEqual(pair.calls,['pin','',true]);
    assert.deepEqual(live.calls,[true]);
  });

  test('All built-in and Custom accents keep their original header roles and the same inset geometry',()=>{
    const inherited={accent:null,background:null,surface:null,text:null,border:null};
    const choices={followSystem:true,lightTheme:'custom-light',darkTheme:'custom',manualTheme:'custom-light',
      custom:{light:{...inherited,accent:'#91337A'},dark:{rendering:'adaptive',colors:{...inherited,accent:'#79CBBB'}}}};
    const themes=[...Object.values(presets.ORION_MOBILE_THEMES),presets.ARCTIC_BLUE_THEME,
      presets.resolveAppliedAppearancePalette('custom-light',choices),presets.resolveAppliedAppearancePalette('custom',choices)];
    for(const theme of themes){
      const f=fixtureHeader({...modes[1],theme,reduced:true},originalHeaderProps(routes[0]));
      const [row,title,subtitle]=f.hook.result.props.children;
      assert.equal(flatten(row.props.children[0].props.style).color,theme.accent);
      assert.equal(flatten(title.props.style).color,theme.text);
      assert.equal(flatten(subtitle.props.style).color,theme.textSecondary);
      assert.equal(flatten(f.hook.result.props.style).paddingLeft,119);
      f.hook.dispose();
    }
  });
}

function styleHeaderWidth(fixture){return flatten(fixture.hook.result.props.style).width;}

module.exports = { landscapeFixture, modes, findAll, flatten, label, originalHeaderProps, fixtureConnect, fixtureLibraryHistory };

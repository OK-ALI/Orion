'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function load(relative, mocks) {
  const fileName = path.join(__dirname, '..', relative);
  const file = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function('require', 'exports', file.outputText)(id => {
    assert.ok(Object.hasOwn(mocks, id), id);
    return mocks[id];
  }, exports);
  return exports;
}

function harness(enabled = true, perform) {
  const effects = [];
  const components = load('src/components/TouchFeedbackControls.tsx', {
    react: {
      forwardRef: render => render,
      createContext: value => ({ value, Provider: 'Provider' }),
      useContext: () => enabled,
      useLayoutEffect: run => run(),
      useRef: value => ({ current: value }),
    },
    'react/jsx-runtime': { jsx: (kind, props) => ({ kind, props }) },
    'react-native': { Pressable: 'Pressable', Switch: 'Switch', Text: 'Text' },
    '../services/touchFeedback': { playTouchFeedback: perform ?? (effect => effects.push(effect)) },
  });
  return { ...components, effects };
}

const event = (target, timestamp) => ({ nativeEvent: { target, timestamp } });

test('separate presses tap once while nested delivery of a press does not vibrate twice', () => {
  const { Pressable, effects } = harness();
  const ref = { current: null };
  let calls = 0;
  const row = Pressable({ testID: 'row', onPress: () => calls++ }, ref).props;
  const card = Pressable({ onPress: () => calls++ }).props;
  row.onPress(event('9', 100));
  card.onPress(event(9, 100));
  row.onPress(event('9', 101));
  assert.deepEqual(effects, ['tap', 'tap']);
  assert.equal(calls, 3);
  assert.equal(row.ref, ref);
  assert.equal(row.testID, 'row');
});

test('selected radio, disabled controls, cancelled gestures and excluded player controls are quiet', () => {
  const { Pressable, effects } = harness();
  const noOp = () => {};
  Pressable({ onPress: noOp, accessibilityRole: 'radio', accessibilityState: { checked: true } }).props.onPress(event(1, 100));
  Pressable({ onPress: noOp, disabled: true }).props.onPress(event(2, 100));
  Pressable({ onPress: noOp, feedback: 'none' }).props.onPress(event(3, 100));
  Pressable({ onPress: noOp, onPressIn: noOp, onPressOut: noOp }).props.onPressIn(event(4, 100));
  const player = harness(false);
  player.Pressable({ onPress: noOp }).props.onPress(event(1, 100));
  player.Switch({ value: false, onValueChange: noOp }).props.onValueChange(true);
  assert.deepEqual(player.effects, []);
  assert.deepEqual(effects, []);
});

test('switch directions, a long press, and a link each request one matching effect', () => {
  const { Switch, Pressable, Text, effects } = harness();
  const changes = [];
  const control = Switch({ value: false, onValueChange: next => changes.push(next) }).props;
  control.onValueChange(false);
  control.onValueChange(true);
  control.onValueChange(true);
  Switch({ value: true, onValueChange: next => changes.push(next) }).props.onValueChange(false);
  const held = event(1, 100);
  Pressable({ onLongPress: () => changes.push('held') }).props.onLongPress(held);
  Pressable({ onPress: () => changes.push('released') }).props.onPress(held);
  Text({ onPress: () => changes.push('link') }).props.onPress(event(1, 101));
  assert.deepEqual(changes, [false, true, true, false, 'held', 'released', 'link']);
  assert.deepEqual(effects, ['toggleOn', 'toggleOff', 'tap', 'tap']);
});

function loadService(native) {
  return load('src/services/touchFeedback.ts', {
    react: { useSyncExternalStore: (_subscribe, read) => read() },
    'react-native': {
      Platform: { OS: 'android' },
      NativeModules: { OrionTouchFeedback: native },
    },
  });
}

test('startup is quiet, disabling survives bridge reload, and enabling confirms only once', async () => {
  let persisted = true;
  const effects = [];
  const start = () => loadService({
    initiallyEnabled: persisted,
    setEnabled: async enabled => { persisted = enabled; return true; },
    perform: (effect, target) => effects.push([effect, target]),
  });
  let service = start();
  let saving;
  const masterSwitch = service => harness(true, service.playTouchFeedback).Switch({
    feedback: 'none',
    value: service.useTouchFeedback().enabled,
    onValueChange: value => { saving = service.setTouchFeedbackEnabled(value); },
  }).props;
  assert.deepEqual(effects, []);
  masterSwitch(service).onValueChange(false);
  await saving;
  service = start();
  assert.equal(service.useTouchFeedback().enabled, false);
  service.playTouchFeedback('section');
  harness(true, service.playTouchFeedback).Pressable({ onPress() {} }).props.onPress(event(42, 1));
  assert.deepEqual(effects, []);
  const control = masterSwitch(service);
  control.onValueChange(true);
  const firstEnable = saving;
  control.onValueChange(true);
  await Promise.all([firstEnable, saving]);
  assert.deepEqual(effects, [['toggleOn', 0]]);
  service = start();
  assert.equal(service.useTouchFeedback().enabled, true);
  const button = harness(true, service.playTouchFeedback).Pressable({ onPress() {} }).props;
  button.onPress(event(42, 2));
  assert.deepEqual(effects, [['toggleOn', 0], ['tap', 42]]);
});

test('Settings section feedback runs once on a manual crossing and stays quiet during a jump', () => {
  const settings = fs.readFileSync(path.join(__dirname, '../app/(tabs)/settings.tsx'), 'utf8');
  const file = ts.createSourceFile('settings.tsx', settings, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function findScroll(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'handleScroll') {
      return node.initializer.arguments[0];
    }
    return ts.forEachChild(node, findScroll);
  }
  const callback = findScroll(file).getText(file);
  const { outputText } = ts.transpileModule(`exports.scroll = ${callback};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const scope = {};
  const effects = [];
  const touch = { section: null, y: 0, dragging: false, momentum: false, lastTick: 0 };
  new Function('exports', 'orderedSections', 'sectionOffsets', 'scrollFeedback', 'studioOpen',
    'navigation', 'Date', 'playTouchFeedback', 'setCurrentSectionId', outputText)(
    scope, [{ id: 'account' }, { id: 'appearance' }], { current: { account: 0, appearance: 100 } },
    { current: touch }, false, { isFocused: () => true }, { now: () => 200 },
    effect => effects.push(effect), () => {},
  );
  const scroll = y => scope.scroll({ nativeEvent: { contentOffset: { y } } });
  scroll(0);
  scroll(100);
  scroll(0);
  assert.deepEqual(effects, []);
  touch.dragging = true;
  scroll(100);
  scroll(101);
  scroll(0);
  assert.deepEqual(effects, ['section']);
});

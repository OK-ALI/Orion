'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { read } = require('./helpers/animeModules.cjs');
const { findAll, flatten, label, landscapeFixture, modes } = require('./phoneLandscapeNavigation.test.cjs');

const noop = () => {};
const editorLabel = 'Six-digit Orion Desktop pairing code';
const connectFolder = 'src/features/connect/';

function pairingFixture(env = modes[2], platform = 'android', native = false) {
  const events = new Map(), work = [], calls = [], requests = [], cancellations = [];
  let focused = false, keyboard = false;
  const editor = {
    tag: 24,
    isFocused: () => focused,
    focus() { focused = true; calls.push('focus'); },
    blur() { focused = false; calls.push('blur'); },
  };
  let scheduled;
  const fixture = landscapeFixture(env, {
    'expo-camera': { CameraView: 'CameraView' },
    'react-native': {
      ...Object.fromEntries(['View','Text','Pressable','ScrollView','Modal','TextInput','KeyboardAvoidingView'].map(key => [key,key])),
      Animated: { View: 'View' }, Platform: { OS: platform },
      findNodeHandle: input => input.tag,
      NativeModules: native ? { OrionConnectPinIme: {
        showPinKeyboard: (tag, id) => new Promise(resolve => requests.push({ tag, id, resolve })),
        cancelPinKeyboard: id => cancellations.push(id),
      } } : {},
      useWindowDimensions: () => env, StyleSheet: { create: x => x, absoluteFill: { position: 'absolute', inset: 0 } },
      Keyboard: { isVisible: () => keyboard, addListener(name, callback) { events.set(name,callback); return { remove: () => events.delete(name) }; } },
      InteractionManager: { runAfterInteractions(fn) {
        const job = { fn, cancelled: false };
        work.push(job);
        return { cancel: () => { job.cancelled = true; } };
      } },
    },
    '../../components/ArcticModalStatusBar': { ArcticModalScrim: 'ArcticModalScrim', usesInheritedArcticModalStatusBar: id => id === 'arctic-blue' },
  });
  const controller = {
    pairingMethod: 'pin', showPairingModal: true, pinCode: '123', desktopIp: '', cameraPermission: { granted: true },
    discoveredDesktops: [], hiddenPinInputRef: { current: editor },
    setShowPairingModal(value) { controller.showPairingModal = value; },
    setPairingMethod(value) { controller.pairingMethod = value; },
    handlePinChange(value) { calls.push(`PIN ${value.length} digits`); },
    handleConnect() { calls.push('verify'); }, scanLineAnim: 0,
    handleBarCodeScanned: noop, prepareDirectIp: noop,
  };
  const { SmartConnectPairingModal } = fixture.load(connectFolder + 'SmartConnectPairingModal.tsx');
  fixture.hook.start(SmartConnectPairingModal, { controller });
  const element = name => label(fixture.hook.result, name);
  const byType = type => findAll(fixture.hook.result).find(item => item.type === type);
  function press(text) {
    const item = findAll(fixture.hook.result).find(x => x.type === 'Pressable' &&
      findAll(x.props.children).some(child => child.type === 'Text' && child.props.children === text));
    assert.ok(item,text);
    item.props.onPress();
  }
  function update() { fixture.hook.update({ controller }); }
  async function showPin(first) {
    if (first === 'show') controller.hiddenPinInputRef.current = null;
    (first === 'layout' ? element(editorLabel).props.onLayout : byType('Modal').props.onShow)();
    await fixture.hook.settle();
    assert.equal(work.length,0);
    if (first === 'show') controller.hiddenPinInputRef.current = editor;
    (first === 'layout' ? byType('Modal').props.onShow : element(editorLabel).props.onLayout)();
    await fixture.hook.settle();
    assert.equal(work.length,1);
    scheduled = work[0];
  }
  return { ...fixture, editor, controller, events, calls, work, requests, cancellations, showPin, press, update, byType, element,
    get scheduled() { return scheduled; },
    emitKeyboard(value) { keyboard = value; events.get(value ? 'keyboardDidShow' : 'keyboardDidHide')?.(); },
    setFocused(value) { focused = value; },
  };
}

if (require.main === module) {
  for (const order of ['layout','show']) test(`PIN autofocus waits for modal show and the attached editor (${order} first)`, async () => {
    const f = pairingFixture();
    await f.showPin(order);
    assert.deepEqual(f.calls, []);
    f.scheduled.fn();
    f.scheduled.fn();
    assert.deepEqual(f.calls, ['focus']);
    f.element(editorLabel).props.onLayout();
    await f.hook.settle();
    assert.equal(f.work.length,1);
    f.hook.dispose();
    assert.equal(f.events.size,0);
  });

  test('Enter code retries the same editor after native blur and coalesces repeated presses', async () => {
    const f = pairingFixture();
    await f.showPin('show');
    f.scheduled.fn();
    f.emitKeyboard(true);
    await f.hook.settle();
    f.emitKeyboard(false);
    await f.hook.settle();
    f.press('Enter code');
    f.press('Enter code');
    assert.deepEqual(f.calls, ['focus','blur']);
    f.element(editorLabel).props.onBlur();
    f.element(editorLabel).props.onBlur();
    assert.deepEqual(f.calls, ['focus','blur','focus']);
    const props = f.element(editorLabel).props;
    assert.equal(props.ref.current, f.editor);
    assert.equal(props.value, '123');
    assert.equal(props.keyboardType, 'number-pad');
    assert.equal(props.inputMode, 'numeric');
    assert.equal(props.maxLength, 6);
    props.onChangeText('123456');
    f.press('Verify & Connect');
    assert.deepEqual(f.calls.slice(-2), ['PIN 6 digits','verify']);
    f.hook.dispose();
  });

  for (const exit of ['Back','Cancel','QR Scan','Direct IP']) test(`${exit} invalidates queued autofocusing and explicit recovery`, async () => {
    const f = pairingFixture();
    await f.showPin('layout');
    f.setFocused(true);
    f.press('Enter code');
    const staleBlur = f.element(editorLabel).props.onBlur;
    if (exit === 'Back') f.byType('Modal').props.onRequestClose();
    else f.press(exit);
    f.scheduled.fn();
    staleBlur();
    assert.deepEqual(f.calls,['blur']);
    f.update();
    await f.hook.settle();
    assert.equal(f.scheduled.cancelled,true);
    if (exit === 'QR Scan' || exit === 'Direct IP') {
      assert.equal(f.element(editorLabel),undefined);
      if (exit === 'QR Scan') assert.equal(f.byType('CameraView').props.onBarcodeScanned,f.controller.handleBarCodeScanned);
      f.controller.hiddenPinInputRef.current = { isFocused: () => false, focus() { f.calls.push('new focus'); } };
      f.press('PIN Code');
      f.update();
      f.element(editorLabel).props.onLayout();
      await f.hook.settle();
      f.work.at(-1).fn();
      assert.deepEqual(f.calls,['blur','new focus']);
    }
    f.hook.dispose();
  });

  test('Current editor detachment cancels ownership and a dismissed sheet needs a new onShow', async () => {
    const f = pairingFixture();
    await f.showPin('show');
    f.controller.hiddenPinInputRef.current = null;
    f.scheduled.fn();
    assert.deepEqual(f.calls,[]);
    f.controller.showPairingModal = false;
    f.update();
    await f.hook.settle();
    f.controller.showPairingModal = true;
    f.controller.hiddenPinInputRef.current = f.editor;
    f.update();
    f.element(editorLabel).props.onLayout();
    await f.hook.settle();
    assert.equal(f.work.length,1);
    f.byType('Modal').props.onShow();
    await f.hook.settle();
    f.work.at(-1).fn();
    assert.deepEqual(f.calls,['focus']);
    f.hook.dispose();
  });

  for (const env of modes) test(`Pairing uses the intended scroll owner and fullscreen IME policy in ${env.name}`, async () => {
    const f = pairingFixture(env);
    assert.equal(f.element(editorLabel).props.disableFullscreenUI,env.handsetLandscape ? true : undefined);
    const scroll = f.byType('ScrollView');
    assert.equal(scroll.props.keyboardShouldPersistTaps,'handled');
    if (env.handsetLandscape) {
      const card = flatten(scroll.props.style);
      assert.equal(card.backgroundColor,f.theme.elevated);
      assert.equal(card.flexShrink,1);
      assert.equal(card.maxHeight,'100%');
      assert.equal(flatten(scroll.props.children.props.style).backgroundColor,undefined);
      f.controller.pairError = 'Synthetic expired code';
      f.update();
      const content = findAll(f.byType('ScrollView'));
      for (const text of ['Synthetic expired code','Cancel','Enter code','Desktop not found? Use Direct IP']) {
        assert.ok(content.some(x => x.type === 'Text' && x.props.children === text),text);
      }
    } else {
      assert.equal(scroll.props.style,undefined);
      assert.equal(flatten(scroll.props.children.props.style).backgroundColor,f.theme.elevated);
    }
    f.hook.dispose();
  });

  for (const [env, first] of [[modes[0], 'layout'], [modes[1], 'show'], [modes[2], 'show']]) {
    test(`Android PIN requests the actual accessible editor once in ${env.name} (${first} first)`, async () => {
      const f = pairingFixture(env, 'android', true);
      const editor = f.element(editorLabel).props;
      const show = f.byType('Modal').props.onShow;
      assert.equal(editor.ref.current, f.editor);
      assert.equal(editor.nativeID, 'orion-connect-pairing-pin');
      assert.equal(editor.inputMode, 'numeric');
      if (first === 'show') f.controller.hiddenPinInputRef.current = null;
      (first === 'show' ? show : editor.onLayout)();
      assert.equal(f.requests.length, 0);
      f.controller.hiddenPinInputRef.current = f.editor;
      (first === 'show' ? editor.onLayout : show)();
      show();
      editor.onLayout();
      assert.deepEqual(f.requests.map(request => request.tag), [f.editor.tag]);
      assert.deepEqual(f.calls, []);
      assert.deepEqual(f.work, []);
      f.requests[0].resolve(true);
      f.setFocused(true);
      f.emitKeyboard(true);
      await f.hook.settle();
      assert.ok(!findAll(f.hook.result).some(item => item.type === 'Text' && item.props.children === 'Enter code'));
      assert.equal(f.requests.length, 1);
      f.emitKeyboard(false);
      await f.hook.settle();
      editor.onLayout();
      assert.equal(f.requests.length, 1);
      f.press('Enter code');
      f.press('Enter code');
      assert.deepEqual(f.requests.map(request => request.tag), [f.editor.tag, f.editor.tag]);
      assert.deepEqual(f.calls, []);
      f.hook.dispose();
      assert.deepEqual(f.cancellations, [f.requests[1].id]);
      assert.equal(f.events.size, 0);
    });
  }

  for (const exit of ['Back', 'Cancel', 'QR Scan']) {
    test(`Android ${exit} cancels the previous editor and stale completion leaves the new PIN request alone`, async () => {
      const f = pairingFixture(modes[2], 'android', true);
      const oldLayout = f.element(editorLabel).props.onLayout;
      f.byType('Modal').props.onShow();
      const [old] = f.requests;
      if (exit === 'Back') f.byType('Modal').props.onRequestClose();
      else f.press(exit);
      oldLayout();
      assert.deepEqual(f.cancellations, [old.id]);
      assert.equal(f.requests.length, 1);
      f.update();
      if (exit === 'QR Scan') assert.equal(f.element(editorLabel), undefined);
      else assert.equal(f.byType('Modal').props.visible, false);
      f.controller.hiddenPinInputRef.current = null;
      if (exit === 'QR Scan') {
        f.press('Direct IP');
        f.update();
        assert.equal(f.element(editorLabel), undefined);
        f.press('PIN Code');
      } else f.controller.showPairingModal = true;
      f.update();
      f.controller.hiddenPinInputRef.current = { ...f.editor, tag: 42 };
      f.element(editorLabel).props.onLayout();
      if (exit !== 'QR Scan') {
        assert.equal(f.requests.length, 1);
        f.byType('Modal').props.onShow();
      }
      assert.deepEqual(f.requests.map(request => request.tag), [f.editor.tag, 42]);
      old.resolve(false);
      await f.hook.settle();
      f.press('Enter code');
      assert.equal(f.requests.length, 2);
      f.hook.dispose();
      assert.deepEqual(f.cancellations, f.requests.map(request => request.id));
    });
  }

  test('Android keyboard bridge tracks window focus and detach on the Connect PIN view only', () => {
    const plugins = 'apps/mobile/plugins/';
    const source = read(plugins + 'orion-nsd-native/OrionConnectPinImeModule.kt');
    assert.match(source, /resolveView\(tag\) as\? ReactEditText/);
    assert.match(source, /getTag\(R\.id\.view_tag_native_id\) != "orion-connect-pairing-pin"/);
    assert.match(source, /addOnWindowFocusChangeListener\(this\)/);
    assert.match(source, /!editor\.isAttachedToWindow \|\| !editor\.hasWindowFocus\(\)/);
    assert.match(source, /editor\.windowInsetsController/);
    assert.match(source, /editor\.hasFocus\(\).*editor\.requestFocus\(\)/);
    assert.match(source, /removeOnWindowFocusChangeListener\(this\)/);
    assert.match(source, /onViewDetachedFromWindow\(view: View\) = finish\(false\)/);
    assert.match(source, /takeIf \{ it\.id == requestId \}/);
    assert.doesNotMatch(source, /postDelayed|currentActivity/);
    assert.match(read(plugins + 'orion-nsd-native/OrionNsdPackage.kt'), /OrionConnectPinImeModule\(context\)/);
    assert.match(read(plugins + 'withOrionNsd.js'), /'OrionConnectPinImeModule\.kt'/);
  });

  test('Android release preparation copies only the PIN IME bridge and its registration into an existing project', () => {
    const { syncOrionConnectPinImeSources } = require('../plugins/withOrionNsd.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-pin-ime-sources-'));
    try {
      const generated = path.join(root, 'app/src/main/java/com/okali/orion/smartconnect');
      fs.mkdirSync(generated, { recursive: true });
      fs.writeFileSync(path.join(generated, 'OrionSecureConnectModule.kt'), 'existing secure module');
      syncOrionConnectPinImeSources(root);
      assert.deepEqual(fs.readdirSync(generated).sort(), [
        'OrionConnectPinImeModule.kt', 'OrionNsdPackage.kt', 'OrionSecureConnectModule.kt',
      ]);
      for (const file of ['OrionConnectPinImeModule.kt', 'OrionNsdPackage.kt']) {
        assert.deepEqual(fs.readFileSync(path.join(generated, file)), fs.readFileSync(path.join(__dirname, '../plugins/orion-nsd-native', file)));
      }
      assert.equal(fs.readFileSync(path.join(generated, 'OrionSecureConnectModule.kt'), 'utf8'), 'existing secure module');
      const prepare = read('apps/mobile/scripts/build-android-standalone.cjs');
      assert.match(prepare, /ensureAndroidAppVersion\(\);\s*syncOrionConnectPinImeSources\(androidDirectory\);/);
    } finally {
      fs.rmSync(root, { recursive: true });
    }
  });
}

module.exports = { pairingFixture };

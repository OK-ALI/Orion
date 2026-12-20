import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, findNodeHandle, InteractionManager, Keyboard, KeyboardAvoidingView, Modal, NativeModules, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { CameraView } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { radii, spacing } from '@orion/shared/tokens';
import { useOrionTheme } from '../../context/ThemeContext';
import { useResponsiveLayout } from '../../services/responsive';
import { ArcticModalScrim, usesInheritedArcticModalStatusBar } from '../../components/ArcticModalStatusBar';
import { createConnectStyles } from './connectStyles';
import type { ConnectController } from './useConnectController';

interface SmartConnectPairingModalProps {
  controller: ConnectController;
}

interface PinFocusRequest {
  input: TextInput;
  pending: boolean;
  task?: ReturnType<typeof InteractionManager.runAfterInteractions>;
}

interface AndroidPinIme {
  showPinKeyboard(tag: number, requestId: number): Promise<boolean>;
  cancelPinKeyboard(requestId: number): void;
}

let nextPinImeRequestId = 0;

export function SmartConnectPairingModal({ controller }: SmartConnectPairingModalProps) {
  const { width, height, isLandscape, isTablet } = useResponsiveLayout();
  const phoneLandscape = isLandscape && !isTablet;
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const modalShown = useRef(false);
  const initialPinFocus = useRef<PinFocusRequest | null>(null);
  const awaitingPinBlur = useRef<TextInput | null>(null);
  const pinEligible = useRef(false);
  const nativeRequest = useRef<{ id: number; input: TextInput } | null>(null);
  const pinIme: AndroidPinIme | undefined = Platform.OS === 'android' ? NativeModules?.OrionConnectPinIme : undefined;
  const { theme } = useOrionTheme();
  const styles = useMemo(() => createConnectStyles(theme), [theme]);
  const inheritedStatusBar = usesInheritedArcticModalStatusBar(theme.id);
  const muted = theme.textMuted;
  const wide = width >= 600 || width > height;
  const {
    cameraPermission,
    chooseDiscoveredDesktop,
    connectionState,
    desktopIp,
    discoveredDesktops,
    discoverDesktop,
    handleBarCodeScanned,
    handleConnect,
    handlePinChange,
    hiddenPinInputRef,
    isConnecting,
    isDiscovering,
    lockoutSeconds,
    attemptsRemaining,
    pairError,
    pendingTranscript,
    pairingMethod,
    pinCode,
    prepareDirectIp,
    requestCameraPermission,
    runSubnetFallback,
    scanLineAnim,
    setDesktopIp,
    setPairingMethod,
    setShowPairingModal,
    showPairingModal,
    confirmVerificationPhrase,
    rejectVerificationPhrase,
  } = controller;

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const pinActive = showPairingModal && pairingMethod === 'pin' && !pendingTranscript;
  const cancelInitialFocus = useCallback(() => {
    if (!initialPinFocus.current) return;
    initialPinFocus.current.pending = false;
    initialPinFocus.current.task?.cancel();
  }, []);
  const clearPinRequests = useCallback(() => {
    cancelInitialFocus();
    initialPinFocus.current = null;
    awaitingPinBlur.current = null;
    const pending = nativeRequest.current;
    nativeRequest.current = null;
    if (pending) pinIme?.cancelPinKeyboard(pending.id);
  }, [cancelInitialFocus, pinIme]);

  const requestNativePinIme = useCallback((input: TextInput) => {
    if (!pinIme || nativeRequest.current?.input === input) return false;
    const tag = findNodeHandle(input);
    if (tag == null) return false;
    if (nativeRequest.current) pinIme.cancelPinKeyboard(nativeRequest.current.id);
    const request = { id: ++nextPinImeRequestId, input };
    nativeRequest.current = request;
    const onSettled = () => {
      if (nativeRequest.current === request) nativeRequest.current = null;
    };
    void pinIme.showPinKeyboard(tag, request.id).then(onSettled, onSettled);
    return true;
  }, [pinIme]);

  const focusShownPin = useCallback(() => {
    const input = hiddenPinInputRef.current;
    if (!pinEligible.current || !modalShown.current || !input || initialPinFocus.current?.input === input) return;
    if (pinIme) {
      if (requestNativePinIme(input)) initialPinFocus.current = { input, pending: false };
      return;
    }
    const request: PinFocusRequest = { input, pending: true };
    initialPinFocus.current = request;
    request.task = InteractionManager.runAfterInteractions(() => {
      if (!request.pending || !modalShown.current || initialPinFocus.current !== request || hiddenPinInputRef.current !== input) return;
      request.pending = false;
      input.focus();
    });
  }, [hiddenPinInputRef, pinIme, requestNativePinIme]);

  useEffect(() => {
    pinEligible.current = pinActive;
    if (!showPairingModal) {
      modalShown.current = false;
      setKeyboardVisible(false);
    }
    if (pinActive) focusShownPin();
    else clearPinRequests();
  }, [clearPinRequests, focusShownPin, pinActive, showPairingModal]);
  useEffect(() => () => {
    pinEligible.current = false;
    clearPinRequests();
  }, [clearPinRequests]);

  const focusPin = () => {
    const input = hiddenPinInputRef.current;
    if (!pinEligible.current || !modalShown.current || !input || awaitingPinBlur.current) return;
    cancelInitialFocus();
    if (pinIme) {
      if (!Keyboard.isVisible() || !input.isFocused()) requestNativePinIme(input);
      return;
    }
    if (Platform.OS === 'android' && input.isFocused() && !Keyboard.isVisible()) {
      // React Native drops focus() for an already-focused input, even after Android hides its IME.
      awaitingPinBlur.current = input;
      input.blur();
      return;
    }
    input.focus();
  };

  const completePinRecovery = () => {
    const input = awaitingPinBlur.current;
    awaitingPinBlur.current = null;
    if (pinEligible.current && modalShown.current && input && input === hiddenPinInputRef.current) input.focus();
  };

  const closePairing = () => {
    modalShown.current = false;
    pinEligible.current = false;
    clearPinRequests();
    setShowPairingModal(false);
  };

  const choosePairingMethod = (method: typeof pairingMethod) => {
    if (method === 'pin' && pairingMethod === 'pin') focusPin();
    else {
      pinEligible.current = false;
      clearPinRequests();
      setPairingMethod(method);
    }
  };

  const [cameraZoom, setCameraZoom] = useState(0.04);
  const [cameraTorch, setCameraTorch] = useState(false);

  return (
    <Modal
      visible={showPairingModal}
      transparent
      animationType={inheritedStatusBar ? 'none' : 'fade'}
      statusBarTranslucent={inheritedStatusBar || undefined}
      onRequestClose={closePairing}
      onShow={() => {
        if (!showPairingModal) return;
        modalShown.current = true;
        focusShownPin();
      }}
    >
      {inheritedStatusBar && <ArcticModalScrim />}
      <KeyboardAvoidingView
        style={phoneLandscape ? [styles.modalKeyboardAvoider, styles.landscapePairingOverlay, inheritedStatusBar && { backgroundColor: 'transparent' }] : styles.modalKeyboardAvoider}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={phoneLandscape ? [styles.glassModalCard, styles.landscapePairingCard] : undefined}
          contentContainerStyle={phoneLandscape ? undefined : [styles.modalOverlay, !wide && styles.modalOverlayPhone, inheritedStatusBar && { backgroundColor: 'transparent' }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          bounces={false}
        >
          <View style={phoneLandscape ? [styles.landscapePairingContent, keyboardVisible && styles.glassModalCardKeyboard] : [
            styles.glassModalCard,
            wide ? styles.glassModalCardWide : styles.glassModalCardPhone,
            keyboardVisible && styles.glassModalCardKeyboard,
          ]}>
            {pendingTranscript ? (
              <View style={styles.verificationSection}>
                <Text style={styles.verificationEyebrow}>VERIFY BOTH DEVICES</Text>
                <Text style={styles.modalTitle}>Do these words match?</Text>
                <Text style={styles.modalSub}>Confirm only when Orion Desktop shows this exact phrase. This protects your remote from another device on the network.</Text>
                <View style={styles.verificationPhrase} accessibilityLabel={`Verification phrase ${pendingTranscript.phrase.words.join(' ')}`}>
                  {pendingTranscript.phrase.words.map((word, index) => (
                    <View key={`${word}-${index}`} style={styles.verificationWord}>
                      <Text style={styles.verificationWordIndex}>{index + 1}</Text>
                      <Text style={styles.verificationWordText}>{word}</Text>
                    </View>
                  ))}
                </View>
                <Text style={styles.verificationExpiry}>This request expires automatically. Neither Orion app stores the phrase.</Text>
                <Pressable style={({ pressed }) => [styles.confirmBtn, pressed && { opacity: 0.85 }]} onPress={() => void confirmVerificationPhrase()} disabled={isConnecting}>
                  <Text style={styles.confirmBtnText}>{isConnecting ? 'Confirming secure trust…' : 'The phrase matches'}</Text>
                </Pressable>
                <Pressable style={styles.verificationReject} onPress={() => void rejectVerificationPhrase()} disabled={isConnecting}>
                  <Text style={styles.verificationRejectText}>The phrase does not match</Text>
                </Pressable>
                {pairError ? <Text style={styles.verificationStatus}>{pairError}</Text> : null}
              </View>
            ) : (
              <>
            <View style={styles.modalMethodTabs}>
              {([
                ['pin', 'keypad-outline', 'PIN Code'],
                ['qr', 'qr-code-outline', 'QR Scan'],
                ['ip', 'wifi-outline', 'Direct IP'],
              ] as const).map(([method, icon, label]) => (
                <Pressable
                  key={method}
                  style={[styles.modalMethodTab, pairingMethod === method && styles.modalMethodTabActive]}
                  onPress={() => choosePairingMethod(method)}
                >
                  <Ionicons name={icon} size={14} color={pairingMethod === method ? theme.onAccent : muted} />
                  <Text style={[styles.modalMethodTabText, pairingMethod === method && styles.modalMethodTabTextActive]}>{label}</Text>
                </Pressable>
              ))}
            </View>

            {pairingMethod === 'pin' && (
              <View style={styles.pinSection}>
                <Text style={styles.modalTitle}>Enter Pairing Code</Text>
                {!keyboardVisible && <Text style={styles.modalSub}>Enter the six-digit code from Orion Desktop. Mobile will find trusted desktops on the same Wi-Fi.</Text>}
                <Pressable style={styles.pinInputRow} onPress={focusPin}>
                  <TextInput
                    ref={hiddenPinInputRef}
                    nativeID="orion-connect-pairing-pin"
                    onLayout={focusShownPin}
                    onBlur={completePinRecovery}
                    disableFullscreenUI={Platform.OS === 'android' && phoneLandscape ? true : undefined}
                    style={styles.pinInputControl}
                    value={pinCode}
                    onChangeText={handlePinChange}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    accessibilityLabel="Six-digit Orion Desktop pairing code"
                  />
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <View key={index} style={[
                      styles.pinBox,
                      pinCode[index] && styles.pinBoxFilled,
                      pinCode.length === index && styles.pinBoxFocused,
                    ]}>
                      <Text style={styles.pinBoxText} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.35}>
                        {pinCode[index] || ''}
                      </Text>
                    </View>
                  ))}
                </Pressable>
                {Number.isFinite(attemptsRemaining) && attemptsRemaining !== null && connectionState !== 'locked-out' && (
                  <Text style={styles.attemptsRemainingText}>
                    {attemptsRemaining} pairing attempt{attemptsRemaining === 1 ? '' : 's'} remaining
                  </Text>
                )}
                {!keyboardVisible && (
                  <Pressable style={styles.keyboardRecoveryBtn} onPress={focusPin}>
                    <Ionicons name="keypad-outline" size={16} color={theme.accent} />
                    <Text style={styles.keyboardRecoveryText}>Enter code</Text>
                  </Pressable>
                )}
                {discoveredDesktops.length > 1 && (
                  <View style={styles.desktopChooser}>
                    <Text style={styles.desktopChooserTitle}>Choose a Desktop</Text>
                    {discoveredDesktops.map((desktop) => (
                      <Pressable key={desktop.instanceId} style={styles.desktopChoice} onPress={() => chooseDiscoveredDesktop(desktop)}>
                        <Ionicons name="desktop-outline" size={18} color={theme.accent} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.desktopChoiceName}>{desktop.displayName}</Text>
                          <Text style={styles.desktopChoiceMeta}>{desktop.discoveryMethod} · protocol {desktop.protocolVersion}</Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                )}
                <Pressable style={({ pressed }) => [styles.confirmBtn, pressed && { opacity: 0.85 }]} onPress={() => handleConnect()} disabled={isConnecting || connectionState === 'locked-out'}>
                  <Text style={styles.confirmBtnText}>{isDiscovering ? 'Finding Orion Desktop…' : isConnecting ? 'Verifying & Pairing…' : 'Verify & Connect'}</Text>
                </Pressable>
                <Pressable onPress={() => choosePairingMethod('ip')} style={styles.modalTextAction}>
                  <Text style={styles.modalTextActionLabel}>Desktop not found? Use Direct IP</Text>
                </Pressable>
                <Pressable onPress={() => void discoverDesktop()} style={styles.modalTextAction} disabled={isDiscovering}>
                  <Text style={styles.modalTextActionSmall}>{isDiscovering ? 'Finding Desktop…' : 'Find Desktop again'}</Text>
                </Pressable>
                <Pressable onPress={runSubnetFallback} style={styles.modalTextAction}>
                  <Text style={styles.modalTextActionSmall}>Advanced: scan this local subnet</Text>
                </Pressable>
              </View>
            )}

            {pairingMethod === 'qr' && (
              <View style={styles.qrSection}>
                <Text style={styles.modalTitle}>Scan Desktop QR Code</Text>
                <Text style={styles.modalSub}>Point the camera at the QR code on Orion Desktop.</Text>
                {cameraPermission?.granted ? (
                  <View style={styles.cameraContainer}>
                    <View style={styles.cameraViewfinder}>
                      <CameraView
                        style={StyleSheet.absoluteFill}
                        facing="back"
                        autofocus="on"
                        zoom={cameraZoom}
                        enableTorch={cameraTorch}
                        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                        onBarcodeScanned={handleBarCodeScanned}
                      />
                      <Animated.View style={[styles.laserScanLine, { transform: [{ translateY: scanLineAnim }] }]} />
                    </View>
                    <View style={styles.cameraControlsRow}>
                      <Pressable
                        style={[styles.cameraControlPill, cameraZoom === 0 && styles.cameraControlPillActive]}
                        onPress={() => setCameraZoom(0)}
                      >
                        <Text style={[styles.cameraControlText, cameraZoom === 0 && styles.cameraControlTextActive]}>1x</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.cameraControlPill, cameraZoom === 0.06 && styles.cameraControlPillActive]}
                        onPress={() => setCameraZoom(0.06)}
                      >
                        <Text style={[styles.cameraControlText, cameraZoom === 0.06 && styles.cameraControlTextActive]}>1.5x</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.cameraControlPill, cameraZoom === 0.12 && styles.cameraControlPillActive]}
                        onPress={() => setCameraZoom(0.12)}
                      >
                        <Text style={[styles.cameraControlText, cameraZoom === 0.12 && styles.cameraControlTextActive]}>2x</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.cameraControlPill, cameraTorch && styles.cameraControlPillActive]}
                        onPress={() => setCameraTorch((prev) => !prev)}
                      >
                        <Ionicons name={cameraTorch ? "flash" : "flash-outline"} size={14} color={cameraTorch ? theme.onAccent : theme.textMuted} />
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View style={[styles.cameraViewfinder, styles.cameraPermissionState]}>
                    <Ionicons name="camera-outline" size={42} color={theme.accent} />
                    <Text style={styles.cameraPermissionText}>Camera access is required to scan the desktop QR code.</Text>
                    <Pressable style={styles.confirmBtn} onPress={requestCameraPermission}><Text style={styles.confirmBtnText}>Grant Camera Permission</Text></Pressable>
                  </View>
                )}
                <Text style={styles.qrGuidance}>Pairing begins automatically after Orion reads the QR code.</Text>
              </View>
            )}

            {pairingMethod === 'ip' && (
              <View style={styles.ipSection}>
                <Text style={styles.modalTitle}>Find Desktop by Address</Text>
                {!keyboardVisible && <Text style={styles.modalSub}>Orion keeps the last discovered address filled in. This step finds Desktop; the dedicated PIN screen securely pairs a new device.</Text>}
                <View style={styles.ipInputRow}>
                  <Ionicons name="desktop-outline" size={20} color={theme.accent} />
                  <TextInput
                    style={styles.ipInput}
                    value={desktopIp}
                    onChangeText={setDesktopIp}
                    placeholder="Desktop IP (192.168…)"
                    placeholderTextColor={muted}
                    keyboardType="numbers-and-punctuation"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={() => void prepareDirectIp()}
                  />
                </View>
                <Pressable style={styles.confirmBtn} onPress={() => void prepareDirectIp()} disabled={isConnecting}>
                  <Text style={styles.confirmBtnText}>{isConnecting ? 'Checking Desktop…' : 'Find Desktop'}</Text>
                </Pressable>
              </View>
            )}

            {pairError ? (
              <View style={styles.pairErrorCard}>
                <Text style={styles.pairErrorText}>{pairError}</Text>
                {connectionState === 'locked-out' && lockoutSeconds > 0 && <Text style={styles.pairErrorHelp}>Pairing unlocks automatically in {lockoutSeconds} seconds.</Text>}
                {/expired/i.test(pairError) && <Text style={styles.pairErrorHelp}>Select New code in Orion Desktop, then enter the refreshed code here.</Text>}
              </View>
            ) : null}
            <Pressable style={styles.cancelBtnFull} onPress={closePairing}><Text style={styles.cancelBtnText}>Cancel</Text></Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

import { createContext, forwardRef, useContext, useLayoutEffect, useRef, type ElementRef, type ReactNode } from 'react';
import {
  Pressable as NativePressable,
  Switch as NativeSwitch,
  Text as NativeText,
  findNodeHandle,
  type GestureResponderEvent,
  type PressableProps,
  type SwitchProps,
  type TextProps,
} from 'react-native';
import { playTouchFeedback } from '../services/touchFeedback';

const FeedbackEnabled = createContext(true);
const handled = new WeakSet<object>();
let lastGesture: { target: string; timestamp: number } | undefined;

export function WithoutTouchFeedback({ children }: { children: ReactNode }) {
  return <FeedbackEnabled.Provider value={false}>{children}</FeedbackEnabled.Provider>;
}

function tapOnce(event?: GestureResponderEvent) {
  const native = event?.nativeEvent;
  if (!native || handled.has(native)) return;
  // Nested controls can receive separate event wrappers for the same native press.
  const { target, timestamp } = native;
  if (target != null && typeof timestamp === 'number' && timestamp > 0) {
    const id = String(target);
    if (lastGesture?.target === id && lastGesture.timestamp === timestamp) return;
    lastGesture = { target: id, timestamp };
  }
  handled.add(native);
  playTouchFeedback('tap', target);
}

type FeedbackMode = { feedback?: 'default' | 'none' };

export const Pressable = forwardRef<ElementRef<typeof NativePressable>, PressableProps & FeedbackMode>(
  function TouchFeedbackPressable({
    feedback, onPress, onLongPress, onAccessibilityAction, accessibilityRole, accessibilityState, disabled, ...props
  }, ref) {
    const enabled = useContext(FeedbackEnabled) && feedback !== 'none' && !disabled && !accessibilityState?.disabled;
    const reselect = (accessibilityRole === 'radio' && accessibilityState?.checked === true)
      || (accessibilityRole === 'tab' && accessibilityState?.selected === true);
    return (
      <NativePressable {...props} ref={ref} disabled={disabled}
        accessibilityRole={accessibilityRole} accessibilityState={accessibilityState}
        onPress={onPress && (event => {
          if (enabled && !reselect) tapOnce(event);
          onPress(event);
        })}
        onLongPress={onLongPress && (event => {
          if (enabled) tapOnce(event);
          onLongPress(event);
        })}
        onAccessibilityAction={onAccessibilityAction && (event => {
          if (enabled && onLongPress && event.nativeEvent.actionName === 'longpress') {
            const view = event.currentTarget as unknown as ElementRef<typeof NativePressable>;
            playTouchFeedback('tap', findNodeHandle(view) ?? undefined);
          }
          onAccessibilityAction(event);
        })}
      />
    );
  },
);

export const Switch = forwardRef<ElementRef<typeof NativeSwitch>, SwitchProps & FeedbackMode>(
  function TouchFeedbackSwitch({ feedback, disabled, value, onChange, onValueChange, ...props }, ref) {
    const enabled = useContext(FeedbackEnabled) && feedback !== 'none' && !disabled && !props.accessibilityState?.disabled;
    const pressedTarget = useRef<number | undefined>(undefined);
    const lastValue = useRef(value);
    useLayoutEffect(() => { lastValue.current = value; }, [value]);
    return (
      <NativeSwitch {...props} ref={ref} disabled={disabled} value={value}
        onChange={onChange || onValueChange ? event => {
          pressedTarget.current = event.nativeEvent.target;
          onChange?.(event);
        } : undefined}
        onValueChange={onValueChange && (next => {
          if (enabled && value !== next && lastValue.current !== next) {
            playTouchFeedback(next ? 'toggleOn' : 'toggleOff', pressedTarget.current);
          }
          lastValue.current = next;
          pressedTarget.current = undefined;
          onValueChange(next);
        })}
      />
    );
  },
);

export const Text = forwardRef<ElementRef<typeof NativeText>, TextProps>(
  function TouchFeedbackText({ onPress, ...props }, ref) {
    const enabled = useContext(FeedbackEnabled) && !props.disabled && !props.accessibilityState?.disabled;
    return <NativeText {...props} ref={ref} onPress={onPress && (event => {
      if (enabled) tapOnce(event);
      onPress(event);
    })} />;
  },
);

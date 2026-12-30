import React, { type ReactNode } from 'react';
import { vi } from 'vitest';

interface PressState {
  pressed: boolean;
}

type PrimitiveProps = {
  children?: ReactNode;
} & Record<string, unknown>;

function renderPrimitive(
  tagName: string,
  { children, style: _style, ...props }: PrimitiveProps,
) {
  return React.createElement(tagName, props, children);
}

function MockDiv(props: PrimitiveProps) {
  return renderPrimitive('div', props);
}

function MockSpan(props: PrimitiveProps) {
  return renderPrimitive('span', props);
}

function MockImg({ accessibilityLabel, ...props }: PrimitiveProps) {
  return renderPrimitive('img', { ...props, 'aria-label': accessibilityLabel });
}

function MockAnchor(props: PrimitiveProps) {
  return renderPrimitive('a', props);
}

function MockButton({
  onPress,
  style: _style,
  title,
  ...props
}: PrimitiveProps & {
  onPress?: () => void;
  title?: string;
}) {
  return React.createElement(
    'button',
    {
      ...props,
      onClick: onPress,
      type: 'button',
    },
    title,
  );
}

function MockPressable({
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
  children,
  onPress,
  style: _style,
  ...props
}: PrimitiveProps & {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: {
    checked?: boolean;
    disabled?: boolean;
  };
  children?: ReactNode | ((state: PressState) => ReactNode);
  onPress?: () => void;
}) {
  const content =
    typeof children === 'function' ? children({ pressed: false }) : children;

  return React.createElement(
    'button',
    {
      ...props,
      'aria-checked': accessibilityState?.checked,
      'aria-disabled': accessibilityState?.disabled,
      'aria-label': accessibilityLabel,
      onClick: onPress,
      role: accessibilityRole,
      type: 'button',
    },
    content,
  );
}

function MockSwitch({
  accessibilityLabel,
  onValueChange,
  value,
}: {
  accessibilityLabel?: string;
  onValueChange?: (value: boolean) => void;
  value?: boolean;
}) {
  return React.createElement('button', {
    'aria-checked': value,
    'aria-label': accessibilityLabel,
    onClick: () => onValueChange?.(!value),
    role: 'switch',
    type: 'button',
  });
}

function MockTextInput({
  accessibilityLabel,
  onChangeText,
  onSubmitEditing,
  returnKeyType,
  secureTextEntry,
  style: _style,
  value,
  ...props
}: PrimitiveProps & {
  onChangeText?: (value: string) => void;
  onSubmitEditing?: () => void;
  returnKeyType?: string;
  secureTextEntry?: boolean;
  value?: string;
}) {
  return React.createElement('input', {
    ...props,
    'aria-label': accessibilityLabel,
    onChange: (event: Event) => {
      const target = event.target as HTMLInputElement;
      onChangeText?.(target.value);
    },
    enterKeyHint: returnKeyType,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter') onSubmitEditing?.();
    },
    type: secureTextEntry ? 'password' : 'text',
    value,
  });
}

class MockAnimatedValue {
  value: number;

  constructor(value: number) {
    this.value = value;
  }
}

/** Keeps the style, so a test can check a layout. */
function MockView({ children, style, ...props }: PrimitiveProps) {
  const styles = [style].flat(Number.POSITIVE_INFINITY).filter(Boolean);
  return React.createElement(
    'div',
    { ...props, style: Object.assign({}, ...styles) },
    children,
  );
}
const MockText = MockSpan;
function MockScrollView({
  automaticallyAdjustKeyboardInsets,
  children,
}: PrimitiveProps & { automaticallyAdjustKeyboardInsets?: boolean }) {
  return React.createElement(
    'div',
    { 'data-scrolls-for-keyboard': automaticallyAdjustKeyboardInsets },
    children,
  );
}
const MockSafeAreaView = MockDiv;
const MockImage = MockImg;
const MockActivityIndicator = MockDiv;

function TabsContainer({
  children,
  screenOptions,
}: {
  children?: ReactNode;
  screenOptions?: {
    headerRight?: () => ReactNode;
  };
}) {
  return React.createElement(
    'div',
    { 'data-testid': 'tabs' },
    screenOptions?.headerRight?.(),
    children,
  );
}

const MockTabs = Object.assign(TabsContainer, {
  Screen({
    name,
    options,
  }: {
    name: string;
    options?: {
      tabBarIcon?: (props: { color: string; size: number }) => ReactNode;
      title?: string;
    };
  }) {
    return React.createElement(
      'div',
      { 'data-testid': `tab-screen-${name}` },
      options?.tabBarIcon?.({ color: 'black', size: 24 }),
      options?.title ?? name,
    );
  },
});

const MockStack = Object.assign(
  (props: PrimitiveProps) => renderPrimitive('div', props),
  {
    Screen({ name }: { name?: string }) {
      return React.createElement(
        'div',
        { 'data-testid': name ? `stack-screen-${name}` : 'stack-screen' },
        name ?? null,
      );
    },
  },
);

// Mock Expo modules
vi.mock('expo-router', () => ({
  DarkTheme: {
    colors: {},
    dark: true,
  },
  DefaultTheme: {
    colors: {},
    dark: false,
  },
  Link: MockAnchor,
  Redirect: ({ href }: { href: string }) =>
    React.createElement('div', {
      'data-href': href,
      'data-testid': 'redirect',
    }),
  Slot: MockDiv,
  Stack: MockStack,
  Tabs: MockTabs,
  ThemeProvider: ({
    children,
    value,
  }: {
    children?: ReactNode;
    value?: { dark?: boolean };
  }) =>
    React.createElement(
      'div',
      {
        'data-dark': String(value?.dark),
        'data-testid': 'navigation-theme',
      },
      children,
    ),
  router: { push: vi.fn() },
  useFocusEffect: vi.fn(),
  useLocalSearchParams: vi.fn(() => ({})),
  useSegments: vi.fn(() => []),
  useRouter: vi.fn(() => ({
    back: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  })),
}));

vi.mock('expo-image', () => ({
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel?: string;
    source?: string | { uri?: string };
  }) =>
    React.createElement('img', {
      alt: '',
      'aria-label': accessibilityLabel,
      src: typeof source === 'object' ? source.uri : source,
    }),
}));

vi.mock('expo-symbols', () => ({
  SymbolView: ({ name }: { name: string }) =>
    React.createElement('i', { 'data-symbol': name }),
}));

vi.mock('expo-device', () => ({ isDevice: true, modelName: 'iPhone 17' }));

vi.mock('expo-crypto', () => ({
  randomUUID: vi.fn(() => globalThis.crypto.randomUUID()),
}));

vi.mock('expo-status-bar', () => ({
  StatusBar: ({ style }: { style?: string }) =>
    React.createElement('div', {
      'data-style': style,
      'data-testid': 'status-bar',
    }),
}));

vi.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
  },
}));

vi.mock('expo-splash-screen', () => ({
  hideAsync: vi.fn().mockResolvedValue(undefined),
  preventAutoHideAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('expo-font', () => ({
  useFonts: vi.fn(() => [true, null]),
}));

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: {
        apiUrl: 'https://api.test.com',
      },
    },
  },
}));

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: vi.fn(),
  MediaTypeOptions: {
    All: 'All',
    Images: 'Images',
    Videos: 'Videos',
  },
}));

vi.mock('expo-image-manipulator', () => ({
  FlipType: {},
  manipulateAsync: vi.fn(),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

vi.mock('react-native-reanimated', () => ({
  default: {
    View: MockView,
  },
  useAnimatedStyle: (callback: () => object) => callback(),
  useSharedValue: (value: unknown) => ({ value }),
  withTiming: (value: unknown) => value,
}));

vi.mock('@/contexts/auth-context', () => ({
  MobileAuthProvider: vi.fn(({ children }) => children),
  useMobileAuth: vi.fn(() => ({
    getToken: vi.fn().mockResolvedValue(null),
    isLoaded: true,
    isSignedIn: false,
    refreshSession: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    user: null,
  })),
}));

// Mock React Native with simpler implementations
vi.mock('react-native', () => {
  return {
    ActivityIndicator: MockActivityIndicator,
    Alert: {
      alert: vi.fn(),
    },
    Appearance: {
      setColorScheme: vi.fn(),
    },
    Animated: {
      timing: vi.fn(() => ({
        start: (callback?: () => void) => callback?.(),
      })),
      Value: MockAnimatedValue,
      View: MockView,
    },
    Button: MockButton,
    Image: MockImage,
    KeyboardAvoidingView: MockView,
    AppState: {
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Linking: {
      openSettings: vi.fn().mockResolvedValue(undefined),
      openURL: vi.fn().mockResolvedValue(true),
    },
    Platform: {
      OS: 'ios',
      select: vi.fn(
        (options: Record<string, unknown>) => options.ios || options.default,
      ),
    },
    Pressable: MockPressable,
    RefreshControl: MockDiv,
    SafeAreaView: MockSafeAreaView,
    ScrollView: MockScrollView,
    StyleSheet: {
      create: <T extends Record<string, object>>(styles: T) => styles,
    },
    Switch: MockSwitch,
    Text: MockText,
    TextInput: MockTextInput,
    TouchableOpacity: MockPressable,
    View: MockView,
    useColorScheme: vi.fn(() => 'dark'),
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div' }));

vi.mock('expo-video', () => ({
  VideoView: MockDiv,
  useVideoPlayer: () => ({ pause: vi.fn() }),
}));

vi.mock('expo-apple-authentication', () => ({
  AppleAuthenticationButton: ({ onPress }: { onPress: () => void }) =>
    React.createElement(
      'button',
      { onClick: onPress, type: 'button' },
      'Continue with Apple',
    ),
  AppleAuthenticationButtonStyle: { WHITE: 0, BLACK: 2 },
  AppleAuthenticationButtonType: { CONTINUE: 1 },
  signInAsync: vi.fn(),
  AppleAuthenticationScope: { EMAIL: 0, FULL_NAME: 1 },
}));

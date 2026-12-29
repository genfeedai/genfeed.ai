import { SymbolView } from 'expo-symbols';
import type { ComponentRef, Ref } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

interface PromptComposerProps {
  inputLabel: string;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  isBusy?: boolean;
  isSendDisabled?: boolean;
  maxLength: number;
  onChangeText: (value: string) => void;
  onSend: () => void;
  placeholder: string;
  sendLabel: string;
  value: string;
}

/** The prompt bar of the guest screen and of the Agent. */
export function PromptComposer({
  inputLabel,
  inputRef,
  isBusy = false,
  isSendDisabled = false,
  maxLength,
  onChangeText,
  onSend,
  placeholder,
  sendLabel,
  value,
}: PromptComposerProps) {
  const { colors } = useMobileTheme();
  const isInactive = isBusy || isSendDisabled || !value.trim();

  return (
    <View
      style={{
        alignItems: 'center',
        backgroundColor: colors.bgSecondary,
        borderColor: colors.bgBorder,
        borderRadius: 26,
        borderWidth: 1,
        flexDirection: 'row',
        marginBottom: 10,
        padding: 7,
      }}
    >
      <TextInput
        accessibilityLabel={inputLabel}
        editable={!isBusy}
        maxLength={maxLength}
        multiline
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        ref={inputRef}
        style={{
          color: colors.textPrimary,
          flex: 1,
          fontSize: 17,
          maxHeight: 130,
          minHeight: value ? 72 : 40,
          paddingHorizontal: 12,
          paddingTop: 9,
        }}
        value={value}
      />
      <Pressable
        accessibilityLabel={sendLabel}
        accessibilityRole="button"
        accessibilityState={{ busy: isBusy, disabled: isInactive }}
        disabled={isInactive}
        onPress={onSend}
        style={{
          alignItems: 'center',
          backgroundColor: colors.primary,
          borderRadius: 22,
          height: 44,
          justifyContent: 'center',
          opacity: isInactive ? 0.45 : 1,
          width: 44,
        }}
      >
        {isBusy ? (
          <ActivityIndicator color={colors.primaryForeground} />
        ) : (
          <SymbolView
            name="arrow.up"
            size={22}
            tintColor={colors.primaryForeground}
          />
        )}
      </Pressable>
    </View>
  );
}

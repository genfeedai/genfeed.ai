import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { borderRadius } from '@/constants';
import { useThemedStyles } from '@/hooks/use-themed-styles';

interface ChoiceChipsProps<TValue extends string> {
  isDisabled?: boolean;
  label: string;
  onChange: (value: TValue) => void;
  options: readonly { label: string; value: TValue }[];
  value: TValue;
}

export function ChoiceChips<TValue extends string>({
  isDisabled = false,
  label,
  onChange,
  options,
  value,
}: ChoiceChipsProps<TValue>) {
  const styles = useThemedStyles(createStyles);

  return (
    <View
      accessibilityLabel={label}
      accessibilityRole="radiogroup"
      style={styles.options}
    >
      {options.map((option) => {
        const isSelected = option.value === value;

        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="radio"
            accessibilityState={{ checked: isSelected, disabled: isDisabled }}
            disabled={isDisabled}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.option,
              isSelected && styles.optionSelected,
              (pressed || isDisabled) && styles.optionDimmed,
            ]}
          >
            <Text
              style={[
                styles.optionLabel,
                isSelected && styles.optionLabelSelected,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    option: {
      alignItems: 'center',
      backgroundColor: colors.bgTertiary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xl,
      borderWidth: 1,
      flexGrow: 1,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 14,
    },
    optionDimmed: {
      opacity: 0.6,
    },
    optionLabel: {
      color: colors.textPrimary,
      fontSize: 14,
      fontWeight: '600',
    },
    optionLabelSelected: {
      color: colors.primaryForeground,
    },
    optionSelected: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    options: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
  });

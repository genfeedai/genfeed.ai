import type { IFieldOption } from '@genfeedai/contracts/interfaces';
import type { TextDefaultField } from '@/features/settings/props/organization-generation-defaults-card.props';

export type TextSectionProps = {
  textModelOptions: readonly IFieldOption[];
  values: Readonly<Record<TextDefaultField, string>>;
  isReadOnly: boolean;
  mixedFields?: ReadonlySet<TextDefaultField>;
  onChange: (field: TextDefaultField, value: string) => void;
};

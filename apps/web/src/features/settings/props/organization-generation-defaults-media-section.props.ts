import type { IModel } from '@genfeedai/contracts/interfaces';
import type { MediaDefaultField } from '@/features/settings/props/organization-generation-defaults-card.props';

export type MediaSectionProps = {
  models: Readonly<Record<MediaDefaultField, readonly IModel[]>>;
  values: Readonly<Record<MediaDefaultField, string>>;
  isReadOnly: boolean;
  mixedFields?: ReadonlySet<MediaDefaultField>;
  onChange: (field: MediaDefaultField, value: string) => void;
};

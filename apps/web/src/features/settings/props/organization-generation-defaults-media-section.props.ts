import type { IModel } from '@genfeedai/contracts/interfaces';
import type { MediaDefaultField } from '@/features/settings/props/organization-generation-defaults-card.props';

export type MediaSectionProps = {
  models: Readonly<
    Record<
      MediaDefaultField,
      ReadonlyArray<Pick<IModel, 'id' | 'key' | 'label'>>
    >
  >;
  values: Readonly<Record<MediaDefaultField, string>>;
  mixedFields?: ReadonlySet<MediaDefaultField>;
  onChange: (field: MediaDefaultField, value: string) => void;
};

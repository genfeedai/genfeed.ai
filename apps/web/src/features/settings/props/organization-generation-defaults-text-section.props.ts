import type { IFieldOption } from '@genfeedai/contracts/interfaces';

export type TextSectionProps = {
  textModelOptions: readonly IFieldOption[];
  defaultModel: string;
  defaultModelReview: string;
  defaultModelUpdate: string;
  mixedFields?: ReadonlySet<
    'defaultModel' | 'defaultModelReview' | 'defaultModelUpdate'
  >;
  onDefaultModelChange: (value: string) => void;
  onDefaultModelReviewChange: (value: string) => void;
  onDefaultModelUpdateChange: (value: string) => void;
};

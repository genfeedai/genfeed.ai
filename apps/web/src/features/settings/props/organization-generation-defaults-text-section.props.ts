export type TextSectionProps = {
  enabledModelIds: string[];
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

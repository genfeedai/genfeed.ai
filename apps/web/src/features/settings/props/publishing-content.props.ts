export type PublishingConfig = {
  autoPublish?: {
    confidenceThreshold?: number;
    enabled?: boolean;
    /** Expert Path publish approval gate. Read-only display state here. */
    isApprovalRequired?: boolean;
  };
  schedule?: {
    cronExpression?: string;
    enabled?: boolean;
    timezone?: string;
  };
};

/** The publishing defaults as the rows show them. */
export type PublishingFormValues = {
  confidenceThreshold: string;
  cronExpression: string;
  isAutoPublishEnabled: boolean;
  isScheduleEnabled: boolean;
  timezone: string;
};

export interface PublishingFormProps {
  brandId: string;
  config: PublishingConfig | undefined;
  onSaved: () => Promise<unknown>;
}

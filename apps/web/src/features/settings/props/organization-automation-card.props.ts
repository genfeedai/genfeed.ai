import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';

export type AutomationSettingKey = keyof Pick<
  IOrganizationSetting,
  | 'isBreakoutResponsesEnabled'
  | 'isBreakoutAutoPublishEnabled'
  | 'isBreakoutRepurposeDraftsEnabled'
  | 'isBrandVisionChecksEnabled'
>;

export type AutomationSettingField = {
  key: AutomationSettingKey;
  messageKey:
    | 'breakoutResponses'
    | 'breakoutAutoPublish'
    | 'breakoutDrafts'
    | 'brandVision';
};

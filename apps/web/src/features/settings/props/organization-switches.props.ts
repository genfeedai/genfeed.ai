import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';

/** The organization settings that are a plain on/off choice. */
export type OrganizationSwitchKey = {
  [Key in keyof IOrganizationSetting]-?: NonNullable<
    IOrganizationSetting[Key]
  > extends boolean
    ? Key
    : never;
}[keyof IOrganizationSetting];

export type OrganizationSwitchStatus = {
  text: string;
  tone: 'error' | 'muted';
};

/** Also the message namespace under `pages.settings`. */
export type OrganizationSwitchGroup =
  | 'organizationGeneration'
  | 'organizationNotifications';

export type OrganizationSwitch = {
  key: OrganizationSwitchKey;
  messageKey: string;
};

export interface OrganizationSwitchesCardProps {
  group: OrganizationSwitchGroup;
}

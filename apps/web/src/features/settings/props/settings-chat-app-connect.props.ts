import type { CredentialPlatform } from '@genfeedai/contracts';

export interface SettingsChatAppConnectProps {
  onConnected: () => Promise<unknown>;
  platform: CredentialPlatform;
}

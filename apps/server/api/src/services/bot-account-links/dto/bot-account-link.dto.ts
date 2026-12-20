import { CredentialPlatform } from '@genfeedai/contracts';
import { IsIn, Matches } from 'class-validator';

const LINK_CODE_PATTERN = /^[a-f0-9]{48}$/;

export class StartBotAccountLinkDto {
  @IsIn([CredentialPlatform.TELEGRAM])
  platform!: CredentialPlatform;
}

export class BotAccountLinkCodeDto {
  @Matches(LINK_CODE_PATTERN)
  code!: string;
}

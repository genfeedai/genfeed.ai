import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { CredentialPlatform } from '@genfeedai/contracts';
import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const LINK_CODE_PATTERN = /^[a-f0-9]{48}$/;

export class StartBotAccountLinkDto {
  @IsIn([
    CredentialPlatform.DISCORD,
    CredentialPlatform.FACEBOOK,
    CredentialPlatform.SLACK,
    CredentialPlatform.TELEGRAM,
    CredentialPlatform.WHATSAPP,
  ])
  platform!: CredentialPlatform;
}

/** Names a connection, never an X account: the server reads which one it is. */
export class ConnectXAccountDto {
  @IsEntityId()
  credentialId!: string;
}

export class BotAccountLinkCodeDto {
  @Matches(LINK_CODE_PATTERN)
  code!: string;
}

/** The code Discord or Slack sent back after the person approved the app. */
export class ClaimApprovedAccountDto extends BotAccountLinkCodeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  authorizationCode!: string;
}

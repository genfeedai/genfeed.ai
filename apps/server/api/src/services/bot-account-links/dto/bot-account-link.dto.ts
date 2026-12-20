import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { CredentialPlatform } from '@genfeedai/contracts';
import { IsIn, Matches } from 'class-validator';

const LINK_CODE_PATTERN = /^[a-f0-9]{48}$/;

export class StartBotAccountLinkDto {
  @IsIn([
    CredentialPlatform.FACEBOOK,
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

import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import type { IXMentionAccountOptions } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const LEADING_AT_PATTERN = /^@/;

/** Far above the X accounts one organization connects; bounds the read. */
const MAX_LISTED_ACCOUNTS = 200;

const CONNECTED_X_ACCOUNT = {
  externalId: { not: null },
  isConnected: true,
  isDeleted: false,
  platform: toPrismaCredentialPlatform('twitter'),
};

/**
 * The X accounts an operator can make the one that receives mentions: the
 * connected ones of the organization they are signed in to, never another's.
 */
@Traced()
@Injectable()
export class XMentionAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string): Promise<IXMentionAccountOptions> {
    const credentials = await this.prisma.credential.findMany({
      orderBy: { externalHandle: 'asc' },
      select: { externalHandle: true, externalName: true, id: true },
      take: MAX_LISTED_ACCOUNTS,
      where: scopedWhere(organizationId, CONNECTED_X_ACCOUNT),
    });
    return {
      accounts: credentials.map(({ externalHandle, externalName, id }) => ({
        credentialId: id,
        label: externalHandle
          ? `@${externalHandle.replace(LEADING_AT_PATTERN, '')}`
          : (externalName ?? id),
      })),
      id: 'x-mention-accounts',
    };
  }

  async isSelectable(
    organizationId: string,
    credentialId: string,
  ): Promise<boolean> {
    const credential = await this.prisma.credential.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        ...CONNECTED_X_ACCOUNT,
        id: credentialId,
      }),
    });
    return credential !== null;
  }
}

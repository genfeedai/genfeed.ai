import type {
  McpMediaToolResult,
  OrganizationOption,
  OrganizationOptionBrand,
} from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { toNativeMcpMediaResult } from '@mcp/services/mcp-media-result.util';
import { describeOrganizationChoices } from '@mcp/services/mcp-organization-required-result.util';
import { toolDataText } from '@mcp/ui/card-text';

type AccountManagementToolResult = {
  content: McpMediaToolResult['content'];
  structuredContent?: McpMediaToolResult['structuredContent'];
};

/** Reads that must not fail the whole listing: a hiccup shows fewer details. */
async function bestEffort<T>(read: Promise<T>, fallback: T): Promise<T> {
  try {
    return await read;
  } catch {
    return fallback;
  }
}

export function matchOrganization(
  organizations: OrganizationOption[],
  requested: string,
): OrganizationOption {
  const byId = organizations.find((org) => org.id === requested);
  if (byId) return byId;
  const wanted = requested.toLowerCase();
  const byName = organizations.filter(
    (org) =>
      org.label.toLowerCase() === wanted || org.slug.toLowerCase() === wanted,
  );
  if (byName.length === 1) return byName[0];
  throw new Error(
    byName.length > 1
      ? `More than one organization matches "${requested}". Use its id from get_context(action=organizations).`
      : `No organization matches "${requested}". Run get_context(action=organizations) to see yours.`,
  );
}

/**
 * The caller's organizations, each with its brands when the connection may act
 * in all of them. A connection limited to one organization lists them without
 * brands and is not switchable.
 */
export async function loadOrganizationChoices(
  client: ClientService,
  knownCanSwitch?: boolean,
): Promise<{
  brandsByOrganization: Map<string, OrganizationOptionBrand[]>;
  isSwitchable: boolean;
  organizations: OrganizationOption[];
}> {
  const [organizations, canSwitch] = await Promise.all([
    client.listOrganizations(),
    knownCanSwitch ?? bestEffort(client.canSwitchOrganizations(), false),
  ]);
  const isSwitchable = canSwitch && organizations.length > 1;
  // An all-organizations connection chooses the organization and brand per
  // call, so it needs every organization's brands up front.
  const brandsByOrganization = new Map<string, OrganizationOptionBrand[]>(
    isSwitchable
      ? await Promise.all(
          organizations.map(
            async (org) =>
              [
                org.id,
                await bestEffort(
                  client.runInOrganization(org.id, () => client.listBrands()),
                  [],
                ),
              ] as const,
          ),
        )
      : [],
  );
  return { brandsByOrganization, isSwitchable, organizations };
}

async function describeOrganizations(
  client: ClientService,
): Promise<AccountManagementToolResult> {
  const { brandsByOrganization, isSwitchable, organizations } =
    await loadOrganizationChoices(client);
  const active = organizations.find((org) => org.isActive);
  // The organization list already carries every brand's logo, read in one query.
  // Only brands this connection can list get one; the card draws it and
  // `withoutBrandLogos` takes it out of what the model reads.
  const logoUrls = new Map(
    organizations.flatMap((org) =>
      (org.brands ?? []).map((brand) => [brand.id, brand.logoUrl] as const),
    ),
  );
  const brands = (await bestEffort(client.listBrands(), [])).map((brand) => {
    const logoUrl = logoUrls.get(brand.id);
    return logoUrl ? { ...brand, logo: { cdnUrl: logoUrl } } : brand;
  });
  // People read names; ids and slugs for routing stay in structuredContent.
  const readable = organizations.map(({ isActive, isOwner, label }) => ({
    isActive,
    isOwner,
    label,
  }));
  const workingIn = active ? `"${active.label}"` : 'one organization';
  const listing = isSwitchable
    ? `You can work in all of your organizations. Each request names the organization and brand it uses.\n\n${describeOrganizationChoices(organizations, brandsByOrganization)}`
    : `${
        organizations.length > 1
          ? `This connection works inside ${workingIn}. To work in another, reconnect and choose it on the consent screen (choose "All organizations" to use every one of them).\n\n`
          : ''
      }${toolDataText({ brands: brands.map(({ label }) => label), organizations: readable })}`;
  return {
    content: [
      {
        text: listing,
        type: 'text' as const,
      },
    ],
    structuredContent: {
      data: {
        ...(active ? { activeOrganizationId: active.id } : {}),
        brands,
        canSwitchOrganizations: isSwitchable,
        organizations: isSwitchable
          ? organizations.map((org) => ({
              ...org,
              brands: brandsByOrganization.get(org.id) ?? [],
            }))
          : organizations,
      },
    },
  };
}

export function handleAccountManagementTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
  mediaOrigins: readonly string[] = [],
  logger?: Pick<LoggerService, 'warn'>,
) {
  const handlers: Record<
    string,
    (args: Record<string, unknown>) => Promise<AccountManagementToolResult>
  > = {
    get_orgs: () => describeOrganizations(client),
    get_job_status: async (a) => {
      const jobId = String(a.jobId);
      let status: Record<string, unknown>;
      if (jobId.startsWith('fal1.') || jobId.startsWith('fal1c.')) {
        const brandId = jobId.split('.')[1];
        const result = await client.executeAgentTool(
          'transform_media',
          { operation: 'transform_status', brandId, jobId },
          { brandId },
        );
        if (!result.success || !result.data || typeof result.data !== 'object')
          throw new Error(result.error || 'Transform job unavailable.');
        status = { ...result.data };
      } else status = await client.getJobStatus(jobId);
      const artifact = await toNativeMcpMediaResult(
        status,
        mediaOrigins,
        logger,
      );
      const statusText =
        artifact.content[0]?.type === 'text'
          ? artifact.content[0].text
          : toolDataText(status, name);
      return {
        content: [
          {
            text: `Job Status:\n\n${statusText}`,
            type: 'text' as const,
          },
          ...artifact.content.slice(1),
        ],
        structuredContent: artifact.structuredContent,
      };
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown account management tool: ${name}`);
  return handler(args);
}

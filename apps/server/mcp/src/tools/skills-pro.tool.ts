import { SKILL_MODALITIES } from '@genfeedai/contracts/constants/skill-modalities.constant';
import type { ClientService } from '@mcp/services/client.service';
import { toolDataText } from '@mcp/ui/card-text';

export const SKILLS_PRO_TOOL_NAMES = new Set([
  'archive_skill',
  'create_skill',
  'export_skill',
  'fork_skill',
  'install_skills_pro_skill',
  'publish_skill',
  'rollback_skill',
  'verify_skills_pro_entitlement',
]);

export async function handleSkillsProTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  if (name === 'verify_skills_pro_entitlement') {
    const result = await client.verifySkillsProEntitlement(
      requiredString(args, 'receiptId'),
    );
    return textDataResult('Skills Pro entitlement', result, name);
  }

  if (name === 'create_skill') {
    const { modalities } = args;
    if (
      modalities !== undefined &&
      (!Array.isArray(modalities) ||
        modalities.length === 0 ||
        !modalities.every((value) =>
          SKILL_MODALITIES.some((modality) => modality === value),
        ))
    ) {
      throw new Error(
        'modalities must be a non-empty array of supported skill modalities',
      );
    }
    const result = await client.createScopedSkill({
      ...(modalities === undefined ? {} : { modalities }),
      description: requiredString(args, 'description'),
      instructions: requiredString(args, 'instructions'),
      name: requiredString(args, 'name'),
      ownerKind: typeof args.ownerKind === 'string' ? args.ownerKind : 'user',
      slug: requiredString(args, 'slug'),
    });
    return textDataResult('Skill created', result, name);
  }

  if (name === 'fork_skill') {
    return textDataResult(
      'Skill forked',
      await client.forkSkill(requiredString(args, 'skillId')),
      name,
    );
  }

  if (name === 'export_skill') {
    return textDataResult(
      'Skill exported',
      await client.exportSkill(requiredString(args, 'skillId')),
      name,
    );
  }

  if (name === 'publish_skill') {
    const audience = args.audience === 'public' ? 'public' : 'organization';
    return textDataResult(
      'Skill published',
      await client.publishSkill(requiredString(args, 'skillId'), audience),
      name,
    );
  }

  if (name === 'archive_skill') {
    return textDataResult(
      'Skill archived',
      await client.archiveSkill(requiredString(args, 'skillId')),
      name,
    );
  }

  if (name === 'rollback_skill') {
    return textDataResult(
      'Skill rolled back',
      await client.rollbackSkill(
        requiredString(args, 'skillId'),
        requiredString(args, 'versionId'),
      ),
      name,
    );
  }

  if (name === 'install_skills_pro_skill') {
    const result = await client.installSkillsProSkill(
      requiredString(args, 'receiptId'),
      requiredString(args, 'skillSlug'),
    );
    return textDataResult('Skills Pro skill installed', result, name);
  }

  throw new Error(`Unknown Skills Pro tool: ${name}`);
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} required`);
  }
  return value;
}

function textDataResult(label: string, payload: unknown, name: string) {
  return {
    structuredContent: { data: payload },
    content: [
      {
        text: `${label}:\n\n${toolDataText(payload, name)}`,
        type: 'text' as const,
      },
    ],
  };
}

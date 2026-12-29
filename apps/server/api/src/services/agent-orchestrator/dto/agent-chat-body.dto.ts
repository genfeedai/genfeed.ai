import { KnowledgeSelectionDto } from '@api/collections/contexts/dto/knowledge-selection.dto';
import { MAX_SKILL_SLUG_LENGTH } from '@api/collections/skills/constants/skill-validation.constant';
import {
  IsModelChoices,
  MODEL_CHOICES_API_SCHEMA,
} from '@api/helpers/validation/model-choices.validator';
import type {
  AgentChatAttachment,
  AgentPageContext,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import {
  AgentGenerationMode,
  AgentThreadMode,
  AgentType,
  RouterPriority,
} from '@genfeedai/contracts';
import type { ModelChoices } from '@genfeedai/contracts/constants';
import type { AgentArtifactReference } from '@genfeedai/contracts/interfaces';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * A turn packs a handful of skills at most; the palette lets an operator pick
 * one, so this only has to stop a scripted client flooding the resolver.
 */
const MAX_REQUESTED_SKILL_SLUGS = 8;

export class AgentGenerationSettingsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @ApiProperty({ example: '1:1', maxLength: 32 })
  aspectRatio!: string;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(60)
  @ApiProperty({ maximum: 60, minimum: 1, required: false })
  duration?: number;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(256)
  @ApiProperty({ maxLength: 256, required: false })
  model?: string;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(8)
  @ApiProperty({ maximum: 8, minimum: 1, required: false })
  outputs?: number;

  @IsEnum(RouterPriority)
  @IsOptional()
  @ApiProperty({ enum: RouterPriority, required: false })
  prioritize?: RouterPriority;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(32)
  @ApiProperty({ maxLength: 32, required: false })
  resolution?: string;
}

/**
 * Body for the agent-turn endpoints.
 *
 * This is a class (not an interface) on purpose: the server compiles with
 * `emitDecoratorMetadata`, and a `@Body()` DTO must emit a runtime metatype for
 * the global `ValidationPipe` to validate against. An interface emits none, so
 * the pipe would silently skip the body entirely (see
 * `scripts/check-di-value-imports.ts`). It MUST be imported as
 * a value at every `@Body()` site.
 *
 * The scalar fields are fully validated. The three complex fields
 * (`artifactReferences`, `pageContext`, `attachments`) are validated only at the
 * container level (`@IsArray` / `@IsObject`, WITHOUT `@ValidateNested` + `@Type`).
 * That is deliberate: the pipe runs `validate(object, { whitelist: true })`,
 * which strips any undecorated property AND — when a field is decorated with
 * `@ValidateNested` — recurses and whitelists its inner shape. Their inner
 * content is re-authorized server-side against the caller's real scope in
 * `AgentOrchestratorController.resolveAuthorizedAgentChatBody` (analytics,
 * research, and social-inbox references), which is the single source of truth
 * for those payloads. Modeling them as nested DTOs here would strip the fields
 * that authorization depends on, so we keep the container-level check and let
 * the existing authorization utilities own the nested validation.
 */
export class AgentChatBodyDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(128)
  @ApiProperty({
    description: 'Stable client-generated identity for idempotent turn retries',
    maxLength: 128,
  })
  clientRequestId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32000)
  @ApiProperty({
    description: 'The user message content for this turn',
    maxLength: 32000,
  })
  content!: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Brand scope for this turn',
    nullable: true,
    required: false,
    type: String,
  })
  brandId?: string | null;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Existing thread to append the turn to',
    required: false,
  })
  threadId?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({ description: 'Model override for this turn', required: false })
  model?: string;

  @IsInt()
  @IsOptional()
  @ApiProperty({
    description: 'Optimistic-concurrency guard for the thread context version',
    required: false,
  })
  expectedContextVersion?: number;

  @IsEnum(AgentGenerationMode)
  @IsOptional()
  @ApiProperty({
    description: 'Media routing override for this turn',
    enum: AgentGenerationMode,
    required: false,
  })
  generationMode?: AgentGenerationMode;

  @IsObject()
  @IsOptional()
  @ValidateNested()
  @Type(() => AgentGenerationSettingsDto)
  @ApiProperty({ required: false, type: AgentGenerationSettingsDto })
  generationSettings?: AgentGenerationSettingsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeSelectionDto)
  @ApiProperty({
    description:
      'Explicit Knowledge sources, spaces or purposes that ground content generated in this turn',
    required: false,
    type: KnowledgeSelectionDto,
  })
  knowledgeSelection?: KnowledgeSelectionDto;

  @IsModelChoices()
  @IsOptional()
  @ApiPropertyOptional({
    ...MODEL_CHOICES_API_SCHEMA,
    description:
      'What a newly created conversation makes each type with; an existing conversation keeps its own picks',
  })
  modelChoices?: ModelChoices;

  @IsEnum(AgentThreadMode)
  @IsOptional()
  @ApiProperty({
    description:
      'Agent mode (#4672) for a newly created thread — an existing thread keeps its own persisted mode',
    enum: AgentThreadMode,
    required: false,
  })
  agentMode?: AgentThreadMode;

  @IsIn([AgentType.BRAND_INTERVIEW])
  @IsOptional()
  @ApiProperty({
    description:
      'Optional specialist agent type; only brand_interview is accepted over HTTP and requires an active interview session',
    enum: [AgentType.BRAND_INTERVIEW],
    required: false,
  })
  agentType?: typeof AgentType.BRAND_INTERVIEW;

  @IsIn(['agent', 'proactive'])
  @IsOptional()
  @ApiProperty({
    description: 'Origin of the turn',
    enum: ['agent', 'proactive'],
    required: false,
  })
  source?: 'agent' | 'proactive';

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description:
      'False when the invoking host cannot persist or resume an approval-required mutation',
    required: false,
  })
  hostSupportsApproval?: boolean;

  @IsArray()
  @IsOptional()
  @ApiProperty({
    description:
      'Scoped pointers to canonical records; re-authorized server-side',
    required: false,
    type: 'array',
  })
  artifactReferences?: AgentArtifactReference[];

  @IsObject()
  @IsOptional()
  @ApiProperty({
    description: 'Page context; nested references re-authorized server-side',
    required: false,
  })
  pageContext?: AgentPageContext;

  @IsArray()
  @IsOptional()
  @ApiProperty({ description: 'Ingredient attachments', required: false })
  attachments?: AgentChatAttachment[];

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX_SKILL_SLUG_LENGTH, { each: true })
  @ArrayMaxSize(MAX_REQUESTED_SKILL_SLUGS)
  @IsOptional()
  @ApiProperty({
    description:
      'Skill slugs picked from the composer `/` palette; intersected server-side with the brand’s enabled skills',
    required: false,
    type: 'array',
  })
  requestedSkillSlugs?: string[];
}

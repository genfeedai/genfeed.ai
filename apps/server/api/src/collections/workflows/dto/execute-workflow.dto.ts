import { WorkflowActionContextDto } from '@api/collections/workflows/dto/workflow-action-context.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';

export class ExecuteWorkflowBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @ApiProperty({
    description: 'Tenant-owned ingredient IDs supplied to the child workflow',
    type: [String],
  })
  readonly ingredientIds!: string[];
}

/**
 * Canvas Run posts here (`packages/workflows` execution store). Full runs
 * omit `selectedNodeIds`; "Run selected" / per-node execute send them.
 */
export class ExecuteWorkflowDto extends WorkflowActionContextDto {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether the editor requested debug payload capture',
    required: false,
  })
  readonly debugMode?: boolean;

  @IsObject()
  @IsOptional()
  @ApiProperty({
    description: 'Input values for workflow variables',
    required: false,
  })
  readonly inputValues?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  @ApiProperty({
    description: 'Additional execution metadata',
    required: false,
  })
  readonly metadata?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'When set, execute only these node IDs (partial run)',
    example: ['PyHRz6uB'],
    required: false,
    type: [String],
  })
  readonly selectedNodeIds?: string[];
}

/**
 * DTO for partial workflow execution
 */
export class ExecutePartialDto {
  @IsArray()
  @IsString({ each: true })
  @ApiProperty({
    description: 'Node IDs to execute',
    example: ['node-1', 'node-2'],
    type: [String],
  })
  readonly nodeIds!: string[];

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description: 'Whether to skip locked nodes',
    required: false,
  })
  readonly respectLocks?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Dry run - validate without executing',
    required: false,
  })
  readonly dryRun?: boolean;
}

/**
 * DTO for resuming workflow from a failed run
 */
export class ResumeExecutionDto extends WorkflowActionContextDto {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description: 'Whether to skip locked nodes',
    required: false,
  })
  readonly respectLocks?: boolean;
}

/**
 * DTO for approving or rejecting a review-gate pause
 */
export class SubmitApprovalDto extends WorkflowActionContextDto {
  @IsString()
  @ApiProperty({
    description: 'Review gate node ID awaiting approval',
    example: 'review-gate-1',
  })
  readonly nodeId!: string;

  @IsBoolean()
  @ApiProperty({
    description: 'Whether the review gate was approved',
    example: true,
  })
  readonly approved!: boolean;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description: 'Optional rejection reason when approval is denied',
    example: 'Rejected by reviewer',
    required: false,
  })
  readonly rejectionReason?: string;
}

/**
 * DTO for credit estimate query
 */
export class CreditEstimateQueryDto {
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @Type(() => String)
  @ApiProperty({
    description: 'Optional node IDs for partial execution estimate',
    required: false,
    type: [String],
  })
  readonly nodeIds?: string[];

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description: 'Saved run whose inputs are priced, for running it again',
    required: false,
  })
  readonly runId?: string;
}

/**
 * DTO for the price of a run with the inputs it is about to start with
 */
export class CreditEstimateDto {
  @IsObject()
  @IsOptional()
  @ApiProperty({
    description: 'Input values the run would start with',
    required: false,
    type: Object,
  })
  readonly inputValues?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Optional node IDs for partial execution estimate',
    required: false,
    type: [String],
  })
  readonly nodeIds?: string[];
}

/**
 * DTO for the collapsed node lock/unlock PATCH.
 *
 * Replaces the former `POST /workflows/:id/nodes/lock` and `/nodes/unlock`
 * RPC routes (#1354). `lock` adds node ids to the workflow's locked set,
 * `unlock` removes them; both are optional so a single PATCH can do either or
 * both.
 */
export class PatchWorkflowNodesDto {
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Node IDs to lock (skip execution, use cached output)',
    example: ['node-1', 'node-2'],
    required: false,
    type: [String],
  })
  readonly lock?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Node IDs to unlock',
    example: ['node-3'],
    required: false,
    type: [String],
  })
  readonly unlock?: string[];
}

/**
 * DTO for importing a workflow from JSON (core or cloud format)
 */
export class ImportWorkflowDto {
  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Workflow name (overrides the name in the JSON if provided)',
    required: false,
  })
  readonly name?: string;

  @IsObject()
  @ApiProperty({
    description: 'Workflow JSON in core or cloud format',
  })
  readonly workflow!: Record<string, unknown>;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description:
      'Source format hint: "core" or "cloud". Auto-detected if omitted.',
    enum: ['core', 'cloud'],
    required: false,
  })
  readonly format?: 'core' | 'cloud';
}

/**
 * DTO for AI workflow generation
 */
export class GenerateWorkflowDto {
  @IsString()
  @ApiProperty({
    description: 'Natural language description of the desired workflow',
    example:
      'Create a workflow that generates an image and publishes it to Instagram',
  })
  readonly description!: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @ApiProperty({
    description: 'Target platforms to include in the workflow',
    example: ['instagram', 'tiktok'],
    required: false,
    type: [String],
  })
  readonly targetPlatforms?: string[];
}

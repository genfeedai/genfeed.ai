import { WorkflowActionContextDto } from '@api/collections/workflows/dto/workflow-action-context.dto';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  AgentFailureReason,
  type AgentFailureResolution,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateWorkflowExecutionDto extends WorkflowActionContextDto {
  @IsEntityId()
  @ApiProperty({ description: 'Workflow ID to execute' })
  readonly workflowId!: string;

  @IsEnum(WorkflowExecutionTrigger)
  @IsOptional()
  @ApiProperty({
    default: WorkflowExecutionTrigger.MANUAL,
    description: 'What triggered this execution',
    enum: WorkflowExecutionTrigger,
    enumName: 'WorkflowExecutionTrigger',
  })
  readonly trigger?: WorkflowExecutionTrigger;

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
    description: 'Additional metadata',
    required: false,
  })
  readonly metadata?: Record<string, unknown>;
}

export class UpdateWorkflowExecutionDto {
  @IsEnum(WorkflowExecutionStatus)
  @IsOptional()
  @ApiProperty({
    description: 'Execution status',
    enum: WorkflowExecutionStatus,
    enumName: 'WorkflowExecutionStatus',
    required: false,
  })
  readonly status?: WorkflowExecutionStatus;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Error message if failed',
    required: false,
  })
  readonly error?: string;
}

export class WorkflowExecutionQueryDto extends BaseQueryDto {
  /** `list` leaves what each step read and produced out of the node results. */
  @IsIn(['list', 'statistics'])
  @IsOptional()
  readonly view?: 'list' | 'statistics';

  @IsDateString()
  @IsOptional()
  readonly dayStart?: string;

  @IsDateString()
  @IsOptional()
  readonly dayEnd?: string;

  @IsDateString()
  @IsOptional()
  @ApiProperty({
    description: 'Only executions created at or after this instant',
    required: false,
  })
  readonly createdFrom?: string;

  @IsDateString()
  @IsOptional()
  @ApiProperty({
    description: 'Only executions created before this instant',
    required: false,
  })
  readonly createdTo?: string;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({ description: 'Filter by workflow ID', required: false })
  readonly workflowId?: string;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description: 'Restrict to executions whose workflow belongs to this brand',
    required: false,
  })
  readonly brandId?: string;

  @IsEnum(WorkflowExecutionStatus)
  @IsOptional()
  @ApiProperty({
    description: 'Filter by status',
    enum: WorkflowExecutionStatus,
    enumName: 'WorkflowExecutionStatus',
    required: false,
  })
  readonly status?: WorkflowExecutionStatus;

  @IsEnum(WorkflowExecutionTrigger)
  @IsOptional()
  @ApiProperty({
    description: 'Filter by trigger type',
    enum: WorkflowExecutionTrigger,
    enumName: 'WorkflowExecutionTrigger',
    required: false,
  })
  readonly trigger?: WorkflowExecutionTrigger;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description:
      'Restrict to executions whose result metadata strategyId or agentStrategyId matches',
    required: false,
  })
  readonly strategyId?: string;
}

const AGENT_FAILURE_RESOLUTIONS: readonly AgentFailureResolution[] = [
  'open',
  'resolved',
  'all',
];

export class AgentFailureResolutionDto {
  @IsBoolean()
  @ApiProperty({ description: 'Whether the failed run is marked as handled' })
  readonly isResolved!: boolean;
}

export class AgentFailureQueryDto {
  @IsOptional()
  @IsEnum(AgentFailureReason)
  @ApiProperty({ enum: AgentFailureReason, required: false })
  failureReason?: AgentFailureReason;

  @IsOptional()
  @IsIn(AGENT_FAILURE_RESOLUTIONS)
  @ApiProperty({
    default: 'open',
    enum: AGENT_FAILURE_RESOLUTIONS,
    required: false,
  })
  resolution: AgentFailureResolution = 'open';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiProperty({ default: 20, minimum: 1, maximum: 100, required: false })
  limit: number = 20;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @ApiProperty({ default: 0, minimum: 0, required: false })
  offset: number = 0;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      'Search failures by error text, organization, workflow or run id',
    required: false,
  })
  search?: string;
}

export class CancelAgentRunDto {
  @IsIn([WorkflowExecutionStatus.CANCELLED])
  @ApiProperty({
    description: 'Cancellation is the only transition an agent run accepts',
    enum: [WorkflowExecutionStatus.CANCELLED],
  })
  readonly status!: WorkflowExecutionStatus.CANCELLED;
}

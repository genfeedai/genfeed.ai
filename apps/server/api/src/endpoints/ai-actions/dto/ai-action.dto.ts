import { AiActionType } from '@genfeedai/contracts';
import { IsEnum, IsObject, IsOptional, IsString } from 'class-validator';

export class ExecuteAiActionDto {
  @IsEnum(AiActionType)
  action!: AiActionType;

  @IsString()
  content!: string;

  @IsOptional()
  @IsObject()
  context?: Record<string, string>;
}

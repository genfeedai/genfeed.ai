import { IsInt, Max, Min, ValidateIf } from 'class-validator';

export class PostSpacingDto {
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1440)
  minimumGapMinutes!: number | null;
}

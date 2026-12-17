import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const TOKEN = /^[A-Za-z0-9_-]{1,200}\.[a-f0-9]{64}$/;
const NON_BLANK = /\S/;
export class IssueDraftFeedbackDto {
  @IsIn([24, 72, 168])
  readonly hours!: number;
}
export class ReadDraftFeedbackDto {
  @IsString()
  @Matches(TOKEN)
  readonly token!: string;
}
export class SubmitDraftFeedbackDto extends ReadDraftFeedbackDto {
  @IsString()
  @MaxLength(2000)
  @Matches(NON_BLANK)
  readonly feedback!: string;
}

export class FeedbackHistoryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly before?: string;
}

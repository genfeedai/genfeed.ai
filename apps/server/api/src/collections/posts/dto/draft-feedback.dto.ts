import { IsIn, IsString, Matches, MaxLength } from 'class-validator';

const TOKEN = /^[a-f0-9]{64}$/;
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

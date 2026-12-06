import { CreateScheduledConversationDto } from '@api/collections/scheduled-conversations/dto/create-scheduled-conversation.dto';
import { OmitType, PartialType } from '@nestjs/swagger';

/** Every field is optional; a schedule never moves to another brand. */
export class UpdateScheduledConversationDto extends PartialType(
  OmitType(CreateScheduledConversationDto, ['brandId'] as const),
) {}

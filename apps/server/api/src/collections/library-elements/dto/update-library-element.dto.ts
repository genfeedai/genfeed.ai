import { CreateLibraryElementDto } from '@api/collections/library-elements/dto/create-library-element.dto';
import { PartialType } from '@nestjs/swagger';

/**
 * The type of an element never changes: a style cannot become a prop.
 *
 * Omit a field to keep it. Only the description can be cleared with null; null
 * for any other field is a validation error.
 */
export class UpdateLibraryElementDto extends PartialType(
  CreateLibraryElementDto,
  { skipNullProperties: false },
) {}

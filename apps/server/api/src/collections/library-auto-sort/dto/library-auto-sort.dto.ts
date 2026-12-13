import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  type ILibraryAutoSortApplyGroup,
  type ILibraryAutoSortApplyRequest,
  type ILibraryAutoSortMove,
  type ILibraryAutoSortUndoRequest,
  LIBRARY_AUTO_SORT_KINDS,
  LIBRARY_AUTO_SORT_MAX_APPLY,
} from '@genfeedai/contracts/api-types/contracts';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Longest folder label a sort creates. */
const FOLDER_LABEL_MAX_LENGTH = 80;

/** Each kind gets at most one folder, so one sort has at most this many groups. */
const MAX_GROUPS = LIBRARY_AUTO_SORT_KINDS.length;

export class LibraryAutoSortApplyGroupDto
  implements ILibraryAutoSortApplyGroup
{
  @ApiPropertyOptional({ description: 'An existing folder to file into' })
  @IsOptional()
  @IsEntityId()
  readonly folderId?: string;

  @ApiPropertyOptional({
    description:
      'The folder label to file into when no folderId is given: the visible folder with this label, or a new brand folder',
    maxLength: FOLDER_LABEL_MAX_LENGTH,
  })
  @ValidateIf((group: LibraryAutoSortApplyGroupDto) => !group.folderId)
  @IsString()
  @MinLength(1)
  @MaxLength(FOLDER_LABEL_MAX_LENGTH)
  readonly label?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIBRARY_AUTO_SORT_MAX_APPLY)
  @IsEntityId({ each: true })
  readonly ingredientIds!: string[];
}

export class LibraryAutoSortApplyDto implements ILibraryAutoSortApplyRequest {
  @ApiProperty({ type: [LibraryAutoSortApplyGroupDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_GROUPS)
  @ValidateNested({ each: true })
  @Type(() => LibraryAutoSortApplyGroupDto)
  readonly groups!: LibraryAutoSortApplyGroupDto[];
}

export class LibraryAutoSortMoveDto implements ILibraryAutoSortMove {
  @ApiProperty()
  @IsEntityId()
  readonly folderId!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(LIBRARY_AUTO_SORT_MAX_APPLY)
  @IsEntityId({ each: true })
  readonly ingredientIds!: string[];
}

export class LibraryAutoSortUndoDto implements ILibraryAutoSortUndoRequest {
  @ApiProperty({ type: [LibraryAutoSortMoveDto] })
  @IsArray()
  @ArrayMaxSize(MAX_GROUPS)
  @ValidateNested({ each: true })
  @Type(() => LibraryAutoSortMoveDto)
  readonly moves!: LibraryAutoSortMoveDto[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(MAX_GROUPS)
  @IsEntityId({ each: true })
  readonly createdFolderIds!: string[];
}

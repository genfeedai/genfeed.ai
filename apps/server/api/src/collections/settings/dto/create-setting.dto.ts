import { MAX_FAVORITE_WORKFLOW_IDS } from '@api/collections/settings/constants/favorite-workflows.constant';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  AgentThreadMode,
  GenerationPriority,
  TrendNotificationFrequency,
} from '@genfeedai/contracts';
import {
  CORE_APP_IDS,
  DEFAULT_LOCALE,
  DEFAULT_THEME,
  NATIVE_SECONDARY_APP_IDS,
  RAIL_APP_IDS,
  SUPPORTED_LOCALES,
  THEME_PREFERENCES,
  type ThemePreference,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateSettingDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty({
    description: 'The user ID that owns these settings',
    required: true,
  })
  readonly user!: string;

  @IsString()
  @IsIn(THEME_PREFERENCES)
  @ApiProperty({
    default: DEFAULT_THEME,
    description: 'The UI appearance preference',
    enum: THEME_PREFERENCES,
    required: true,
  })
  readonly theme!: ThemePreference;

  @IsIn(SUPPORTED_LOCALES)
  @IsOptional()
  @ApiProperty({
    default: DEFAULT_LOCALE,
    description: 'The language the app UI is rendered in',
    enum: SUPPORTED_LOCALES,
    required: false,
  })
  readonly locale?: string;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: "Whether this is the user's first login",
    required: true,
  })
  readonly isFirstLogin!: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description: 'Whether the sidebar menu is collapsed',
    required: true,
  })
  readonly isMenuCollapsed!: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description: 'Whether the consolidated sidebar progress module is visible',
    required: false,
  })
  readonly isSidebarProgressVisible?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Whether the consolidated sidebar progress module is collapsed',
    required: false,
  })
  readonly isSidebarProgressCollapsed?: boolean;

  @IsBoolean()
  @ApiProperty({
    default: false,
    description:
      'Whether the prompt bar offers manual model choice (otherwise Auto)',
    required: true,
  })
  readonly isAdvancedMode!: boolean;

  // Trend notification preferences
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description: 'Enable in-app trend notifications',
    required: false,
  })
  readonly isTrendNotificationsInApp?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Enable Telegram trend notifications',
    required: false,
  })
  readonly isTrendNotificationsTelegram?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Enable email trend notifications',
    required: false,
  })
  readonly isTrendNotificationsEmail?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Enable video completion and failure emails',
    required: false,
  })
  readonly isVideoNotificationsEmail?: boolean;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Telegram chat ID for trend notifications',
    required: false,
  })
  readonly trendNotificationsTelegramChatId?: string;

  @IsEmail()
  @IsOptional()
  @ApiProperty({
    description: 'Email address for trend notifications',
    required: false,
  })
  readonly trendNotificationsEmailAddress?: string;

  @IsEnum(TrendNotificationFrequency)
  @IsOptional()
  @ApiProperty({
    default: TrendNotificationFrequency.DAILY,
    description: 'Frequency of trend notifications',
    enum: TrendNotificationFrequency,
    enumName: 'TrendNotificationFrequency',
    required: false,
  })
  readonly trendNotificationsFrequency?: TrendNotificationFrequency;

  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  @ApiProperty({
    default: 70,
    description: 'Minimum viral score for trend notifications',
    required: false,
  })
  readonly trendNotificationsMinViralScore?: number;

  @IsOptional()
  @IsEnum(['image', 'video', 'avatar', 'music'], { each: true })
  @ApiProperty({
    default: [],
    description: 'Content type preferences selected during onboarding',
    enum: ['image', 'video', 'avatar', 'music'],
    isArray: true,
    required: false,
  })
  readonly contentPreferences?: string[];

  @IsOptional()
  @IsString({ each: true })
  @ApiProperty({
    default: [],
    description: 'Favorite generation model keys saved for the current user',
    isArray: true,
    required: false,
    type: [String],
  })
  readonly favoriteModelKeys?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FAVORITE_WORKFLOW_IDS)
  @ArrayUnique()
  @IsEntityId({ each: true })
  @ApiProperty({
    default: [],
    description:
      'Favorite workflow ids saved for the current user. Every id must be a non-deleted workflow in the caller organization.',
    isArray: true,
    maxItems: MAX_FAVORITE_WORKFLOW_IDS,
    required: false,
    type: [String],
  })
  readonly favoriteWorkflowIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(NATIVE_SECONDARY_APP_IDS.length)
  @ArrayUnique()
  @IsIn(NATIVE_SECONDARY_APP_IDS, { each: true })
  @ApiProperty({
    default: [],
    description:
      'Native secondary apps pinned onto the rail from the Apps launcher, in pin order. A pin shows only while the app is installed and available in the current organization.',
    enum: NATIVE_SECONDARY_APP_IDS,
    isArray: true,
    maxItems: NATIVE_SECONDARY_APP_IDS.length,
    required: false,
    type: [String],
  })
  readonly pinnedAppIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RAIL_APP_IDS.length)
  @ArrayUnique()
  @IsIn(RAIL_APP_IDS, { each: true })
  @ApiProperty({
    default: [],
    description:
      'Rail order over every rail app (core and secondary), left to right. Empty keeps the default order; apps not listed follow in default order.',
    enum: RAIL_APP_IDS,
    isArray: true,
    maxItems: RAIL_APP_IDS.length,
    required: false,
    type: [String],
  })
  readonly railAppOrder?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CORE_APP_IDS.length)
  @ArrayUnique()
  @IsIn(CORE_APP_IDS, { each: true })
  @ApiProperty({
    default: [],
    description:
      'Core apps the member took off the rail. They stay in the rail More menu until pinned back. Empty keeps every core app on the rail.',
    enum: CORE_APP_IDS,
    isArray: true,
    maxItems: CORE_APP_IDS.length,
    required: false,
    type: [String],
  })
  readonly hiddenAppIds?: string[];

  @IsOptional()
  @IsIn(RAIL_APP_IDS)
  @ApiProperty({
    description:
      'The app the member lands on after login. Null clears it, falling back to the organization default, then Workspace. An app that is unavailable to the member at login time is skipped.',
    enum: RAIL_APP_IDS,
    nullable: true,
    required: false,
    type: String,
  })
  readonly homeAppId?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default image model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultImageModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default image edit model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultImageEditModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default text-to-video model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultVideoModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default image-to-video model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultImageToVideoModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default music model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultMusicModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default voice model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultVoiceModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default copywriting model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultCopywritingModel?: string | null;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description:
      "The member's own default rewriting model. Null uses the brand or organization default",
    nullable: true,
    required: false,
    type: String,
  })
  readonly defaultRewritingModel?: string | null;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description: 'Whether the conversation assets panel is open in agent chat',
    required: false,
  })
  readonly isAgentAssetsPanelOpen?: boolean;

  @IsEnum(GenerationPriority)
  @IsOptional()
  @ApiProperty({
    default: GenerationPriority.QUALITY,
    description:
      'Model selection priority for agent-initiated generations. Persisted as the Prisma `GenerationPriority` label; the model router receives the mapped lowercase `RouterPriority`.',
    enum: GenerationPriority,
    enumName: 'GenerationPriority',
    required: false,
  })
  readonly generationPriority?: GenerationPriority;

  @IsObject()
  @IsOptional()
  @ApiProperty({
    description:
      'Per-user dashboard preferences keyed by scope (organization, brand)',
    required: false,
    type: Object,
  })
  readonly dashboardPreferences?: Record<string, unknown>;

  @IsEnum(AgentThreadMode)
  @IsOptional()
  @ApiProperty({
    default: AgentThreadMode.MANUAL,
    description:
      'Saved default agent mode (#4672) applied to new agent threads',
    enum: AgentThreadMode,
    enumName: 'AgentThreadMode',
    required: false,
  })
  readonly agentMode?: AgentThreadMode;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      "Whether this member's MCP requests that spend credits wait in the approvals queue. Only takes effect once the organization also turns its policy off.",
    required: false,
  })
  readonly isMcpApprovalRequired?: boolean;
}

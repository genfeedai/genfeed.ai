export type UsageStatus = 'empty' | 'low' | 'healthy' | 'unknown';

/** How much of an allowance is used, or left when nothing resets it. */
export interface UsageShare {
  /** `used` fills up towards a limit; `left` runs down with no reset. */
  direction: 'used' | 'left';
  /** Whole percent, 0 to 100. Null when there is no limit to compare with. */
  percent: number | null;
  /** When usage starts again from zero. Absent when nothing resets. */
  resetAt?: string | null;
  /** Usage beyond the limit is paid for and still available. */
  hasExtraUsage?: boolean;
  status: UsageStatus;
}

export interface UsageBarProps extends UsageShare {
  /** `sm` for menus, `lg` for a settings card. */
  size?: 'sm' | 'lg';
  className?: string;
}

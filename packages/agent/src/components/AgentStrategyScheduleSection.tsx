import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Text } from '@ui/typography/text';
import type { ReactElement } from 'react';

const RUN_FREQUENCY_OPTIONS = [
  { label: 'Every 6 hours', value: 'every_6_hours' },
  { label: 'Twice daily', value: 'twice_daily' },
  { label: 'Daily', value: 'daily' },
];

const TIMEZONE_OPTIONS = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Australia/Sydney',
  'UTC',
];

type Props = {
  runFrequency: string;
  setRunFrequency: (value: string) => void;
  timezone: string;
  setTimezone: (value: string) => void;
  postsPerWeek: number;
  setPostsPerWeek: (value: number) => void;
};

export function AgentStrategyScheduleSection({
  runFrequency,
  setRunFrequency,
  timezone,
  setTimezone,
  postsPerWeek,
  setPostsPerWeek,
}: Props): ReactElement {
  return (
    <section className="space-y-4 border border-border p-4">
      <Text as="h3" variant="eyebrow" size="xs">
        Schedule
      </Text>

      <div className="grid grid-cols-3 gap-4">
        <div className="space-y-1">
          <Label
            htmlFor="strategy-run-frequency"
            className="text-xs text-foreground"
          >
            Run Frequency
          </Label>
          <Select value={runFrequency} onValueChange={setRunFrequency}>
            <SelectTrigger id="strategy-run-frequency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RUN_FREQUENCY_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label
            htmlFor="strategy-timezone"
            className="text-xs text-foreground"
          >
            Timezone
          </Label>
          <Select value={timezone} onValueChange={setTimezone}>
            <SelectTrigger id="strategy-timezone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIMEZONE_OPTIONS.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label
            htmlFor="strategy-posts-per-week"
            className="text-xs text-foreground"
          >
            Posts / Week
          </Label>
          <Input
            id="strategy-posts-per-week"
            type="number"
            value={postsPerWeek}
            onChange={(e) => setPostsPerWeek(Number(e.target.value))}
            min={1}
            max={100}
          />
        </div>
      </div>
    </section>
  );
}

import { Pressable, Text, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';
import type { SchedulePost } from '@/services/api/posts.service';

/** The circle behind a day's number. The post dot sits below it. */
const DAY_SIZE = 38;

export function monthDays(date: Date) {
  const year = date.getFullYear(),
    month = date.getMonth();
  const offset = new Date(year, month, 1).getDay();
  return Array.from(
    { length: offset + new Date(year, month + 1, 0).getDate() },
    (_, i) => (i < offset ? null : new Date(year, month, i - offset + 1)),
  );
}

function weekDays(day: Date) {
  return Array.from(
    { length: 7 },
    (_, i) =>
      new Date(
        day.getFullYear(),
        day.getMonth(),
        day.getDate() - day.getDay() + i,
      ),
  );
}

export function MonthGrid({
  week = false,
  day,
  select,
  posts,
}: {
  week?: boolean;
  day: Date;
  select: (date: Date) => void;
  posts: SchedulePost[];
}) {
  const { colors: c } = useMobileTheme();
  const days = week ? weekDays(day) : monthDays(day);
  const counts = new Map<string, number>();
  for (const post of posts) {
    if (!post.scheduledDate) continue;
    const date = new Date(post.scheduledDate).toDateString();
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label) => (
        <Text
          key={label}
          style={{
            color: c.textMuted,
            fontSize: 13,
            marginBottom: 4,
            textAlign: 'center',
            width: '14.28%',
          }}
        >
          {label}
        </Text>
      ))}
      {days.map((date, i) => {
        if (!date) return <View key={String(i)} style={{ width: '14.28%' }} />;
        const count = counts.get(date.toDateString()) ?? 0;
        const active = date.toDateString() === day.toDateString();
        return (
          <Pressable
            key={date.toDateString()}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${date.toDateString()}, ${count} posts`}
            onPress={() => select(date)}
            style={{
              width: '14.28%',
              alignItems: 'center',
              paddingVertical: 4,
            }}
          >
            <View
              style={{
                alignItems: 'center',
                backgroundColor: active ? c.primary : 'transparent',
                borderRadius: DAY_SIZE / 2,
                height: DAY_SIZE,
                justifyContent: 'center',
                width: DAY_SIZE,
              }}
            >
              <Text
                style={{
                  color: active ? c.primaryForeground : c.textPrimary,
                  fontSize: 16,
                  fontVariant: ['tabular-nums'],
                  fontWeight: active ? '700' : '400',
                }}
              >
                {date.getDate()}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: count ? c.primary : 'transparent',
                borderRadius: 3,
                height: 5,
                marginTop: 3,
                width: 5,
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

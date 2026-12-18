import { Pressable, Text, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';
import type { SchedulePost } from '@/services/api/posts.service';

export function monthDays(date: Date) {
  const year = date.getFullYear(),
    month = date.getMonth();
  const offset = new Date(year, month, 1).getDay();
  return Array.from(
    { length: offset + new Date(year, month + 1, 0).getDate() },
    (_, i) => (i < offset ? null : new Date(year, month, i - offset + 1)),
  );
}

export function weekDays(day: Date) {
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
          style={{ width: '14.28%', textAlign: 'center', color: c.textMuted }}
        >
          {label}
        </Text>
      ))}
      {days.map((date, i) => {
        if (!date) return <View key={String(i)} style={{ width: '14.28%' }} />;
        const count = counts.get(date.toDateString()) ?? 0;
        const active = date.getDate() === day.getDate();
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
              justifyContent: 'center',
              height: 48,
              borderRadius: 14,
              backgroundColor: active ? c.primary : 'transparent',
            }}
          >
            <Text
              style={{
                color: active ? c.bgPrimary : c.textPrimary,
                fontWeight: active ? '700' : '400',
              }}
            >
              {date.getDate()}
            </Text>
            <View
              style={{
                marginTop: 4,
                borderRadius: 3,
                width: 5,
                height: 5,
                backgroundColor: count
                  ? active
                    ? c.bgPrimary
                    : c.primary
                  : 'transparent',
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

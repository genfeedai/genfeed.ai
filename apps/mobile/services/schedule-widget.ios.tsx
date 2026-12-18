import { Text, VStack } from '@expo/ui/swift-ui';
import { createWidget } from 'expo-widgets';
import type { SchedulePost } from '@/services/api/posts.service';
import { scheduleTimeline } from '@/utils/schedule-timeline';

function Upcoming({ lines }: { lines: string }) {
  'widget';
  return (
    <VStack spacing={8}>
      <Text>Genfeed · Upcoming</Text>
      <Text>{lines}</Text>
    </VStack>
  );
}
const empty = { lines: 'Open Genfeed to load your schedule' };
const widget = createWidget('GenfeedSchedule', Upcoming, empty);
export function syncWidget(posts?: SchedulePost[]) {
  if (posts) widget.updateTimeline(scheduleTimeline(posts));
  else widget.updateSnapshot(empty);
}

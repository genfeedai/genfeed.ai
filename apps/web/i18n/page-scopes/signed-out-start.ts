import analytics from '../../messages/en/pages/analytics.json';
import posts from '../../messages/en/pages/posts.json';
import publishing from '../../messages/en/pages/publishing.json';

// The agent's own message component can show metric cards.
const messages = {
  analytics: {
    metricDefinitionLabel: analytics.metricDefinitionLabel,
    metricDefinitions: analytics.metricDefinitions,
    metricLabels: analytics.metricLabels,
  },
  // The example calendar is the calendar itself.
  posts: { calendar: posts.calendar },
  publishing: { calendar: publishing.calendar },
} as const;

export default messages;

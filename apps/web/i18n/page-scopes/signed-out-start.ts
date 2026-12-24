import analytics from '../../messages/en/pages/analytics.json';

// The agent's own message component can show metric cards.
const messages = {
  analytics: {
    metricDefinitionLabel: analytics.metricDefinitionLabel,
    metricDefinitions: analytics.metricDefinitions,
    metricLabels: analytics.metricLabels,
  },
} as const;

export default messages;

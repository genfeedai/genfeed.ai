/** Internal steps that read followed social sources: id, label, description. */
export const SOCIAL_COLLECTION_ACTIONS = [
  [
    'listening-topic.collection.discover',
    'Discover Listening Topics',
    'Discovers listening topics with sources due for a read across every tenant.',
  ],
  [
    'listening-topic.collection.run',
    'Collect Listening Topic',
    "Reads the newest posts of one listening topic's sources and stores those that match it.",
  ],
  [
    'social-source.history-import.run',
    'Import Social Account History',
    "Imports a connected social account's existing posts into its own-account source.",
  ],
  [
    'social-source.own-account-resync.discover',
    'Discover Own-Account Resync Sources',
    'Discovers own-account social sources due for a metrics resync across every tenant.',
  ],
  [
    'social-source.own-account-resync.run',
    'Resync Own-Account Social Source',
    "Re-collects one connected account's recent posts so imported metrics keep maturing.",
  ],
] as const;

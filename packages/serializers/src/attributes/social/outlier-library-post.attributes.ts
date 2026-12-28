import { createEntityAttributes } from '@genfeedai/helpers';

/** Public numbers and links of another creator's post; nothing tenant-owned. */
export const outlierLibraryPostAttributes = createEntityAttributes([
  'platform',
  'externalId',
  'url',
  'publishedAt',
  'views',
  'likes',
  'comments',
  'shares',
  'saves',
  'coverUrl',
  'countsReadAt',
  'matchedNiche',
  'nicheMatch',
  'medianViews',
  'sampleSize',
  'outlierRatio',
  'outlierTier',
  'soundId',
  'hashtags',
  'captionExcerpt',
  'format',
  'breakdown',
  'creator',
]);

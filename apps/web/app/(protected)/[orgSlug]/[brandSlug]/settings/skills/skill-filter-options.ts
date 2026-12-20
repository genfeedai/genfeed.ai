import type {
  ModalityFilterValue,
  RunsOnFilterValue,
  SourceFilterValue,
  StageFilterValue,
} from '@/props/settings/skill-filters.props';

export const SOURCE_FILTERS = [
  { labelKey: 'all', value: 'all' },
  { labelKey: 'builtIn', value: 'built_in' },
  { labelKey: 'imported', value: 'imported' },
  { labelKey: 'custom', value: 'custom' },
  { labelKey: 'customized', value: 'customized' },
] as const satisfies readonly { labelKey: string; value: SourceFilterValue }[];

export const MODALITY_FILTERS = [
  { labelKey: 'all', value: 'all' },
  { labelKey: 'text', value: 'text' },
  { labelKey: 'image', value: 'image' },
  { labelKey: 'video', value: 'video' },
  { labelKey: 'audio', value: 'audio' },
] as const satisfies readonly {
  labelKey: string;
  value: ModalityFilterValue;
}[];

export const RUNS_ON_FILTERS = [
  { labelKey: 'all', value: 'all' },
  { labelKey: 'web', value: 'web' },
  { labelKey: 'desktop', value: 'desktop' },
] as const satisfies readonly { labelKey: string; value: RunsOnFilterValue }[];

export const STAGE_FILTERS = [
  { labelKey: 'all', value: 'all' },
  { labelKey: 'research', value: 'research' },
  { labelKey: 'planning', value: 'planning' },
  { labelKey: 'creation', value: 'creation' },
  { labelKey: 'review', value: 'review' },
  { labelKey: 'publishing', value: 'publishing' },
  { labelKey: 'analysis', value: 'analysis' },
] as const satisfies readonly { labelKey: string; value: StageFilterValue }[];

/** The catalog request for the chosen filters; "all" sends no value. */
export function skillsFilterQuery(filters: {
  modalityFilter: ModalityFilterValue;
  runsOnFilter: RunsOnFilterValue;
  search: string;
  sourceFilter: SourceFilterValue;
  stageFilter: StageFilterValue;
}) {
  const { modalityFilter, runsOnFilter, search, sourceFilter, stageFilter } =
    filters;
  return {
    modality: modalityFilter === 'all' ? undefined : modalityFilter,
    runsOn: runsOnFilter === 'all' ? undefined : runsOnFilter,
    search,
    source: sourceFilter === 'all' ? undefined : sourceFilter,
    stage: stageFilter === 'all' ? undefined : stageFilter,
  };
}

export type {
  ModalityFilterValue,
  RunsOnFilterValue,
  SourceFilterValue,
  StageFilterValue,
} from '@/props/settings/skill-filters.props';

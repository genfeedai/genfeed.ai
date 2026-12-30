import type {
  ICreateHarnessProfilePayload,
  IExpertPositioningScore,
  IHarnessProfile,
} from '@genfeedai/contracts/interfaces';

/** The fields whose lines can each be limited to some platforms. */
type HarnessRuleField = 'bannedPhrases' | 'guardrails' | 'lineRules';

/** One rule as it is edited; no platforms means it applies everywhere. */
export interface HarnessRuleRow {
  id: string;
  platforms: string[];
  text: string;
}

type HarnessRuleRows = Record<HarnessRuleField, HarnessRuleRow[]>;

/** What the page edits: the rule rows stand in for the lists they are saved to. */
export type ContentRulesDraft = ICreateHarnessProfilePayload & {
  ruleRows: HarnessRuleRows;
};

export type HarnessRuleRowsChange = (
  field: HarnessRuleField,
  rows: HarnessRuleRow[],
) => void;

export interface HarnessRuleListProps {
  field: HarnessRuleField;
  onChange: HarnessRuleRowsChange;
  rows: HarnessRuleRow[];
}

type HarnessDraftChange = <Key extends keyof IHarnessProfile>(
  key: Key,
  value: IHarnessProfile[Key],
) => void;

type HarnessVoiceChange = (
  key: keyof NonNullable<IHarnessProfile['voice']>,
  value: string | string[],
) => void;

type HarnessListChange = (
  section: 'examples' | 'structure' | 'thesis',
  key: string,
  value: string,
) => void;

type HarnessSplitLines = (value: string) => string[];

export interface HarnessIdentitySectionProps {
  draft: ICreateHarnessProfilePayload;
  onDraftChange: HarnessDraftChange;
  splitLines: HarnessSplitLines;
}

export interface HarnessStructureSectionProps {
  draft: ContentRulesDraft;
  onRuleRowsChange: HarnessRuleRowsChange;
  onListChange: HarnessListChange;
}

export interface HarnessDeliverySectionProps {
  bannedPhraseRows: HarnessRuleRow[];
  onRuleRowsChange: HarnessRuleRowsChange;
  voice: IHarnessProfile['voice'] | undefined;
  onVoiceChange: HarnessVoiceChange;
  splitLines: HarnessSplitLines;
}

export interface HarnessThesisSectionProps {
  draft: ICreateHarnessProfilePayload;
  onListChange: HarnessListChange;
}

type RulesListChange = (section: 'rules', key: string, value: string) => void;

export interface HarnessInstructionsSectionProps {
  draft: ICreateHarnessProfilePayload;
  onListChange: RulesListChange;
}

export interface HarnessExamplesSectionProps {
  draft: ContentRulesDraft;
  onRuleRowsChange: HarnessRuleRowsChange;
  onListChange: HarnessListChange;
}

export interface HarnessPositioningScorecardProps {
  positioning: IExpertPositioningScore;
  /** Brand-scoped href to the positioning interview (`/settings/brand-kit/setup`). */
  interviewHref: string;
}

/** The profile last saved on the content rules page, for the brand it was saved under. */
export interface SavedProfileRef {
  brandId: string;
  id: string;
}

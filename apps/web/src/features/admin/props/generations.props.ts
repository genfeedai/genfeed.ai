/**
 * Props and view models for the admin Generations page, which lists generated
 * media and the prompts that never produced any in one ledger.
 */

type GenerationKind = 'generation' | 'prompt';

export type GenerationMediaKind = 'image' | 'video' | 'audio' | 'none';

export type GenerationDirectiveKind =
  | 'enhancement'
  | 'brandMode'
  | 'source'
  | 'brand'
  | 'brandRevision'
  | 'packs'
  | 'knowledgeSources';

export interface GenerationDirective {
  kind: GenerationDirectiveKind;
  value: string;
}

export interface GenerationView {
  /** Brand harness lines applied to the prompt; the panel translates the kind. */
  directives: GenerationDirective[];
  /** The compiled prompt actually sent to the model; long on branded runs. */
  compiled: string;
  createdAt?: string;
  credits: number | null;
  enhanced: string;
  error: string;
  /** Width / height of the asset, so the thumbnail keeps its aspect ratio. */
  aspectRatio: number;
  id: string;
  kind: GenerationKind;
  mediaKind: GenerationMediaKind;
  mediaUrl: string;
  model: string;
  negative: string;
  organizationLabel: string;
  original: string;
  status: string;
  userLabel: string;
}

export interface GenerationStatusOption {
  label: string;
  value: string;
}

export interface GenerationRowProps {
  generation: GenerationView;
  onOpen: (generation: GenerationView) => void;
}

export interface GenerationDetailPanelProps {
  generation: GenerationView | null;
  onClose: () => void;
}

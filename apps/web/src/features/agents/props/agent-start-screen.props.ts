import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api';

export interface AgentStartScreenProps {
  /** Sends a prompt to the agent as the first message. */
  onSend: (prompt: string) => void;
}

/** One card: a picture of what its prompt makes. */
export interface AgentStartPicture {
  /** The picture's shape (`1200 / 675`), known before the card is shown. */
  aspectRatio: string;
  description?: string;
  /** The part to keep in view when the file is taller than its shape here. */
  focus?: string;
  id: string;
  label: string;
  pictureUrl: string;
  prompt: string;
  /** The item's own video, played over the picture on hover. */
  videoUrl?: string;
}

export interface AgentStartGridProps extends AgentStartScreenProps {
  /** Holds each picture's place without showing it. */
  isLoading?: boolean;
  pictures: readonly AgentStartPicture[];
}

export interface AgentStartTileProps extends AgentStartScreenProps {
  /** The picture waits for this. */
  isPageLoaded: boolean;
  onPictureError: (id: string) => void;
  picture: AgentStartPicture;
}

export interface AgentStartScreenViewProps extends AgentStartScreenProps {
  /** The brand's outputs and trends, shown before the samples. */
  brandPictures?: readonly AgentStartPicture[];
  isLoading?: boolean;
  quickCreateHref: string;
  techniques: readonly AgentStartTechnique[];
}

/** A workflow template that has a picture of what it makes. */
export interface AgentStartTechnique {
  aspectRatio: string;
  pictureUrl: string;
  template: Pick<WorkflowTemplate, 'description' | 'id' | 'name'>;
  videoUrl?: string;
}

/** Something the brand already made, with the prompt that made it. */
export interface AgentStartOutput {
  aspectRatio: string;
  id: string;
  pictureUrl: string;
  prompt: string;
  videoUrl?: string;
}

/** A current trend with its own preview. */
export interface AgentStartTrend {
  aspectRatio: string;
  focus?: string;
  id: string;
  pictureUrl: string;
  topic: string;
}

interface Shape {
  aspectRatio: string;
}

/** A picked picture whose shape may still have to be read from the file. */
export type Unshaped<T extends Shape> = Omit<T, keyof Shape> & Partial<Shape>;

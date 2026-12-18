import type {
  EditorEffectType,
  EditorProjectStatus,
  EditorTrackType,
  EditorTransitionType,
  IngredientFormat,
} from '../..';
import type {
  IBaseEntity,
  IBrand,
  IIngredient,
  IOrganization,
  IUser,
} from '../index';

export interface IEditorEffect {
  type: EditorEffectType;
  intensity: number; // 0-100
}

export interface IEditorTransition {
  type: EditorTransitionType;
  duration: number; // in frames
}

export interface IEditorRenderStyle {
  height?: string;
  width?: string;
  left?: string;
  top?: string;
  overflow?: 'hidden';
  borderRadius?: string;
  clipPath?: string;
  filter: string;
  opacity?: number;
  transform?: string;
}

/** CSS of a text overlay box, identical in the preview and the export. */
export interface IEditorTextOverlayStyle {
  backgroundColor?: string;
  borderRadius?: number;
  color: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  left: string;
  lineHeight?: number;
  maxWidth?: string;
  overflowWrap?: 'anywhere';
  padding: number | string;
  position: 'absolute';
  textAlign?: 'center';
  textShadow?: string;
  top: string;
  transform: string;
  whiteSpace: 'normal' | 'pre-wrap';
  width?: string;
}

/** A run of overlay text, highlighted while its word is spoken. */
export interface IEditorTextOverlaySegment {
  color?: string;
  text: string;
}

export interface IEditorTextOverlay {
  /** `card` is a wide text card; `caption` hugs its lines like a subtitle. */
  layout?: 'caption' | 'card';
  text: string;
  position: { x: number; y: number }; // percentage-based positioning
  fontSize: number;
  color: string;
  fontFamily?: string;
  fontWeight?: number;
  backgroundColor?: string;
  padding?: number;
  borderRadius?: number;
  /** Colour of the word being spoken. Needs `wordStartFrames`. */
  highlightColor?: string;
  /**
   * Frame each whitespace-separated word of `text` is first spoken on, from the
   * start of the clip. Ignored when the counts differ, so adding or removing a
   * word by hand turns the highlight off instead of lighting the wrong one.
   */
  wordStartFrames?: number[];
}

export interface IEditorClip {
  id: string;
  ingredientId: string; // Reference to video/audio/image ingredient
  ingredientUrl: string;
  thumbnailUrl?: string;

  // Timeline positioning (in frames)
  startFrame: number; // Where clip starts on timeline
  durationFrames: number; // How long clip appears on timeline

  // Source trimming (in frames)
  sourceStartFrame: number; // Where to start in source media
  sourceEndFrame: number; // Where to end in source media

  // Effects and transitions
  effects: IEditorEffect[];
  transitionIn?: IEditorTransition;
  transitionOut?: IEditorTransition;

  // For text tracks
  textOverlay?: IEditorTextOverlay;

  /** Constant zoom on the clip: 1 is the full frame. */
  zoom?: number;
  placement?: 'top' | 'bottom' | 'corner' | 'fill';

  // Volume for audio/video
  volume?: number; // 0-100

  /**
   * A still image on a video track, shown with a slow push-in. The export
   * re-derives it from the asset, so a client value never changes the render.
   */
  mediaType?: 'image';
  stillMotion?: 'contain' | 'cover';
}

export interface IEditorTrack {
  id: string;
  type: EditorTrackType;
  name: string;
  clips: IEditorClip[];
  isMuted: boolean;
  isLocked: boolean;
  volume: number; // 0-100, for audio tracks
}

export interface IEditorProjectSettings {
  format: IngredientFormat;
  width: number;
  height: number;
  fps: number;
  backgroundColor: string;
}

export interface IEditorProject extends IBaseEntity {
  name: string;
  organization: IOrganization | string;
  brand?: IBrand | string;
  user: IUser | string;

  // Project content
  tracks: IEditorTrack[];
  settings: IEditorProjectSettings;
  totalDurationFrames: number;

  // Status
  status: EditorProjectStatus;
  renderedVideo?: IIngredient | string;

  // Generated from an approved composition template: the server refuses
  // updates, so the Editor opens it read-only.
  isLocked: boolean;

  // Thumbnails
  thumbnailUrl?: string;
}

/** What a create seeded from existing videos starts with. */
export interface IEditorProjectSeed {
  settings: IEditorProjectSettings;
  totalDurationFrames: number;
  track: IEditorTrack;
}

// DTO interfaces for API operations
export interface ICreateEditorProjectDto {
  name: string;
  settings?: Partial<IEditorProjectSettings>;
  /**
   * Existing videos to start from, in timeline order: one clip each, back to
   * back on a single video track.
   */
  sourceVideoIds?: string[];
  /** A ready-made timeline. Needs `totalDurationFrames`. */
  tracks?: IEditorTrack[];
  totalDurationFrames?: number;
}

export interface IUpdateEditorProjectDto {
  name?: string;
  tracks?: IEditorTrack[];
  settings?: Partial<IEditorProjectSettings>;
  totalDurationFrames?: number;
  thumbnailUrl?: string;
}

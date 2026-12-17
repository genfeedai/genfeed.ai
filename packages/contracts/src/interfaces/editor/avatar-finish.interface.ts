import type { SpeechWord } from '../ingredients/avatar-speech.interface';
import type { IBrand } from '../organization/brand.interface';
import type {
  IEditorProjectSettings,
  IEditorTrack,
} from './editor-project.interface';

/** How a finished avatar video is dressed; `original` is the raw take. */
export type AvatarFinishStyle = 'clean' | 'hook' | 'original' | 'punch';

/** The brand style the captions and the hook card take. */
export type AvatarFinishBrand = Partial<
  Pick<IBrand, 'fontFamily' | 'fontRoles' | 'primaryColor' | 'secondaryColor'>
>;

export interface AvatarFinishVideo {
  durationSeconds: number;
  height: number;
  id: string;
  url: string;
  width: number;
}

export interface AvatarFinishInput {
  brand?: AvatarFinishBrand;
  /** Title of the `hook` style. Without one the card is left out. */
  hook?: string;
  style: AvatarFinishStyle;
  video: AvatarFinishVideo;
  words: readonly SpeechWord[];
}

/** An editor timeline ready to preview, or to save as a project. */
export interface AvatarFinishProject {
  settings: IEditorProjectSettings;
  totalDurationFrames: number;
  tracks: IEditorTrack[];
}

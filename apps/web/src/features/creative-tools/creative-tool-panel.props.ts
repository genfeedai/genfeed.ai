import type { CreativeToolProject } from '@genfeedai/contracts/constants';
import type { CreativeToolPanelState } from './use-creative-tool-panel';

export interface CreativeToolProps
  extends Pick<CreativeToolPanelState, 'close' | 'open'> {
  project: CreativeToolProject;
}

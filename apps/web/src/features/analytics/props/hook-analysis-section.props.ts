import type {
  IViralHookAnalysis,
  IViralHookVideo,
} from '@genfeedai/contracts/interfaces';

export type Props = {
  analysisData: IViralHookAnalysis;
};

export interface HookLibraryProps {
  hooks: IViralHookAnalysis['hookEffectiveness'];
  videos: IViralHookVideo[];
}

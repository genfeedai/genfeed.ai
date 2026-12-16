import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';

export interface PostTranslateSource {
  id: string;
  label?: string | null;
  /** Language the post is already in, when known; it is not offered. */
  language?: string | null;
}

export interface ModalPostTranslateProps {
  source: PostTranslateSource;
  isOpen?: boolean;
  openKey?: number | string;
  onSubmit: (languages: ContentLanguage[]) => Promise<void>;
  onClose?: () => void;
}

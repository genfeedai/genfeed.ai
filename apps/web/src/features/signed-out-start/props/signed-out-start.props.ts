export type SignedOutSection =
  | 'new'
  | 'library'
  | 'calendar'
  | 'analytics'
  | 'threads';

interface SignedOutAccessProps {
  /** Inside the desktop app: no Mac download, and accounts start in the browser. */
  isDesktop: boolean;
  /** Carries the id of the message this visitor sent, if any. */
  signInHref: string;
}

export interface SignedOutSidebarProps extends SignedOutAccessProps {
  onSelect: (section: SignedOutSection) => void;
  section: SignedOutSection;
  signUpHref: string;
}

export interface SignedOutThreadProps extends SignedOutAccessProps {
  messages: readonly string[];
  onSend: (message: string) => void;
}

export interface SignedOutComposerProps {
  onChange: (value: string) => void;
  onSend: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
}

export interface SignedOutSampleProps {
  section: Exclude<SignedOutSection, 'new'>;
}

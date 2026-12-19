export type SignedOutSampleSection = 'library' | 'calendar' | 'analytics';

export type SignedOutSection = 'new' | SignedOutSampleSection;

export interface SignedOutShellProps {
  section: SignedOutSection;
}

interface SignedOutAccessProps {
  /** Inside the desktop app: no Mac download, and accounts start in the browser. */
  isDesktop: boolean;
  /** Carries the id of the message this visitor sent, if any. */
  signInHref: string;
}

export interface SignedOutAccountLinksProps extends SignedOutAccessProps {
  signUpHref: string;
}

export interface SignedOutNavigationProps extends SignedOutAccountLinksProps {
  section: SignedOutSection;
}

export interface SignedOutSidebarProps extends SignedOutNavigationProps {
  /** Closes the phone menu once a page is picked. */
  onNavigate?: () => void;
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
  section: SignedOutSampleSection;
}

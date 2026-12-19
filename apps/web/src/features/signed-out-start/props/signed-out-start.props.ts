export type SignedOutSection =
  | 'new'
  | 'library'
  | 'calendar'
  | 'analytics'
  | 'threads';

/** Sign-in links carry the id of the message this visitor sent, if any. */
export interface SignedOutLinksProps {
  signInHref: string;
  signUpHref: string;
}

export interface SignedOutSidebarProps extends SignedOutLinksProps {
  onSelect: (section: SignedOutSection) => void;
  section: SignedOutSection;
}

export interface SignedOutThreadProps {
  messages: readonly string[];
  onSend: (message: string) => void;
  signInHref: string;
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

import { createContext, type ReactNode, useContext, useState } from 'react';
import { useMobileAuth } from '@/contexts/auth-context';

interface Preview {
  prompt: string;
  imageUrl?: string;
}
const empty: Preview = { prompt: '' };
const GuestContext = createContext({
  agentDraft: '',
  setAgentDraft: (_value: string) => {},
  preview: empty,
  save: (_next: Preview) => {},
});
// Keep the prompt out of URLs and carry it through the OAuth round trip only in memory.
export function GuestProvider({ children }: { children: ReactNode }) {
  const { user } = useMobileAuth();
  const [owner, setOwner] = useState(user?.id);
  const [agentDraft, setAgentDraft] = useState('');
  const [preview, save] = useState<Preview>(empty);
  if (owner !== user?.id) {
    if (owner) {
      save(empty);
      setAgentDraft('');
    }
    setOwner(user?.id);
  }
  return (
    <GuestContext.Provider value={{ preview, save, agentDraft, setAgentDraft }}>
      {children}
    </GuestContext.Provider>
  );
}
export function useGuest() {
  return useContext(GuestContext);
}

import { useCallback, useRef, useState } from 'react';

/** The composer's YouTube audience choice, readable from the submit handler. */
export function useYoutubeUpload() {
  const [madeForKids, setMadeForKids] = useState<boolean>();
  const madeForKidsRef = useRef<boolean | undefined>(undefined);

  const onMadeForKidsChange = useCallback((next: boolean | undefined) => {
    madeForKidsRef.current = next;
    setMadeForKids(next);
  }, []);

  const isMadeForKids = useCallback(() => madeForKidsRef.current, []);

  return { isMadeForKids, madeForKids, onMadeForKidsChange };
}

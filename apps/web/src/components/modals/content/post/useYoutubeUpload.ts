import { useCallback, useRef, useState } from 'react';

/** The composer's YouTube audience choice, readable from the submit handler. */
export function useYoutubeUpload() {
  const [madeForKids, setMadeForKids] = useState(false);
  const madeForKidsRef = useRef(false);

  const onMadeForKidsChange = useCallback((next: boolean) => {
    madeForKidsRef.current = next;
    setMadeForKids(next);
  }, []);

  const isMadeForKids = useCallback(() => madeForKidsRef.current, []);

  return { isMadeForKids, madeForKids, onMadeForKidsChange };
}

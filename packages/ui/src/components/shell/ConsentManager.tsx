'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import ConsentBanner, { type ConsentBannerCopy } from './ConsentBanner';
import {
  CONSENT_CHANGE_EVENT,
  CONSENT_REOPEN_EVENT,
  type ConsentChoice,
  readConsentChoice,
  serializeConsentCookie,
  updateGoogleConsent,
} from './consent';

export const CONSENT_REGION_PATH = '/api/consent-region';

export interface ConsentManagerProps extends ConsentBannerCopy {
  /**
   * Where a shell keeps room for the question in its page. Without one, it
   * floats over the page.
   */
  slot?: HTMLElement | null;
}

const subscribe = () => () => {};
const getServerSnapshot = () => false;

/**
 * Asks visitors in the EEA, the UK and Switzerland whether Google tags may
 * store ad cookies, once, on Genfeed Cloud only. Everyone else is never shown
 * it. The footer link dispatches `CONSENT_REOPEN_EVENT` to change the answer.
 */
export default function ConsentManager({ slot, ...copy }: ConsentManagerProps) {
  const isCloud = useSyncExternalStore(subscribe, isSaaS, getServerSnapshot);
  const [isVisible, setIsVisible] = useState(false);

  // use-effect-audit: ignore subscribes to the browser event and the country route
  useEffect(() => {
    if (!isCloud) {
      return;
    }

    const controller = new AbortController();
    const reopen = () => setIsVisible(true);
    window.addEventListener(CONSENT_REOPEN_EVENT, reopen);

    if (!readConsentChoice(document.cookie)) {
      fetch(CONSENT_REGION_PATH, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { isConsentRequired?: boolean } | null) => {
          if (body?.isConsentRequired === true) {
            setIsVisible(true);
          }
        })
        .catch(() => {
          // No answer means no banner; the defaults already protect the visitor.
        });
    }

    return () => {
      controller.abort();
      window.removeEventListener(CONSENT_REOPEN_EVENT, reopen);
    };
  }, [isCloud]);

  if (!(isCloud && isVisible)) {
    return null;
  }

  const choose = (choice: ConsentChoice) => {
    // biome-ignore lint/suspicious/noDocumentCookie: the consent answer is a first-party cookie shared across subdomains
    document.cookie = serializeConsentCookie(choice, window.location);
    window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
    updateGoogleConsent(choice);
    setIsVisible(false);
  };

  const banner = (
    <ConsentBanner
      {...copy}
      isInline={Boolean(slot)}
      onAccept={() => choose('granted')}
      onDecline={() => choose('denied')}
    />
  );

  return slot ? createPortal(banner, slot) : banner;
}

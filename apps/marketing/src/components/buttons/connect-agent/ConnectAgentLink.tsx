'use client';

import { AGENT_CONNECT_EVENT } from '@web-components/buttons/connect-agent/connect-agent.event';
import Link from 'next/link';
import type { ComponentProps, MouseEvent } from 'react';

/** Opens the connect dialog in place. New tabs and no-JS still follow `href`. */
export default function ConnectAgentLink(props: ComponentProps<typeof Link>) {
  function openDialog(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    window.dispatchEvent(new Event(AGENT_CONNECT_EVENT));
  }

  return <Link {...props} onClick={openDialog} />;
}

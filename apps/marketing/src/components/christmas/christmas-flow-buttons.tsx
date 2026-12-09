'use client';

import { Button, type ButtonProps } from '@ui/primitives/button';
import { useChristmasFlow } from './christmas-flow';

/** A button that opens the upload flow. */
export function OpenChristmasFlowButton(
  props: ButtonProps,
): React.ReactElement {
  const { openFlow } = useChristmasFlow();
  return <Button {...props} onClick={openFlow} type="button" />;
}

/** A button that opens "get your link again". */
export function OpenChristmasResendButton(
  props: ButtonProps,
): React.ReactElement {
  const { openResend } = useChristmasFlow();
  return <Button {...props} onClick={openResend} type="button" />;
}

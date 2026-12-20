export interface MessengerButton {
  /** Sent back to the webhook when the person presses the button. */
  payload: string;
  title: string;
}

/** The part of a Graph API error body that says what went wrong. */
export interface MessengerApiErrorBody {
  error?: { code?: number; is_transient?: boolean };
}

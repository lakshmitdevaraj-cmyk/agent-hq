// F24: Copy and Mark as sent on a social message warn while the lead's emails are still running. A warning only, never a block.
export const EMAILS_RUNNING_TEXT = "Emails to this business are still running. Social comes after the emails.";
export const socialWarning = (state: { emails_running?: boolean } | null | undefined, messages: number): string | null =>
  state?.emails_running === true && messages > 0 ? EMAILS_RUNNING_TEXT : null;

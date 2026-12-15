export interface ReceivedEmailContent {
  text: string | null;
  html: string | null;
}

/**
 * Resend's `email.received` webhook carries metadata only, so the body has to
 * be fetched separately. Implementations throw on any failure so the job retries.
 */
export interface ReceivedEmailFetcher {
  fetch(emailId: string): Promise<ReceivedEmailContent>;
}

export const RECEIVED_EMAIL_FETCHER = Symbol("ReceivedEmailFetcher");

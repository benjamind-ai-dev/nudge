export interface SendEmailParams {
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

/**
 * The provider definitely refused the request (bad payload or attachment),
 * so nothing was sent and resending a corrected payload is safe. Any other
 * failure may or may not have sent the email and must not be resent inline.
 */
export class EmailRejectedError extends Error {
  constructor(
    readonly providerErrorName: string,
    message: string,
  ) {
    super(message);
    this.name = "EmailRejectedError";
  }
}

export interface SendEmailResult {
  externalMessageId: string;
}

export interface EmailService {
  send(params: SendEmailParams): Promise<SendEmailResult>;
}

export const EMAIL_SERVICE = Symbol("EmailService");

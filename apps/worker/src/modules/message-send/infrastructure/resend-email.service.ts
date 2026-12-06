import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Resend } from "resend";
import {
  EmailRejectedError,
  type EmailService,
  type SendEmailParams,
  type SendEmailResult,
} from "../domain/email.service";
import { Env } from "../../../common/config/env.schema";

// Only attachment rejections: `validation_error` also covers bad from/to
// addresses and unverified domains, which a resend without the PDF can't fix.
const DEFINITE_REJECTIONS: ReadonlySet<string> = new Set(["invalid_attachment"]);

@Injectable()
export class ResendEmailService implements EmailService {
  private readonly logger = new Logger(ResendEmailService.name);
  private readonly client: Resend;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.client = new Resend(this.config.get("RESEND_API_KEY", { infer: true }));
  }

  async send(params: SendEmailParams): Promise<SendEmailResult> {
    const response = await this.client.emails.send({
      from: params.from,
      ...(params.replyTo && { replyTo: params.replyTo }),
      to: params.to,
      subject: params.subject,
      html: params.html,
      ...(params.attachments?.length && {
        attachments: params.attachments.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      }),
    });

    if (response.error) {
      this.logger.error({
        msg: "Resend API error",
        event: "resend_send_error",
        errorName: response.error.name,
        errorMessage: response.error.message,
      });
      const message = `Resend error: ${response.error.message}`;
      // The SDK reports network failures as `application_error` too, so only
      // explicit request rejections count as "definitely not sent".
      if (DEFINITE_REJECTIONS.has(response.error.name)) {
        throw new EmailRejectedError(response.error.name, message);
      }
      throw new Error(message);
    }

    const externalMessageId = response.data?.id;
    if (!externalMessageId) {
      this.logger.error({
        msg: "Resend returned success but no message ID",
        event: "resend_missing_id",
      });
      throw new Error("Resend returned success but no message ID");
    }

    this.logger.log({
      msg: "Email sent via Resend",
      event: "email_sent",
      externalMessageId,
    });

    return { externalMessageId };
  }
}

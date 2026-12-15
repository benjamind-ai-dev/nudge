import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Resend } from "resend";
import type { Env } from "../../../common/config/env.schema";
import type {
  ReceivedEmailContent,
  ReceivedEmailFetcher,
} from "../domain/received-email.fetcher";

@Injectable()
export class ResendReceivedEmailFetcher implements ReceivedEmailFetcher {
  private readonly client: Resend;

  constructor(config: ConfigService<Env, true>) {
    this.client = new Resend(config.get("RESEND_API_KEY", { infer: true }));
  }

  async fetch(emailId: string): Promise<ReceivedEmailContent> {
    const { data, error } = await this.client.emails.receiving.get(emailId);
    if (error || !data) {
      // Message deliberately excludes any email content.
      throw new Error(`Failed to fetch received email: ${error?.name ?? "empty response"}`);
    }
    return { text: data.text, html: data.html };
  }
}

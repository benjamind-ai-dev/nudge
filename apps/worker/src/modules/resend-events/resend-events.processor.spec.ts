import { ResendEventsProcessor } from "./resend-events.processor";
import type { HandleEmailDeliveredUseCase } from "./application/handle-email-delivered.use-case";
import type { HandleEmailOpenedUseCase } from "./application/handle-email-opened.use-case";
import type { HandleEmailClickedUseCase } from "./application/handle-email-clicked.use-case";
import type { HandleEmailBouncedUseCase } from "./application/handle-email-bounced.use-case";
import type { HandleEmailComplainedUseCase } from "./application/handle-email-complained.use-case";
import type { HandleEmailFailedUseCase } from "./application/handle-email-failed.use-case";
import type { HandleEmailReceivedUseCase } from "./application/handle-email-received.use-case";
import { Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import type { ResendEventsJobData } from "@nudge/shared";
import type { ConfigService } from "@nestjs/config";
import type { Env } from "../../common/config/env.schema";
import type { ReceivedEmailFetcher } from "./domain/received-email.fetcher";
import { EMPTY_REPLY_PLACEHOLDER } from "./application/reply-body";
import { buildReplyToAddress } from "../../common/email/reply-address";

function makeUseCases() {
  return {
    delivered: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailDeliveredUseCase,
    opened: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailOpenedUseCase,
    clicked: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailClickedUseCase,
    bounced: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailBouncedUseCase,
    complained: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailComplainedUseCase,
    failed: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailFailedUseCase,
    received: { execute: jest.fn().mockResolvedValue(undefined) } as unknown as HandleEmailReceivedUseCase,
    fetcher: { fetch: jest.fn().mockResolvedValue({ text: "hello", html: null }) } as jest.Mocked<ReceivedEmailFetcher>,
  };
}

const INBOUND = "replies@abc123.resend.app";
const SECRET = "a".repeat(64);
const config = {
  get: jest.fn((key: string) => (key === "ENCRYPTION_KEY" ? SECRET : INBOUND)),
} as unknown as ConfigService<Env, true>;

function makeJob(events: unknown[]): Job<ResendEventsJobData> {
  return { data: { payload: events } } as unknown as Job<ResendEventsJobData>;
}

describe("ResendEventsProcessor", () => {
  it("calls HandleEmailDeliveredUseCase for email.delivered", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.delivered", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_abc" } }]));

    expect(uc.delivered.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc" });
  });

  it("calls HandleEmailOpenedUseCase for email.opened", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
    const createdAt = "2024-01-01T12:00:00.000Z";

    await processor.process(makeJob([{ type: "email.opened", created_at: createdAt, data: { email_id: "re_abc" } }]));

    expect(uc.opened.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc", openedAt: new Date(createdAt) });
  });

  it("calls HandleEmailClickedUseCase for email.clicked", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
    const createdAt = "2024-01-01T12:05:00.000Z";

    await processor.process(makeJob([{ type: "email.clicked", created_at: createdAt, data: { email_id: "re_abc" } }]));

    expect(uc.clicked.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc", clickedAt: new Date(createdAt) });
  });

  it("calls HandleEmailBouncedUseCase for email.bounced", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.bounced", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_abc" } }]));

    expect(uc.bounced.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc" });
  });

  it("calls HandleEmailComplainedUseCase for email.complained", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.complained", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_abc" } }]));

    expect(uc.complained.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc" });
  });

  it("calls HandleEmailFailedUseCase for email.failed", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.failed", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_abc" } }]));

    expect(uc.failed.execute).toHaveBeenCalledWith({ externalMessageId: "re_abc" });
  });

  it("calls HandleEmailReceivedUseCase for email.received", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }]));

    expect(uc.received.execute).toHaveBeenCalledWith({
      emailId: "re_in",
      fromEmail: "customer@acme.com",
      replyBody: "hello",
      replyToMessageId: null,
    });
  });

  it("passes the message id from a tagged Reply-To recipient", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
    const id = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";

    await processor.process(makeJob([{
      type: "email.received",
      created_at: "2024-01-01T00:00:00.000Z",
      data: { email_id: "re_in", from: "customer@acme.com", to: [buildReplyToAddress(INBOUND, id, SECRET)] },
    }]));

    expect(uc.received.execute).toHaveBeenCalledWith({
      emailId: "re_in",
      fromEmail: "customer@acme.com",
      replyBody: "hello",
      replyToMessageId: id,
    });
  });

  it("finds the tag in Cc (reply-all) when To holds someone else", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
    const id = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";

    await processor.process(makeJob([{
      type: "email.received",
      created_at: "2024-01-01T00:00:00.000Z",
      data: {
        email_id: "re_in",
        from: "customer@acme.com",
        to: "owner@biz.com",
        cc: [`AP <${buildReplyToAddress(INBOUND, id, SECRET)}>`],
      },
    }]));

    expect(uc.received.execute).toHaveBeenCalledWith(expect.objectContaining({ replyToMessageId: id }));
  });

  it("ignores a forged tag (id without a valid signature) and passes null", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
    const id = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";

    await processor.process(makeJob([{
      type: "email.received",
      created_at: "2024-01-01T00:00:00.000Z",
      data: { email_id: "re_in", from: "x@evil.com", to: [`replies+${id}.0000000000000000@abc123.resend.app`] },
    }]));

    expect(uc.received.execute).toHaveBeenCalledWith(expect.objectContaining({ replyToMessageId: null }));
  });

  it("parses display-name format from email.received", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "John Smith <john@acme.com>" } }]));

    expect(uc.received.execute).toHaveBeenCalledWith({
      emailId: "re_in",
      fromEmail: "john@acme.com",
      replyBody: "hello",
      replyToMessageId: null,
    });
  });

  it("fetches the body by email_id and passes it to the use case", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }]));

    expect(uc.fetcher.fetch).toHaveBeenCalledWith("re_in");
    expect(uc.received.execute).toHaveBeenCalledWith({ emailId: "re_in", fromEmail: "customer@acme.com", replyBody: "hello", replyToMessageId: null });
  });

  it("derives plain text from html when text is null", async () => {
    const uc = makeUseCases();
    uc.fetcher.fetch.mockResolvedValue({ text: null, html: "<p>we&#39;ll pay</p>" });
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }]));

    expect(uc.received.execute).toHaveBeenCalledWith(expect.objectContaining({ replyBody: "we'll pay" }));
  });

  it("rethrows when the fetch fails so the job retries, and does not process the reply", async () => {
    const uc = makeUseCases();
    uc.fetcher.fetch.mockRejectedValue(new Error("Failed to fetch received email: application_error"));
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await expect(
      processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }])),
    ).rejects.toThrow("Failed to fetch");
    expect(uc.received.execute).not.toHaveBeenCalled();
  });

  it("still processes the reply (placeholder body) when the fetched email has no body", async () => {
    const uc = makeUseCases();
    uc.fetcher.fetch.mockResolvedValue({ text: null, html: null });
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }]));

    expect(uc.received.execute).toHaveBeenCalledWith(expect.objectContaining({ replyBody: EMPTY_REPLY_PLACEHOLDER }));
  });

  it("skips email.received without email_id (cannot fetch a body)", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { from: "customer@acme.com" } }]));

    expect(uc.fetcher.fetch).not.toHaveBeenCalled();
    expect(uc.received.execute).not.toHaveBeenCalled();
  });

  describe("giving up", () => {
    function failedJob(attemptsMade: number) {
      return {
        attemptsMade,
        opts: { attempts: 9 },
        data: { payload: [{ type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } }] },
      } as unknown as Job<ResendEventsJobData>;
    }

    it("logs reply_alert_gave_up with the email id (no address) on the last attempt", () => {
      const uc = makeUseCases();
      const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
      const spy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      processor.onFailed(failedJob(9), new Error("resend down"));

      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ event: "reply_alert_gave_up", emailId: "re_in" }));
      expect(JSON.stringify(spy.mock.calls)).not.toContain("customer@acme.com");
      spy.mockRestore();
    });

    it("stays quiet while retries remain", () => {
      const uc = makeUseCases();
      const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);
      const spy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      processor.onFailed(failedJob(3), new Error("resend down"));

      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  it("still reads the old multi-event batch shape (jobs queued before deploy)", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([
      { type: "email.received", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_in", from: "customer@acme.com" } },
      { type: "email.delivered", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_1" } },
    ]));

    expect(uc.received.execute).toHaveBeenCalledTimes(1);
    expect(uc.delivered.execute).toHaveBeenCalledWith({ externalMessageId: "re_1" });
  });

  it("skips events with unknown type without throwing", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await expect(processor.process(makeJob([{ type: "email.unknown_future_type", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_abc" } }]))).resolves.not.toThrow();

    expect(uc.delivered.execute).not.toHaveBeenCalled();
    expect(uc.bounced.execute).not.toHaveBeenCalled();
  });

  it("skips events with missing data.email_id without throwing", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await expect(processor.process(makeJob([{ type: "email.delivered", created_at: "2024-01-01T00:00:00.000Z", data: {} }]))).resolves.not.toThrow();

    expect(uc.delivered.execute).not.toHaveBeenCalled();
  });

  it("processes all events in a batch", async () => {
    const uc = makeUseCases();
    const processor = new ResendEventsProcessor(uc.delivered, uc.opened, uc.clicked, uc.bounced, uc.complained, uc.failed, uc.received, config, uc.fetcher);

    await processor.process(makeJob([
      { type: "email.delivered", created_at: "2024-01-01T00:00:00.000Z", data: { email_id: "re_1" } },
      { type: "email.opened", created_at: "2024-01-01T01:00:00.000Z", data: { email_id: "re_2" } },
    ]));

    expect(uc.delivered.execute).toHaveBeenCalledWith({ externalMessageId: "re_1" });
    expect(uc.opened.execute).toHaveBeenCalledWith({ externalMessageId: "re_2", openedAt: new Date("2024-01-01T01:00:00.000Z") });
  });
});

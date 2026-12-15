import type { ConfigService } from "@nestjs/config";
import type { Env } from "../../../common/config/env.schema";
import type { MessageAlertContext, ResendEventsAlertContextRepository } from "../domain/resend-events-alert-context.repository";
import type { MessageRecord, ResendEventsMessageRepository } from "../domain/resend-events-message.repository";
import type { ResendEventsSequenceRunRepository } from "../domain/resend-events-sequence-run.repository";
import type { ResendEventsBusinessRepository } from "../domain/resend-events-business.repository";
import type { EmailService } from "../../message-send/domain/email.service";

export const mockMessage: MessageRecord = {
  id: "msg-uuid",
  businessId: "biz-uuid",
  sequenceRunId: "run-uuid",
  status: "sent",
  openedAt: null,
  clickedAt: null,
};

export const mockContext: MessageAlertContext = {
  customerId: "cust-uuid",
  customerName: "Globex Ltd",
  invoiceNumber: "INV-1042",
  amountDueCents: 123456,
  recipientEmail: "ap@globex.test",
  businessAddresses: ["sender@acme.test", "sandra@example.com"],
};

export function makeMessageRepo(
  message: MessageRecord | null = mockMessage,
): jest.Mocked<ResendEventsMessageRepository> {
  return {
    findReplyTarget: jest.fn(),
    findByExternalId: jest.fn().mockResolvedValue(message),
    updateStatus: jest.fn().mockResolvedValue(true),
    updateOpenedAt: jest.fn(),
    updateClickedAt: jest.fn(),
    findLatestSentEmailForRun: jest.fn(),
    markReplied: jest.fn(),
  };
}

export function makeRunRepo(): jest.Mocked<ResendEventsSequenceRunRepository> {
  return {
    stopRun: jest.fn().mockResolvedValue(undefined),
    stopActiveRunsForCustomer: jest.fn().mockResolvedValue(2),
    pauseRun: jest.fn().mockResolvedValue(undefined),
  };
}

export function makeBusinessRepo(
  business: { name: string; ownerEmail: string } | null = {
    name: "Acme Corp",
    ownerEmail: "sandra@example.com",
  },
): jest.Mocked<ResendEventsBusinessRepository> {
  return { findWithOwner: jest.fn().mockResolvedValue(business) };
}

export function makeEmailService(): jest.Mocked<EmailService> {
  return { send: jest.fn().mockResolvedValue({ externalMessageId: "re_alert" }) };
}

export function makeAlertContextRepo(
  context: MessageAlertContext | null = mockContext,
): jest.Mocked<ResendEventsAlertContextRepository> {
  return { findForMessage: jest.fn().mockResolvedValue(context) };
}

export function makeConfig(): ConfigService<Env, true> {
  return {
    get: jest.fn().mockReturnValue("https://app.example.test"),
  } as unknown as ConfigService<Env, true>;
}

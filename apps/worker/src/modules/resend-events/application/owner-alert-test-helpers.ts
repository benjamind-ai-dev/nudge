import type { ConfigService } from "@nestjs/config";
import type { Env } from "../../../common/config/env.schema";
import type { MessageAlertContext, ResendEventsAlertContextRepository } from "../domain/resend-events-alert-context.repository";
import type { MessageRecord, ResendEventsMessageRepository } from "../domain/resend-events-message.repository";
import type {
  DeliveryProblemOutcome,
  ResendEventsDeliveryProblemRepository,
} from "../domain/resend-events-delivery-problem.repository";
import type { ResendEventsBusinessRepository } from "../domain/resend-events-business.repository";
import type { EmailService } from "../../message-send/domain/email.service";

export const mockMessage: MessageRecord = {
  id: "msg-uuid",
  businessId: "biz-uuid",
  sequenceRunId: "run-uuid",
  status: "sent",
  isOwnerAlert: false,
  openedAt: null,
  clickedAt: null,
};

export const mockContext: MessageAlertContext = {
  customerId: "cust-uuid",
  customerName: "Globex Ltd",
  invoiceNumber: "INV-1042",
  amountDueCents: 123456,
  recipientEmail: "ap@globex.test",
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

export function makeProblemRepo(
  outcome: DeliveryProblemOutcome = { transitioned: true, customerWide: true, runsAffected: 2 },
): jest.Mocked<ResendEventsDeliveryProblemRepository> {
  return { record: jest.fn().mockResolvedValue(outcome) };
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

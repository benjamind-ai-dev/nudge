import { ConfigService } from "@nestjs/config";
import { EmailRejectedError } from "../domain/email.service";
import { ResendEmailService } from "./resend-email.service";

const mockSend = jest.fn();

jest.mock("resend", () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}));

describe("ResendEmailService", () => {
  let service: ResendEmailService;
  let configService: jest.Mocked<ConfigService>;

  beforeEach(() => {
    jest.clearAllMocks();

    configService = {
      get: jest.fn().mockReturnValue("re_test_api_key"),
    } as unknown as jest.Mocked<ConfigService>;

    service = new ResendEmailService(configService);
  });

  const emailParams = {
    from: "sender@example.com",
    to: "recipient@example.com",
    subject: "Test Subject",
    html: "<p>Test body</p>",
  };

  it("sends email and returns external message ID", async () => {
    mockSend.mockResolvedValue({
      data: { id: "resend-msg-123" },
      error: null,
    });

    const result = await service.send(emailParams);

    expect(result.externalMessageId).toBe("resend-msg-123");
    expect(mockSend).toHaveBeenCalledWith({
      from: emailParams.from,
      to: emailParams.to,
      subject: emailParams.subject,
      html: emailParams.html,
    });
  });

  it("throws when Resend returns an error", async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: { message: "Invalid API key" },
    });

    await expect(service.send(emailParams)).rejects.toThrow(
      "Resend error: Invalid API key",
    );
  });

  it("passes attachments through to Resend", async () => {
    mockSend.mockResolvedValue({ data: { id: "resend-msg-1" }, error: null });
    const content = Buffer.from("%PDF-1.4");

    await service.send({
      ...emailParams,
      attachments: [{ filename: "Invoice-1.pdf", content, contentType: "application/pdf" }],
    });

    expect(mockSend.mock.calls[0][0].attachments).toEqual([
      { filename: "Invoice-1.pdf", content, contentType: "application/pdf" },
    ]);
  });

  it("sends no attachments key when there are none", async () => {
    mockSend.mockResolvedValue({ data: { id: "resend-msg-1" }, error: null });
    await service.send({ ...emailParams, attachments: [] });
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty("attachments");
  });

  it("throws EmailRejectedError when Resend rejects the attachment", async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: { name: "invalid_attachment", message: "bad", statusCode: 422 },
    });
    await expect(service.send(emailParams)).rejects.toBeInstanceOf(EmailRejectedError);
  });

  it.each([
    ["application_error", "may hide a network failure"],
    ["validation_error", "covers bad addresses, not just attachments"],
  ])("throws a plain error (not EmailRejectedError) for %s, which %s", async (name) => {
    mockSend.mockResolvedValue({ data: null, error: { name, message: "nope", statusCode: null } });
    const err = await service.send(emailParams).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(EmailRejectedError);
  });

  it("throws when Resend returns success but no message ID", async () => {
    mockSend.mockResolvedValue({
      data: { id: undefined },
      error: null,
    });

    await expect(service.send(emailParams)).rejects.toThrow(
      "Resend returned success but no message ID",
    );
  });

  it("throws when Resend returns success with null data", async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: null,
    });

    await expect(service.send(emailParams)).rejects.toThrow(
      "Resend returned success but no message ID",
    );
  });
});

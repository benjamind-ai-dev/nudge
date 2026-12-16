export { PrismaClient } from "@prisma/client";
export * from "@prisma/client";
export { createDefaultTiersAndSequences } from "./create-defaults";
export { syncDefaultFromDefaultTier } from "./sync-default-from-default-tier";
export {
  ENTITLED_ACCOUNT_STATUSES,
  isAccountEntitled,
  entitledAccountWhere,
  entitledBusinessWhere,
} from "./entitlement";
export {
  SENDABLE_CONNECTION_STATUS,
  SENDABLE_INVOICE_PROVIDERS,
  sendableInvoiceWhere,
} from "./sendable";
export { deadAddressMessageSql } from "./dead-address";

import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query"] : [],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

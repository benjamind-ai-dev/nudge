const PROVIDER_NAMES: Record<string, string> = {
  quickbooks: "QuickBooks",
  xero: "Xero",
};

/** Where the owner fixes a customer's details (RD-10 will deep-link the customer). */
const CUSTOMERS_URLS: Record<string, string> = {
  quickbooks: "https://qbo.intuit.com/app/customers",
  xero: "https://go.xero.com/Contacts/",
};

/** "QuickBooks" / "Xero" for a provider id; unknown ids are shown as given. */
export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

/** The provider's customer list, or null for an unknown provider. */
export function providerCustomersUrl(provider: string): string | null {
  return CUSTOMERS_URLS[provider] ?? null;
}

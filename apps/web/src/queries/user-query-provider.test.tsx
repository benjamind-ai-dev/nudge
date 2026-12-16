import { act, render, screen, waitFor } from "@testing-library/react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { memo, StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/clerk-react", () => ({ useAuth: vi.fn() }));

import { useAuth } from "@clerk/clerk-react";
import { makeQueryClient, UserQueryProvider } from "./user-query-provider";

/** Clerk's userId: undefined while loading, null when signed out, else the user. */
function session(userId: string | null | undefined) {
  vi.mocked(useAuth).mockReturnValue({ userId } as unknown as ReturnType<typeof useAuth>);
}

let currentUser = "user_a";
const fetchInvoices = vi.fn(async () => `${currentUser}'s invoices`);
const clients: QueryClient[] = [];

// memo with no props: it never re-renders because its parent did.
const InvoicesPage = memo(function InvoicesPage() {
  clients.push(useQueryClient());
  const { data } = useQuery({ queryKey: ["invoices"], queryFn: fetchInvoices, staleTime: Infinity });
  return <p data-testid="page">{data ?? "loading"}</p>;
});

function App({ tick }: { tick: number }) {
  void tick; // re-renders the provider, like a Clerk session change does
  return (
    <UserQueryProvider>
      <InvoicesPage />
    </UserQueryProvider>
  );
}

const pageText = () => screen.getByTestId("page").textContent;

describe("UserQueryProvider (RD-18): one query cache per signed-in user", () => {
  beforeEach(() => {
    currentUser = "user_a";
    fetchInvoices.mockClear();
    clients.length = 0;
  });

  async function signedInAsA() {
    session("user_a");
    const view = render(<App tick={0} />);
    await waitFor(() => expect(pageText()).toBe("user_a's invoices"));
    return view;
  }

  it("a straight switch to another user never shows the old user's data, then shows the new user's", async () => {
    const { rerender } = await signedInAsA();
    currentUser = "user_b";
    session("user_b");
    rerender(<App tick={1} />);
    expect(pageText()).not.toBe("user_a's invoices"); // not even for one render
    await waitFor(() => expect(pageText()).toBe("user_b's invoices"));
    expect(clients.at(-1)).not.toBe(clients[0]);
  });

  it("signing out drops the old user's data from the screen", async () => {
    const { rerender } = await signedInAsA();
    session(null);
    rerender(<App tick={1} />);
    expect(pageText()).not.toBe("user_a's invoices");
  });

  it("a write that the old user started lands in the old cache, never the new one", async () => {
    const { rerender } = await signedInAsA();
    const clientA = clients[0];
    currentUser = "user_b";
    session("user_b");
    rerender(<App tick={1} />);
    await waitFor(() => expect(pageText()).toBe("user_b's invoices"));
    // A late onSuccess from user A's mutation writes into A's client.
    act(() => clientA.setQueryData(["invoices"], "user_a's late write"));
    expect(pageText()).toBe("user_b's invoices");
  });

  it("a normal page load mounts once: nothing cached while Clerk loaded, nothing to replace", () => {
    session(undefined);
    const { rerender } = render(
      <UserQueryProvider>
        <p data-testid="page">loading</p>
      </UserQueryProvider>,
    );
    const before = screen.getByTestId("page");
    session("user_a");
    rerender(
      <UserQueryProvider>
        <p data-testid="page">loading</p>
      </UserQueryProvider>,
    );
    expect(screen.getByTestId("page")).toBe(before);
  });

  it("data cached while Clerk was still loading never reaches the first user", async () => {
    currentUser = "nobody";
    session(undefined);
    const { rerender } = render(<App tick={0} />);
    await waitFor(() => expect(pageText()).toBe("nobody's invoices"));
    currentUser = "user_a";
    session("user_a");
    rerender(<App tick={1} />);
    expect(pageText()).not.toBe("nobody's invoices");
    await waitFor(() => expect(pageText()).toBe("user_a's invoices"));
  });

  it("a response cached or still arriving while signed out is not served to whoever signs in", async () => {
    session(null);
    const { rerender } = render(<App tick={0} />);
    const signedOutClient = clients[0];
    session("user_a");
    rerender(<App tick={1} />);
    // A late signed-out response lands in the old client, not the user's.
    act(() => signedOutClient.setQueryData(["invoices"], "signed-out 401"));
    await waitFor(() => expect(pageText()).toBe("user_a's invoices"));
    expect(clients.at(-1)).not.toBe(signedOutClient);
  });

  it("a page that mounts in the same render as sign-in still loads", async () => {
    session(null);
    const { rerender } = render(
      <UserQueryProvider>
        <p data-testid="page">sign-in form</p>
      </UserQueryProvider>,
    );
    session("user_a");
    rerender(<App tick={1} />);
    await waitFor(() => expect(pageText()).toBe("user_a's invoices"));
  });

  it("empties the old user's cache once the next user has their own", async () => {
    const { rerender } = await signedInAsA();
    const clientA = clients[0];
    session("user_b");
    rerender(<App tick={1} />);
    await waitFor(() => expect(clientA.getQueryData(["invoices"])).toBeUndefined());
  });

  it("works under StrictMode: the first load is not cancelled by the dev double-mount", async () => {
    session("user_a");
    render(
      <StrictMode>
        <App tick={0} />
      </StrictMode>,
    );
    await waitFor(() => expect(pageText()).toBe("user_a's invoices"));
  });

  it("keeps the cache when the same user comes back after a Clerk reload", async () => {
    const { rerender } = await signedInAsA();
    session(undefined);
    rerender(<App tick={1} />);
    session("user_a");
    rerender(<App tick={2} />);
    expect(pageText()).toBe("user_a's invoices");
    expect(fetchInvoices).toHaveBeenCalledTimes(1);
  });
});

describe("makeQueryClient", () => {
  it("refreshes Home's 'Needs you' after any change saved anywhere (follow-ups, sequences, …)", async () => {
    const client = makeQueryClient();
    client.setQueryData(["dashboard", "needs-you", "biz-1", 20], { total: 5 });
    client.setQueryData(["invoices"], "kept");
    await client.getMutationCache().build(client, { mutationFn: async () => "ok" }).execute(undefined);
    expect(client.getQueryState(["dashboard", "needs-you", "biz-1", 20])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["invoices"])?.isInvalidated).toBe(false);
  });
});

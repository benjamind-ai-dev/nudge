import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { ClerkProvider } from "@clerk/clerk-react";
import App from "./App";
import { UserQueryProvider } from "./queries/user-query-provider";
import "./index.css";

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!publishableKey) {
  throw new Error("Missing env var: VITE_CLERK_PUBLISHABLE_KEY");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ClerkProvider publishableKey={publishableKey}>
      {/* One query cache per signed-in user (RD-18): nothing crosses a sign-out. */}
      <UserQueryProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </UserQueryProvider>
    </ClerkProvider>
  </StrictMode>
);

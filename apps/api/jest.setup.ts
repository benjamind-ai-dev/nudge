import { readFileSync } from "fs";
import { Server } from "net";
import { resolve } from "path";

// Load root .env so integration tests that need DATABASE_URL can connect.
// Only sets variables not already present in the environment.
try {
  const env = readFileSync(resolve(__dirname, "../../.env"), "utf-8");
  for (const line of env.split("\n")) {
    const match = line.match(/^([^#\s][^=]*)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const value = match[2].trim().replace(/^["']|["']$/g, "");
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
} catch {
  // no .env file present, skip
}

// Make supertest connect over the same address family its server is bound to.
// supertest calls server.listen(0), which binds the IPv6 wildcard `::`, and then
// connects to 127.0.0.1:<port> (IPv4). On macOS that `::` bind can land on a port
// another local app (Notion, Linear, Loom, ...) already holds on 127.0.0.1, and the
// IPv4 connection then reaches that app. The result was random 404s / "socket hang up"
// in unrelated controller specs (local only: Linux refuses the second bind).
// Connecting to [::1] instead can only reach our own `::` listener.
type SupertestTest = {
  prototype: {
    serverAddress(app: Server, path: string): string;
    __ipv6Patched?: boolean;
  };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Test } = require("supertest") as { Test: SupertestTest };
if (!Test.prototype.__ipv6Patched) {
  Test.prototype.__ipv6Patched = true;
  const originalServerAddress = Test.prototype.serverAddress;
  Test.prototype.serverAddress = function (app: Server, path: string): string {
    const url = originalServerAddress.call(this, app, path);
    const addr = app.address();
    const boundToIpv6Wildcard =
      typeof addr === "object" && addr !== null && addr.family === "IPv6" && addr.address === "::";
    return boundToIpv6Wildcard ? url.replace("://127.0.0.1:", "://[::1]:") : url;
  };
}

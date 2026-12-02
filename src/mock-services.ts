/**
 * mock-services entry point (D6-A3) — `pnpm mock:dev` locally, the `mock-services` container on the
 * server (the fourth entry of the image: `node dist/mock-services.mjs`).
 *
 * It plays the systems OUTSIDE our platform (decision 012 §6–§8):
 *   - the suppliers' stock systems  → /suppliers/{code}/stock, /suppliers/{code}/orders   (built)
 *   - the card gateway              → /gateway/…  (API + admin built; hosted page D10-A3)
 *
 * No database: state is in memory, seeded on start from src/server/db/seed/stock-data.ts and reset by
 * a restart. Configuration: SUPPLIER_API_KEY, MOCK_SERVICES_PORT / _HOST, MOCK_SUPPLIER_BEHAVIOUR,
 * MOCK_DEFAULT_STOCK, PAYMENT_GATEWAY_API_KEY, PAYMENT_WEBHOOK_SECRET, MOCK_GATEWAY_PUBLIC_URL,
 * MOCK_GATEWAY_ADMIN_USER / _PASSWORD (README → Environment variables).
 */
import { assertEnv, env } from "@/env.core";
import {
  parseBehaviourConfig,
  type BehaviourConfig,
} from "@/mock-services/config";
import { adminCredentials } from "@/mock-services/gateway-api";
import { createGateway } from "@/mock-services/gateway-service";
import { createMockServer } from "@/mock-services/http";
import { createStockStore } from "@/mock-services/stock-store";
import { demoStockByExternalCode } from "@/server/db/seed/stock-data";
import { getLogger } from "@/server/logger";

const log = getLogger("mock-services");

// Refuse to start with a missing or malformed variable (like the worker).
let behaviour: BehaviourConfig;
let admin: ReturnType<typeof adminCredentials>;
try {
  assertEnv("mock-services");
  behaviour = parseBehaviourConfig(env.MOCK_SUPPLIER_BEHAVIOUR);
  admin = adminCredentials(
    env.MOCK_GATEWAY_ADMIN_USER,
    env.MOCK_GATEWAY_ADMIN_PASSWORD,
  );
} catch (err: unknown) {
  log.fatal({ err }, "invalid environment");
  process.exit(1);
}

const seed = demoStockByExternalCode();
const server = createMockServer({
  supplierApiKey: env.SUPPLIER_API_KEY,
  behaviour,
  store: createStockStore({
    seed,
    defaultQty: env.MOCK_DEFAULT_STOCK,
    behaviour,
  }),
  log,
  gateway: {
    gateway: createGateway({
      publicUrl: env.MOCK_GATEWAY_PUBLIC_URL,
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      log: getLogger("mock-gateway"),
    }),
    apiKey: env.PAYMENT_GATEWAY_API_KEY,
    admin,
  },
});

server.on("error", (err) => {
  log.fatal({ err }, "failed to start");
  process.exit(1);
});
server.listen(env.MOCK_SERVICES_PORT, env.MOCK_SERVICES_HOST, () => {
  log.info(
    {
      host: env.MOCK_SERVICES_HOST,
      port: env.MOCK_SERVICES_PORT,
      suppliers: Object.keys(seed),
      behaviour,
      gatewayPublicUrl: env.MOCK_GATEWAY_PUBLIC_URL,
      // Whether the admin page exists — never the credentials.
      gatewayAdmin: admin ? "open" : "closed",
    },
    "started",
  );
});

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "finishing open requests");
  // Stop accepting, let running requests finish, drop idle keep-alive connections.
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  // A client that never finishes must not keep the container alive (Docker kills after 10 s anyway).
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

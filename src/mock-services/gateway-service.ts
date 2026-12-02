/**
 * The mock card gateway's operations (decision 012 §6): payments in memory, test cards, the signed callback with
 * retries, the admin replay. State is lost on restart, like the stock API's.
 *
 * D10-B3a: the final signature with a STUB, so the hosted card page (D10-A3) can be written now — `getPayment`
 * finds nothing, `replayLastCallback` has nothing to replay, the rest throws "not implemented". The real gateway
 * arrives with D10-B3b.
 */
import type { Logger } from "@/server/logger";
import type { Gateway } from "./gateway-types";

export type GatewayOptions = {
  /** The gateway's public base URL as the buyer's browser reaches it; `hostedUrl` = this + `/gateway/pay/{id}`. */
  publicUrl: string;
  /** Signs every event (PAYMENT_WEBHOOK_SECRET, shared with our platform's callback route). */
  webhookSecret: string;
  log: Logger;
  /** Waits between delivery attempts of one event; the default is 0 s, 5 s, 30 s (three attempts). Tests pass short ones. */
  retryDelaysMs?: readonly number[];
  /** Injected for tests; the global `fetch` by default. */
  fetch?: typeof fetch;
};

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D10-B3b)`);

export function createGateway(options: GatewayOptions): Gateway {
  void options;
  return {
    createPayment() {
      throw notImplemented("createPayment");
    },
    getPayment() {
      return undefined;
    },
    payWithCard() {
      throw notImplemented("payWithCard");
    },
    async replayLastCallback() {
      return { outcome: "nothing_to_replay" };
    },
  };
}

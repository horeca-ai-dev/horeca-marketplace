/**
 * Run options both entry points share (cli.ts, sku-images-cli.ts), so the politeness rules cannot drift apart.
 */

/** Time between request starts per host. It can be raised with --delay-ms, never lowered. */
export const MIN_DELAY_MS = 3000;

/** An honest User-Agent needs a way to reach us: an e-mail address or an https URL, given per run. */
export function isContact(value: string): boolean {
  return /^[\w.+-]+@[\w-]+(\.[\w-]+)+$|^https:\/\/[^\s()]+$/.test(value);
}

/**
 * robots.txt (RFC 9309) — the parts a small, polite crawler needs:
 *   - groups by `User-agent` (several groups for one agent are merged)
 *   - `Allow` / `Disallow` with `*` and `$`; the LONGEST matching pattern wins, `Allow` wins a tie
 *   - our own group if there is one, otherwise the `*` group; no group → everything is allowed
 *   - `Crawl-delay` (not in the RFC, but sites use it): we never go faster than it asks
 * Other lines (`Sitemap`, `Content-Signal`, …) are ignored and do not end a group.
 *
 * Not handled: percent-encoding normalisation (`%7E` vs `~`). Our listing URLs are plain ASCII paths.
 */

type Rule = { allow: boolean; pattern: string };
type Group = { rules: Rule[]; crawlDelaySeconds: number | null };

export type Robots = {
  /** `pathAndQuery` is `/path?query`, as in the request line. */
  isAllowed(pathAndQuery: string): boolean;
  crawlDelaySeconds: number | null;
};

export const ALLOW_ALL: Robots = {
  isAllowed: () => true,
  crawlDelaySeconds: null,
};

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** `productToken` is the name our User-Agent starts with, e.g. `horeca-student-scraper`. */
export function parseRobots(text: string, productToken: string): Robots {
  const groups = new Map<string, Group>();
  let current: Group[] = [];
  let collectingAgents = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!collectingAgents) current = [];
      collectingAgents = true;
      const agent = value.toLowerCase();
      let group = groups.get(agent);
      if (!group) {
        group = { rules: [], crawlDelaySeconds: null };
        groups.set(agent, group);
      }
      current.push(group);
    } else if (field === "allow" || field === "disallow") {
      collectingAgents = false;
      // An empty Disallow means "nothing is disallowed"; an empty Allow says nothing.
      if (value === "") continue;
      for (const group of current) {
        group.rules.push({ allow: field === "allow", pattern: value });
      }
    } else if (field === "crawl-delay") {
      collectingAgents = false;
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        for (const group of current) group.crawlDelaySeconds = seconds;
      }
    }
  }

  const group = groups.get(productToken.toLowerCase()) ?? groups.get("*");
  if (!group) return ALLOW_ALL;

  const rules = group.rules.map((rule) => ({
    ...rule,
    regExp: patternToRegExp(rule.pattern),
  }));

  return {
    crawlDelaySeconds: group.crawlDelaySeconds,
    isAllowed(pathAndQuery) {
      let best: { allow: boolean; length: number } | null = null;
      for (const rule of rules) {
        if (!rule.regExp.test(pathAndQuery)) continue;
        const length = rule.pattern.length;
        if (
          !best ||
          length > best.length ||
          (length === best.length && rule.allow)
        ) {
          best = { allow: rule.allow, length };
        }
      }
      return best ? best.allow : true;
    },
  };
}

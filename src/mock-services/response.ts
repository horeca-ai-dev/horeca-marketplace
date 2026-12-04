/** What a handler returns; src/mock-services/http.ts writes it to the socket. */
export type ApiResponse = {
  status: number;
  /** JSON responses: any value (serialised by http.ts); `text/html`: the page as a string, sent as is. */
  body: unknown;
  contentType: "application/json" | "application/problem+json" | "text/html";
  headers?: Record<string, string>;
};

export function json(status: number, body: unknown): ApiResponse {
  return { status, body, contentType: "application/json" };
}

/**
 * An HTML page (the gateway's hosted card page and admin page, D10-A3 / D10-B3b). The caller escapes every value it
 * puts into `page`. No framing by other sites, no inline scripts from elsewhere, and never cached.
 */
export function html(
  status: number,
  page: string,
  headers?: Record<string, string>,
): ApiResponse {
  return {
    status,
    body: page,
    contentType: "text/html",
    headers: {
      "Content-Security-Policy":
        // No form-action: Chrome applies it to the redirect after the card form, which goes to our platform's
        // return URL — another origin locally (:4010 → :3000).
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      ...headers,
    },
  };
}

/** RFC 9457 problem details, like our own route handlers. */
export function problem(
  status: number,
  title: string,
  detail?: string,
  extra?: {
    errors?: unknown;
    /** A machine-readable cause for the caller to branch on (the gateway's refund 409s). */
    reason?: string;
    headers?: Record<string, string>;
  },
): ApiResponse {
  return {
    status,
    contentType: "application/problem+json",
    headers: extra?.headers,
    body: {
      type: "about:blank",
      title,
      status,
      ...(detail === undefined ? {} : { detail }),
      ...(extra?.errors === undefined ? {} : { errors: extra.errors }),
      ...(extra?.reason === undefined ? {} : { reason: extra.reason }),
    },
  };
}

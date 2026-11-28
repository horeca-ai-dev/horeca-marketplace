import { describe, expect, it } from "vitest";
import { BodyTooLarge, readBodyLimited } from "./read-body-limited";

const post = (body: BodyInit | null, headers: HeadersInit = {}) =>
  new Request("http://localhost/upload", { method: "POST", body, headers });

/** A body that is sent as chunks with no Content-Length, like a chunked upload. */
function streamOf(chunks: Uint8Array[]) {
  let cancelled = false;
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[i];
      i += 1;
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, wasCancelled: () => cancelled, pulled: () => i };
}

describe("readBodyLimited", () => {
  it("returns the whole body when it fits", async () => {
    const body = await readBodyLimited(post("hello world"), 100);
    expect(body.toString()).toBe("hello world");
  });

  it("accepts a body of exactly the limit", async () => {
    const body = await readBodyLimited(post("x".repeat(100)), 100);
    expect(body.length).toBe(100);
  });

  it("returns an empty buffer for a request without a body", async () => {
    const body = await readBodyLimited(
      new Request("http://localhost/upload", { method: "POST" }),
      100,
    );
    expect(body.length).toBe(0);
  });

  it("refuses a declared Content-Length over the limit without reading", async () => {
    const request = post("small", { "content-length": "101" });
    await expect(readBodyLimited(request, 100)).rejects.toBeInstanceOf(
      BodyTooLarge,
    );
  });

  it("stops a body without a Content-Length as soon as it passes the limit", async () => {
    const chunk = new Uint8Array(40);
    const { stream, wasCancelled, pulled } = streamOf(
      Array.from({ length: 50 }, () => chunk),
    );
    const request = new Request("http://localhost/upload", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);

    await expect(readBodyLimited(request, 100)).rejects.toBeInstanceOf(
      BodyTooLarge,
    );
    expect(wasCancelled()).toBe(true);
    expect(pulled()).toBeLessThan(10); // far from reading all 50 chunks (2 000 bytes)
  });
});

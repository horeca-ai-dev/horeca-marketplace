/** Test helpers: a clock that never waits and a fetch that never touches the network. */
import type { FetchLike } from "./client";
import type { Clock } from "./rate-limit";

export type FakeClock = Clock & {
  advance(ms: number): void;
  /** Every sleep that was asked for, in order. */
  sleeps: number[];
};

export function fakeClock(): FakeClock {
  let time = 0;
  const sleeps: number[] = [];
  return {
    now: () => time,
    sleep: (ms) => {
      sleeps.push(ms);
      time += ms;
      return Promise.resolve();
    },
    advance: (ms) => {
      time += ms;
    },
    sleeps,
  };
}

export type FakeResponse = {
  status?: number;
  body?: string;
  /** Binary body (an image); `body` is used when this is not given. */
  bytes?: Uint8Array;
  headers?: Record<string, string>;
  finalUrl?: string;
};

export type FakeFetch = FetchLike & {
  /** Every request, in order, with the fake clock's time when it started. */
  calls: {
    url: string;
    at: number;
    userAgent: string;
    accept: string;
    redirect: string;
  }[];
};

/** `pages` maps a URL to its response, or to an Error to throw; an unknown URL answers 404. */
export function fakeFetch(
  clock: Clock,
  pages: Record<string, FakeResponse | Error>,
): FakeFetch {
  const calls: FakeFetch["calls"] = [];
  const fetchLike: FetchLike = (url, init) => {
    calls.push({
      url,
      at: clock.now(),
      userAgent: init.headers["User-Agent"] ?? "",
      accept: init.headers.Accept ?? "",
      redirect: init.redirect,
    });
    const page = pages[url];
    if (page instanceof Error) return Promise.reject(page);
    const bytes = page?.bytes ?? new TextEncoder().encode(page?.body ?? "");
    const headers = new Headers(page?.headers);
    return Promise.resolve({
      status: page ? (page.status ?? 200) : 404,
      url: page?.finalUrl ?? url,
      headers,
      text: () => Promise.resolve(page?.body ?? ""),
      arrayBuffer: () =>
        Promise.resolve(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer,
        ),
    });
  };
  return Object.assign(fetchLike, { calls });
}

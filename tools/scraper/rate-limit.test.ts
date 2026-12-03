import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";
import { fakeClock } from "./testing";

describe("createRateLimiter", () => {
  it("lets the first request through and spaces the next ones", async () => {
    const clock = fakeClock();
    const limiter = createRateLimiter(clock);
    const starts: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      await limiter.wait("shop.example", 3000);
      starts.push(clock.now());
    }
    expect(starts).toEqual([0, 3000, 6000]);
  });

  it("waits only for the time that is still missing", async () => {
    const clock = fakeClock();
    const limiter = createRateLimiter(clock);
    await limiter.wait("shop.example", 3000);
    clock.advance(2000); // e.g. the request itself took 2 s
    await limiter.wait("shop.example", 3000);
    expect(clock.sleeps).toEqual([1000]);
    clock.advance(5000);
    await limiter.wait("shop.example", 3000);
    expect(clock.sleeps).toEqual([1000]);
  });

  it("keeps the spacing when callers do not wait for each other", async () => {
    const clock = fakeClock();
    const limiter = createRateLimiter(clock);
    const starts: number[] = [];
    await Promise.all(
      [1, 2, 3].map(() =>
        limiter.wait("shop.example", 3000).then(() => starts.push(clock.now())),
      ),
    );
    expect(starts).toEqual([0, 3000, 6000]);
  });

  it("tracks hosts separately", async () => {
    const clock = fakeClock();
    const limiter = createRateLimiter(clock);
    await limiter.wait("a.example", 3000);
    await limiter.wait("b.example", 3000);
    expect(clock.sleeps).toEqual([]);
  });
});

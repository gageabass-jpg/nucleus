import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandQueue, type QueuedCommand, type QueueState } from "./piRemote";

const up: QueuedCommand = { command: "vol_up", label: "Volume up" };
const scene = (s: string): QueuedCommand => ({ command: "scene", label: s, args: { scene: s } });

describe("createCommandQueue", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const setup = (fail = false) => {
    const sent: string[] = [];
    let state: QueueState = { waiting: 0, sent: null, error: null };
    const q = createCommandQueue(async (c) => {
      if (fail) throw new Error("no");
      sent.push(c.label);
    }, (s) => { state = s; }, 3500);
    return { q, sent, state: () => state };
  };

  it("sends the first press at once and spaces the rest, so none is overwritten", async () => {
    const { q, sent, state } = setup();
    q.push(up); q.push(up); q.push(up);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    expect(state().waiting).toBe(2);
    await vi.advanceTimersByTimeAsync(3400);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3500);
    expect(sent).toHaveLength(3);
    expect(state().waiting).toBe(0);
  });

  it("keeps the gap after the queue has emptied", async () => {
    const { q, sent } = setup();
    q.push(up);
    await vi.advanceTimersByTimeAsync(1000);
    q.push(up);
    await vi.advanceTimersByTimeAsync(2400);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toHaveLength(2);
  });

  it("keeps only the newest waiting scene", async () => {
    const { q, sent } = setup();
    q.push(up); q.push(scene("calendar")); q.push(scene("photos"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual(["Volume up", "photos"]);
  });

  it("drops what was waiting when a send fails", async () => {
    const { q, state } = setup(true);
    q.push(up); q.push(up);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toEqual({ waiting: 0, sent: null, error: "no" });
  });

  it("sends nothing after stop", async () => {
    const { q, sent } = setup();
    q.push(up); q.push(up);
    await vi.advanceTimersByTimeAsync(0);
    q.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
  });
});

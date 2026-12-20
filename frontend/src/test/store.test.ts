import { beforeEach, describe, expect, it } from "vitest";
import { usePlayback } from "../store";

describe("timeline playback store", () => {
  beforeEach(() => usePlayback.getState().setSteps(10));
  it("plays, advances by speed and stops at the end", () => {
    const s = usePlayback.getState();
    s.play();
    s.advance(2);
    expect(usePlayback.getState().frame).toBe(2);
    usePlayback.getState().setSpeed(4);
    usePlayback.getState().advance(1);
    expect(usePlayback.getState().frame).toBe(6);
    usePlayback.getState().advance(10);
    expect(usePlayback.getState().frame).toBe(9);
    expect(usePlayback.getState().playing).toBe(false);
  });
  it("pauses, steps and resets within bounds", () => {
    const s = usePlayback.getState();
    s.step(-1);
    expect(usePlayback.getState().frame).toBe(0);
    s.step(3);
    expect(usePlayback.getState().frame).toBe(3);
    s.play(); s.pause();
    usePlayback.getState().advance(5);
    expect(usePlayback.getState().frame).toBe(3);
    s.setFrame(99);
    expect(usePlayback.getState().frame).toBe(9);
    s.reset();
    expect(usePlayback.getState().frame).toBe(0);
  });
  it("replays from the start when play is pressed at the end", () => {
    usePlayback.getState().setFrame(9);
    usePlayback.getState().play();
    expect(usePlayback.getState().frame).toBe(0);
  });
  it("selecting a segment bumps the focus request", () => {
    const n = usePlayback.getState().focusNonce;
    usePlayback.getState().select("S04");
    expect(usePlayback.getState().selected).toBe("S04");
    expect(usePlayback.getState().focusNonce).toBe(n + 1);
  });
});

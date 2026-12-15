import { StrictMode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { AudioPreview } from "./AudioPreview";

async function mouse(type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) {
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
}

describe("AudioPreview", () => {
  it("cancels the metadata request when an audio chip closes", async () => {
    const session = cdp();
    const paused = vi.fn<(event: { networkId?: string }) => void>();
    const failed = vi.fn();
    session.on("Fetch.requestPaused", paused);
    session.on("Network.loadingFailed", failed);
    await session.send("Network.enable");
    try {
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "*/pending-audio.mp3" }] });
      await using screen = await render(
        <StrictMode>
          <AudioPreview src="/pending-audio.mp3" name="pending-audio.mp3" compact />
        </StrictMode>,
      );
      await vi.waitFor(() => expect(paused).toHaveBeenCalledTimes(1));
      const requestId = paused.mock.calls[0]![0].networkId;
      expect(requestId).toBeDefined();
      await screen.unmount();
      await vi.waitFor(() =>
        expect(failed).toHaveBeenCalledWith(expect.objectContaining({ requestId, canceled: true })),
      );
    } finally {
      session.off("Fetch.requestPaused", paused);
      session.off("Network.loadingFailed", failed);
      await session.send("Fetch.disable");
      await session.send("Network.disable");
    }
  });

  it("seeks when the chip is dragged and keeps plain clicks", async () => {
    const onOpen = vi.fn();
    await using screen = await render(
      <div style={{ padding: 40, width: 400 }}>
        <AudioPreview compact src="data:audio/webm;base64," name="clip.webm" onOpen={onOpen} />
      </div>,
    );
    const audio = screen.container.querySelector("audio")!;
    vi.spyOn(audio, "duration", "get").mockReturnValue(10);
    let time = 0;
    vi.spyOn(audio, "currentTime", "get").mockImplementation(() => time);
    vi.spyOn(audio, "currentTime", "set").mockImplementation((value: number) => {
      time = value;
    });
    await act(() => audio.dispatchEvent(new Event("loadedmetadata")));

    const chip = screen.container.querySelector<HTMLElement>("[data-slot=context-chip]")!;
    const rect = chip.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    const name = screen.container
      .querySelector('[aria-label="Preview clip.webm"]')!
      .getBoundingClientRect();

    await mouse("mousePressed", name.left + 5, y);
    await mouse("mouseReleased", name.left + 5, y);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(time).toBe(0);

    await mouse("mousePressed", name.left + 5, y);
    await mouse("mouseMoved", rect.left + rect.width * 0.3, y);
    await mouse("mouseMoved", rect.left + rect.width * 0.75, y);
    await mouse("mouseMoved", rect.right + 200, y);
    expect(time).toBe(10);
    await mouse("mouseMoved", rect.left + rect.width * 0.5, y);
    await mouse("mouseReleased", rect.left + rect.width * 0.5, y);
    // The time label widens the chip once seeking starts, so seek from its live width.
    const live = chip.getBoundingClientRect();
    const pointer = rect.left + rect.width * 0.5;
    expect(time).toBeCloseTo(((pointer - live.left) / live.width) * 10, 2);
    const fill = chip.querySelector<HTMLElement>("span[aria-hidden]")!;
    expect(Number.parseFloat(fill.style.width)).toBeCloseTo(time * 10, 2);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(document.getSelection()?.toString()).toBe("");
    expect(screen.container.textContent).toMatch(/0:0\d \/ 0:10/);

    await mouse("mousePressed", name.left + 5, y);
    await mouse("mouseReleased", name.left + 5, y);
    expect(onOpen).toHaveBeenCalledTimes(2);

    const slider = screen.getByRole("slider", { name: "Audio playback position" });
    slider.element().focus();
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        slider.element(),
        "8",
      );
      slider.element().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(time).toBe(8);
  });
});

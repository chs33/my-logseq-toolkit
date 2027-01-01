import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGraphView } from "./graphView";
import { registerGraphDock } from "./graphDock";

vi.mock("./graphDock", () => ({ registerGraphDock: vi.fn() }));
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("graph startup", () => {
  it.each([
    { iir: true, effect: false },
    { iir: true, effect: true },
    { iir: false }
  ])("uses the independent dock with installation flags %j", async (baseInfo) => {
    vi.stubGlobal("logseq", {
      baseInfo,
      get Experiments() { throw new Error("Host access must not be required"); }
    });
    const dock = { mode: "dock" as const, open: vi.fn(), toggle: vi.fn(), dispose: vi.fn() };
    vi.mocked(registerGraphDock).mockReturnValue(dock);
    expect(await registerGraphView()).toBe(dock);
  });
});

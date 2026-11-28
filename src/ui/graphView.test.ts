import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerGraphView } from "./graphView";
import { registerGraphSidebar } from "./sidebar";
import { registerGraphWindow } from "./graphWindow";

vi.mock("./sidebar", () => ({ registerGraphSidebar: vi.fn() }));
vi.mock("./graphWindow", () => ({ registerGraphWindow: vi.fn() }));

const graphWindow = { mode: "window" as const, open: vi.fn(), toggle: vi.fn(), dispose: vi.fn() };
const sidebar = { mode: "sidebar" as const, open: vi.fn(), toggle: vi.fn(), dispose: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(registerGraphSidebar).mockResolvedValue(sidebar);
  vi.mocked(registerGraphWindow).mockReturnValue(graphWindow);
});
afterEach(() => vi.unstubAllGlobals());

describe("graph startup after GitHub installation", () => {
  it("opens a usable graph window without touching host APIs when Effect is unchecked", async () => {
    vi.stubGlobal("logseq", {
      baseInfo: { iir: true, effect: false },
      get Experiments() { throw new DOMException("Blocked a frame with a different origin", "SecurityError"); }
    });

    expect(await registerGraphView()).toBe(graphWindow);
    expect(registerGraphSidebar).not.toHaveBeenCalled();
  });

  it("keeps the native sidebar for an installed plugin with Effect enabled", async () => {
    vi.stubGlobal("logseq", { baseInfo: { iir: true, effect: true } });

    expect(await registerGraphView()).toBe(sidebar);
    expect(registerGraphWindow).not.toHaveBeenCalled();
  });

  it("keeps unpacked development plugins on the native sidebar", async () => {
    vi.stubGlobal("logseq", { baseInfo: { iir: false } });

    expect(await registerGraphView()).toBe(sidebar);
    expect(registerGraphWindow).not.toHaveBeenCalled();
  });

  it("still starts when sidebar registration fails instead of preventing all commands", async () => {
    vi.stubGlobal("logseq", { baseInfo: { iir: true, effect: true } });
    const failure = new DOMException("Blocked a frame with a different origin", "SecurityError");
    vi.mocked(registerGraphSidebar).mockRejectedValue(failure);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await registerGraphView()).toBe(graphWindow);
      expect(warning).toHaveBeenCalledWith(expect.any(String), failure);
    } finally {
      warning.mockRestore();
    }
  });
});

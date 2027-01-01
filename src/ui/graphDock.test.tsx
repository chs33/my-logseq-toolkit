import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGraphDock } from "./graphDock";

vi.mock("react-dom/client", () => ({ createRoot: vi.fn() }));
vi.mock("./App", () => ({ App: () => null }));
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

class ElementStub extends EventTarget {
  style = { cssText: "", margin: "8px" };
  attrs = new Map<string, string>();
  classList = { add: vi.fn(), remove: vi.fn() };
  captured = new Set<number>();
  focus = vi.fn();
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
  fire(type: string, props: Record<string, unknown> = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    this.dispatchEvent(event);
    return event;
  }
}

function setup(savedWidth?: unknown) {
  const nodes: ElementStub[] = [];
  const shadow = { replaceChildren: vi.fn() };
  const container = Object.assign(new ElementStub(), { shadowRoot: shadow });
  const doc = Object.assign(new ElementStub(), {
    body: new ElementStub(),
    getElementById: () => container,
    createElement: () => { const element = new ElementStub(); nodes.push(element); return element; }
  });
  const root = { render: vi.fn(), unmount: vi.fn() };
  vi.mocked(createRoot).mockReturnValue(root);
  const sdk = {
    baseInfo: { id: "my-logseq-toolkit", iir: true, effect: false },
    settings: { localGraphWidth: savedWidth },
    isMainUIVisible: false,
    provideStyle: vi.fn(), setMainUIAttrs: vi.fn(), updateSettings: vi.fn(),
    showMainUI: vi.fn(() => { sdk.isMainUIVisible = true; }),
    hideMainUI: vi.fn(() => { sdk.isMainUIVisible = false; }),
    get Experiments() { throw new Error("Isolated plugin"); }
  };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", { innerWidth: 600 });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("logseq", sdk);
  const dock = registerGraphDock();
  return { dock, sdk, doc, container, shadow, root, handle: nodes[1],
    css: () => sdk.provideStyle.mock.calls.at(-1)![0].style as string };
}

describe("independent graph dock", () => {
  it("reserves space only while its own plugin frame is visible, and restores on disposal", () => {
    const view = setup();
    expect(view.css()).toContain('body:has(.lsp-iframe-sandbox-container[data-pid="my-logseq-toolkit"].visible) #app-container-wrapper');
    expect(view.css()).toContain("margin-right: 50vw");
    expect(view.css()).toContain("width: 50vw !important");
    expect(view.sdk.setMainUIAttrs).toHaveBeenCalledWith({ draggable: false, resizable: false });
    view.dock.open();
    expect(view.sdk.isMainUIVisible).toBe(true);
    view.dock.toggle();
    expect(view.sdk.isMainUIVisible).toBe(false);
    view.dock.toggle();
    expect(view.sdk.isMainUIVisible).toBe(true);
    view.doc.fire("keydown", { key: "Escape" });
    expect(view.sdk.isMainUIVisible).toBe(false);
    view.dock.dispose();
    expect(view.css()).toBe("");
    expect(view.root.unmount).toHaveBeenCalledOnce();
    expect(view.shadow.replaceChildren).toHaveBeenLastCalledWith();
    expect(view.doc.body.style.margin).toBe("8px");
    expect(view.container.style.cssText).toBe("");
    view.sdk.hideMainUI.mockClear();
    view.doc.fire("keydown", { key: "Escape" });
    expect(view.sdk.hideMainUI).not.toHaveBeenCalled();
  });

  it("resizes using stable screen coordinates, ignores other pointers, and saves on release", () => {
    const view = setup();
    view.handle.fire("pointerdown", { pointerId: 1, button: 0, screenX: 600 });
    view.handle.fire("pointermove", { pointerId: 2, screenX: 480 });
    expect(view.handle.attrs.get("aria-valuenow")).toBe("50");
    view.handle.fire("pointermove", { pointerId: 1, screenX: 480 });
    expect(view.css()).toContain("margin-right: 60vw");
    expect(view.sdk.updateSettings).not.toHaveBeenCalled();
    view.handle.fire("pointerup", { pointerId: 1 });
    expect(view.sdk.updateSettings).toHaveBeenLastCalledWith({ localGraphWidth: 60 });
    expect(view.handle.captured.size).toBe(0);
    view.dock.dispose();
  });

  it("cancels interrupted drags and supports bounded keyboard resizing and reset", () => {
    const view = setup();
    view.handle.fire("pointerdown", { pointerId: 1, button: 0, screenX: 600 });
    view.handle.fire("pointermove", { pointerId: 1, screenX: -1000 });
    expect(view.handle.attrs.get("aria-valuenow")).toBe("70");
    view.handle.fire("pointercancel", { pointerId: 1 });
    expect(view.handle.attrs.get("aria-valuenow")).toBe("50");
    expect(view.sdk.updateSettings).not.toHaveBeenCalled();
    expect(view.handle.fire("keydown", { key: "ArrowLeft" }).defaultPrevented).toBe(true);
    expect(view.sdk.updateSettings).toHaveBeenLastCalledWith({ localGraphWidth: 52 });
    view.handle.fire("keydown", { key: "Home" });
    view.handle.fire("keydown", { key: "ArrowRight" });
    expect(view.sdk.updateSettings).toHaveBeenLastCalledWith({ localGraphWidth: 25 });
    view.handle.fire("keydown", { key: "End" });
    view.handle.fire("keydown", { key: "ArrowLeft" });
    expect(view.sdk.updateSettings).toHaveBeenLastCalledWith({ localGraphWidth: 70 });
    view.handle.fire("dblclick");
    expect(view.sdk.updateSettings).toHaveBeenLastCalledWith({ localGraphWidth: 50 });
    view.dock.dispose();
  });

  it.each([[63, 63], [100, 70], [0, 25], [NaN, 50], ["bad", 50]])(
    "validates saved width %s as %s", (saved, expected) => {
      const view = setup(saved);
      expect(view.handle.attrs.get("aria-valuenow")).toBe(String(expected));
      view.dock.dispose();
    }
  );
});

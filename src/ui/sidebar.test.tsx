import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGraphSidebar } from "./sidebar";

vi.mock("react-dom/client", () => ({ createRoot: vi.fn() }));
vi.mock("./App", () => ({ App: () => null }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function setup() {
  let cleanup: (() => void) | undefined;
  let render: () => ReactElement;
  let sidebarVisible = true;
  const root = { render: vi.fn(), unmount: vi.fn() };
  vi.mocked(createRoot).mockReturnValue(root);
  const closeButton = { click: vi.fn(() => cleanup?.()) };
  const moreButton = { click: vi.fn() };
  const actions = {
    length: 2,
    item: vi.fn((index: number): typeof closeButton | null => [moreButton, closeButton][index] ?? null)
  };
  const card = { querySelectorAll: vi.fn(() => actions) };
  const shadow = { replaceChildren: vi.fn() };
  const container = {
    shadowRoot: shadow,
    ownerDocument: { createElement: vi.fn(() => ({})) },
    closest: vi.fn(() => card)
  };
  const openInRightSidebar = vi.fn();
  const setRightSidebarVisible = vi.fn();
  const showMsg = vi.fn();
  vi.stubGlobal("logseq", {
    Experiments: {
      React: {
        createElement,
        useRef: () => ({ current: container }),
        useEffect: (effect: () => () => void) => { cleanup = effect(); }
      },
      registerSidebarRenderer: vi.fn((_key, options) => { render = options.render; })
    },
    App: {
      getStateFromStore: vi.fn(async () => sidebarVisible),
      setRightSidebarVisible
    },
    Editor: { openInRightSidebar },
    UI: { showMsg }
  });
  const sidebar = await registerGraphSidebar();
  return {
    sidebar, root, closeButton, moreButton, actions, container, card,
    openInRightSidebar, setRightSidebarVisible, showMsg,
    setSidebarVisible(value: boolean) { sidebarVisible = value; },
    mount() { (render().type as () => unknown)(); }
  };
}

describe("local graph sidebar toggle", () => {
  it("closes the graph card through its native control, then reopens it on the next shortcut", async () => {
    const view = await setup();
    await view.sidebar.toggle();
    expect(view.openInRightSidebar).toHaveBeenCalledExactlyOnceWith("_sidebar.db-local-graph");
    view.mount();

    await view.sidebar.toggle();
    expect(view.container.closest).toHaveBeenCalledWith(".sidebar-item");
    expect(view.card.querySelectorAll).toHaveBeenCalledWith(".sidebar-item-header .item-actions button");
    expect(view.closeButton.click).toHaveBeenCalledOnce();
    expect(view.root.unmount).toHaveBeenCalledOnce();
    expect(view.moreButton.click).not.toHaveBeenCalled();
    expect(view.setRightSidebarVisible).not.toHaveBeenCalled();

    await view.sidebar.toggle();
    expect(view.openInRightSidebar).toHaveBeenCalledTimes(2);
    view.sidebar.dispose();
    expect(view.root.unmount).toHaveBeenCalledOnce();
  });

  it("shows an existing graph when the sidebar is hidden", async () => {
    const view = await setup();
    view.mount();
    view.setSidebarVisible(false);

    await view.sidebar.toggle();
    expect(view.openInRightSidebar).toHaveBeenCalledExactlyOnceWith("_sidebar.db-local-graph");
    expect(view.closeButton.click).not.toHaveBeenCalled();
    view.sidebar.dispose();
  });

  it("keeps other sidebar cards visible if the native Close control is unavailable", async () => {
    const view = await setup();
    view.mount();
    view.actions.item.mockReturnValue(null);

    await view.sidebar.toggle();
    expect(view.setRightSidebarVisible).not.toHaveBeenCalled();
    expect(view.moreButton.click).not.toHaveBeenCalled();
    expect(view.showMsg).toHaveBeenCalledWith(expect.stringContaining("Close button"), "warning");
    view.sidebar.dispose();
  });
});

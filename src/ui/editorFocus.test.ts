import { afterEach, describe, expect, it, vi } from "vitest";
import { registerEditorFocus } from "./editorFocus";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function block(top: number, height = 24, id = "note", containerId = "3") {
  return {
    tagName: "DIV", isConnected: true,
    getAttribute: (key: string) => key === "blockid" ? id : containerId,
    closest: () => null,
    getBoundingClientRect: () => ({ top, bottom: top + height, height, width: 300 }),
    dispatchEvent: vi.fn(),
    scrollIntoView: vi.fn()
  };
}

function setup(isolated = false) {
  vi.useFakeTimers();
  vi.stubGlobal("PointerEvent", Event);
  const input = {
    id: "edit-block-note", tagName: "TEXTAREA", value: "Sidebar",
    focus: vi.fn(), setSelectionRange: vi.fn(),
    matches: vi.fn((selector: string) => selector.includes("#right-sidebar-container")),
    closest: () => ({ getAttribute: () => "3" }),
    selectionStart: 1, selectionEnd: 6, selectionDirection: "backward"
  };
  const note = block(100);
  const sidebar = {
    getBoundingClientRect: () => ({ top: 0, bottom: 500 }),
    querySelector: vi.fn((): typeof input | null => null),
    querySelectorAll: vi.fn(() => [note])
  };
  note.dispatchEvent.mockImplementation(() => {
    setTimeout(() => sidebar.querySelector.mockReturnValue(input), 30);
  });
  const mainInput = {
    ...input, id: "edit-block-main", value: "Main note", focus: vi.fn(), setSelectionRange: vi.fn(),
    matches: vi.fn((selector: string) => selector.includes("#main-content-container")),
    closest: () => ({ getAttribute: () => "1" }),
    selectionStart: 2, selectionEnd: 5, selectionDirection: "backward"
  };
  const mainNote = block(800, 24, "main", "1");
  const first = block(10, 24, "first", "1");
  const main = {
    getBoundingClientRect: sidebar.getBoundingClientRect,
    querySelector: vi.fn((): typeof mainInput | null => null),
    querySelectorAll: vi.fn(() => [first, mainNote])
  };
  mainNote.dispatchEvent.mockImplementation(() => main.querySelector.mockReturnValue(mainInput));
  const host = Object.assign(new EventTarget(), {
    activeElement: null as typeof mainInput | null,
    location: { href: "lsp://logseq.com/#/page/current" },
    getElementById: vi.fn((id: string): object | null => id === "right-sidebar-container" ? sidebar :
      id === "main-content-container" ? main : null)
  });
  vi.stubGlobal("window", { parent: { get document() {
    if (isolated) throw new Error("Access denied");
    return host;
  } } });
  const unregister = vi.fn();
  const offGraph = vi.fn();
  const registerCommandPalette = vi.fn((_options: unknown, _run: () => Promise<void>) => unregister);
  const sdk = {
    App: { registerCommandPalette, setRightSidebarVisible: vi.fn(), onCurrentGraphChanged: vi.fn((_cb: () => void) => offGraph) },
    Editor: { exitEditingMode: vi.fn() },
    UI: { showMsg: vi.fn() }
  };
  vi.stubGlobal("logseq", sdk);
  const dispose = registerEditorFocus();
  const [[options, run], [mainOptions, returnToMain]] = registerCommandPalette.mock.calls;
  return { sdk, host, sidebar, note, input, options, run, dispose, unregister, offGraph,
    main, mainNote, mainInput, first, mainOptions, returnToMain };
}

describe("editor focus commands", () => {
  it("registers independent rebindable commands and cancels pending work on unload", async () => {
    const { options, mainOptions, sidebar, run, dispose, unregister, note, sdk, offGraph } = setup();
    expect(options).toEqual({
      key: "focus-right-sidebar", label: "Toolkit: Focus right sidebar",
      keybinding: { mode: "global", binding: "alt+shift+l" }
    });
    expect(mainOptions).toEqual({
      key: "focus-main-editor", label: "Toolkit: Focus main editor",
      keybinding: { mode: "global", binding: "alt+shift+h" }
    });
    sidebar.querySelectorAll.mockReturnValueOnce([]);
    const pending = run();
    dispose();
    await vi.runAllTimersAsync();
    await pending;
    expect(unregister).toHaveBeenCalledTimes(2);
    expect(offGraph).toHaveBeenCalledOnce();
    expect(note.dispatchEvent).not.toHaveBeenCalled();
    expect(sdk.UI.showMsg).not.toHaveBeenCalled();
  });

  it("opens once, skips hidden and offscreen blocks, and positions the caret after rendering", async () => {
    const { host, sidebar, note, input, run, sdk } = setup();
    host.getElementById.mockReturnValueOnce(null);
    const hidden = block(90, 0);
    const above = block(-80);
    sidebar.querySelectorAll.mockReturnValueOnce([]).mockReturnValue([hidden, above, note]);
    const pending = run();
    await run();
    await vi.runAllTimersAsync();
    await pending;
    expect(sdk.App.setRightSidebarVisible).toHaveBeenCalledExactlyOnceWith(true);
    expect(hidden.dispatchEvent).not.toHaveBeenCalled();
    expect(above.dispatchEvent).not.toHaveBeenCalled();
    expect(note.dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "pointerdown" }));
    expect(input.focus).toHaveBeenCalledOnce();
    expect(input.setSelectionRange).toHaveBeenCalledWith(7, 7);
  });

  it("finishes an edit of the same block in the main pane before activating its sidebar copy", async () => {
    const { host, sidebar, note, input, run, sdk } = setup();
    const main = { focus: vi.fn() };
    let editing = true;
    host.getElementById.mockImplementation(id => id === input.id ? (editing ? main : null) : sidebar);
    sdk.Editor.exitEditingMode.mockImplementation(() => { setTimeout(() => { editing = false; }, 50); });
    const pending = run();
    await vi.advanceTimersByTimeAsync(30);
    expect(sdk.Editor.exitEditingMode).toHaveBeenCalledWith(false);
    expect(note.dispatchEvent).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    await pending;
    expect(input.focus).toHaveBeenCalledOnce();
    expect(main.focus).not.toHaveBeenCalled();
  });

  it("keeps the current sidebar editor and its selection", async () => {
    const { sidebar, input, run, sdk } = setup();
    sidebar.querySelector.mockReturnValue(input);
    await run();
    expect(input.focus).toHaveBeenCalledOnce();
    expect(input.setSelectionRange).not.toHaveBeenCalled();
    expect(sdk.App.setRightSidebarVisible).not.toHaveBeenCalled();
    expect(sdk.Editor.exitEditingMode).not.toHaveBeenCalled();
  });

  it("remembers each pane independently, even when the same block appears in multiple cards", async () => {
    const { host, sidebar, input, note, mainInput, run, returnToMain } = setup();
    const otherCard = block(30, 24, "note", "4");
    sidebar.querySelectorAll.mockReturnValue([otherCard, note]);
    host.activeElement = mainInput;
    host.dispatchEvent(new Event("focusin"));
    host.activeElement = input;
    await returnToMain();
    expect(mainInput.setSelectionRange).toHaveBeenCalledWith(2, 5, "backward");
    host.activeElement = mainInput;
    mainInput.selectionStart = mainInput.selectionEnd = 3;
    const pending = run();
    await vi.runAllTimersAsync();
    await pending;
    expect(otherCard.dispatchEvent).not.toHaveBeenCalled();
    expect(input.setSelectionRange).toHaveBeenCalledWith(1, 6, "backward");
  });

  it("waits for the saved sidebar card when reopening after main-page navigation", async () => {
    const { host, sidebar, input, note, run, sdk } = setup();
    host.activeElement = input;
    host.dispatchEvent(new Event("focusin"));
    input.selectionStart = input.selectionEnd = 4;
    input.selectionDirection = "forward";
    host.dispatchEvent(new Event("selectionchange"));
    host.activeElement = null;
    host.location.href += "-new";
    host.getElementById.mockReturnValueOnce(null);
    const earlierCard = block(10, 24, "note", "7");
    sidebar.querySelectorAll.mockReturnValue([earlierCard]);
    const pending = run();
    await vi.advanceTimersByTimeAsync(80);
    expect(earlierCard.dispatchEvent).not.toHaveBeenCalled();
    sidebar.querySelectorAll.mockReturnValue([earlierCard, note]);
    await vi.runAllTimersAsync();
    await pending;
    expect(sdk.App.setRightSidebarVisible).toHaveBeenCalledWith(true);
    expect(note.dispatchEvent).toHaveBeenCalledOnce();
    expect(input.setSelectionRange).toHaveBeenCalledWith(4, 4, "forward");
  });

  it("skips a missing sidebar block without applying its offsets to the fallback", async () => {
    const { host, sidebar, input, first, run } = setup();
    host.activeElement = input;
    host.dispatchEvent(new Event("focusin"));
    host.activeElement = null;
    sidebar.querySelectorAll.mockReturnValue([first]);
    const fallback = { ...input, id: "edit-block-first", value: "Other" };
    first.dispatchEvent.mockImplementation(() => sidebar.querySelector.mockReturnValue(fallback));
    await run();
    expect(fallback.setSelectionRange).toHaveBeenCalledWith(5, 5);
  });

  it("clears sidebar memory when switching graphs", async () => {
    const { host, input, run, sdk } = setup();
    host.activeElement = input;
    host.dispatchEvent(new Event("focusin"));
    host.activeElement = null;
    sdk.App.onCurrentGraphChanged.mock.calls[0][0]();
    const pending = run();
    await vi.runAllTimersAsync();
    await pending;
    expect(input.setSelectionRange).toHaveBeenCalledWith(7, 7);
  });

  it("returns to the same offscreen main block and restores the direction of a text selection", async () => {
    const { host, main, mainInput, mainNote, first, run, returnToMain, sdk } = setup();
    const duplicate = block(100, 24, "main", "2");
    main.querySelectorAll.mockReturnValue([first, duplicate, mainNote]);
    host.activeElement = mainInput;
    const pending = run();
    await vi.runAllTimersAsync();
    await pending;
    host.activeElement = null;
    await returnToMain();
    expect(first.dispatchEvent).not.toHaveBeenCalled();
    expect(duplicate.dispatchEvent).not.toHaveBeenCalled();
    expect(mainNote.scrollIntoView).toHaveBeenCalledOnce();
    expect(mainInput.setSelectionRange).toHaveBeenCalledWith(2, 5, "backward");
    expect(sdk.App.setRightSidebarVisible).not.toHaveBeenCalled();
  });

  it("remembers the latest main caret even when leaving without using the sidebar command", async () => {
    const { host, mainInput, returnToMain, dispose } = setup();
    host.activeElement = mainInput;
    host.dispatchEvent(new Event("focusin"));
    mainInput.selectionStart = mainInput.selectionEnd = 6;
    mainInput.selectionDirection = "forward";
    host.dispatchEvent(new Event("selectionchange"));
    host.activeElement = { ...mainInput, matches: vi.fn(() => false), selectionStart: 0 };
    host.dispatchEvent(new Event("selectionchange"));
    await returnToMain();
    expect(mainInput.setSelectionRange).toHaveBeenCalledWith(6, 6, "forward");
    dispose();
    mainInput.matches.mockClear();
    host.activeElement = mainInput;
    host.dispatchEvent(new Event("selectionchange"));
    expect(mainInput.matches).not.toHaveBeenCalled();
  });

  it.each(["changed page", "missing block"])("uses a visible block without stale offsets for a %s", async reason => {
    const { host, main, mainInput, first, mainNote, returnToMain } = setup();
    host.activeElement = mainInput;
    host.dispatchEvent(new Event("focusin"));
    host.activeElement = null;
    if (reason === "changed page") host.location.href += "-new";
    else main.querySelectorAll.mockReturnValue([first]);
    const fallback = { ...mainInput, id: "edit-block-first", value: "Text" };
    first.dispatchEvent.mockImplementation(() => main.querySelector.mockReturnValue(fallback));
    await returnToMain();
    expect(mainNote.dispatchEvent).not.toHaveBeenCalled();
    expect(fallback.setSelectionRange).toHaveBeenCalledWith(4, 4);
  });

  it("preserves the selection when already editing in the main pane", async () => {
    const { main, mainInput, returnToMain } = setup();
    main.querySelector.mockReturnValue(mainInput);
    await returnToMain();
    expect(mainInput.focus).toHaveBeenCalledOnce();
    expect(mainInput.setSelectionRange).not.toHaveBeenCalled();
  });

  it("leaves the main editor alone when no editable notes appear", async () => {
    const { sidebar, run, sdk } = setup();
    sidebar.querySelectorAll.mockReturnValue([]);
    const pending = run();
    await vi.runAllTimersAsync();
    await pending;
    expect(sdk.Editor.exitEditingMode).not.toHaveBeenCalled();
    expect(sdk.UI.showMsg).toHaveBeenCalledWith(expect.stringContaining("Open or expand"), "warning");
  });

  it("explains how to enable host access in isolated installs", async () => {
    const { run, sdk } = setup(true);
    await run();
    expect(sdk.UI.showMsg).toHaveBeenCalledWith(expect.stringContaining("Effect"), "warning");
    expect(sdk.App.setRightSidebarVisible).not.toHaveBeenCalled();
  });
});

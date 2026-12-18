import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelActiveJournalDeletion, deleteEmptyJournalPages } from "./deleteEmptyJournals";
import { confirmJournalDeletion } from "./deleteConfirmation";
import { JOURNAL_DELETION_QUERY, JOURNAL_RECHECK_QUERY, JOURNAL_SCAN_QUERY, RECYCLE_PAGE_UUID } from "./journalSnapshot";
import { GRAPH_UUID_QUERY } from "./syncGuard";
import { emptyJournal, graphInfo, graphUuid, sdkQueryShape, syncedState, syncedStateV2, today } from "./journalFixtures";

vi.mock("./deleteConfirmation", () => ({ confirmJournalDeletion: vi.fn(), cancelJournalDeletion: vi.fn() }));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(today);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(confirmJournalDeletion).mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

function setup(pages = [emptyJournal()]) {
  const current = new Map(pages.map(page => [page["db/id"], page]));
  const recheck = vi.fn((id: number) => Promise.resolve(sdkQueryShape(current.has(id) ? [[current.get(id)]] : [])));
  const query = vi.fn((q: string, id?: number): Promise<unknown> => {
    if (q === GRAPH_UUID_QUERY) return Promise.resolve(graphUuid);
    if (q === JOURNAL_SCAN_QUERY) return Promise.resolve(sdkQueryShape(pages.map(page => [page])));
    if (q === JOURNAL_RECHECK_QUERY || q === JOURNAL_DELETION_QUERY) return recheck(id!);
    throw new Error("Unexpected query");
  });
  const getPage = vi.fn(async (name: string) => {
    const page = [...current.values()].find(page => page["block/name"] === name);
    return page ? { id: page["db/id"], uuid: page["block/uuid"] } : null;
  });
  const deletePage = vi.fn(async (name: string) => {
    for (const [id, page] of current) if (page["block/name"] === name) current.delete(id);
  });
  let onGraphChange = () => {};
  const off = vi.fn();
  const App = {
    checkCurrentIsDbGraph: vi.fn().mockResolvedValue(true),
    getCurrentGraph: vi.fn().mockResolvedValue(graphInfo),
    getStateFromStore: vi.fn().mockResolvedValue(syncedState()),
    onCurrentGraphChanged: vi.fn(callback => { onGraphChange = callback; return off; })
  };
  const showMsg = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("logseq", { App, DB: { datascriptQuery: query }, Editor: { getPage, deletePage }, UI: { showMsg } });
  return { App, query, recheck, getPage, deletePage, showMsg, current, off, changeGraph: () => onGraphChange() };
}
async function run() {
  const result = deleteEmptyJournalPages();
  await vi.advanceTimersByTimeAsync(60000);
  await result;
}

describe("manual journal deletion", () => {
  it("completes confirmation, rechecks and final sync wait with Logseq 2.0.1 status", async () => {
    const { App, deletePage, showMsg } = setup();
    App.getStateFromStore.mockResolvedValue(syncedStateV2());
    await run();
    expect(confirmJournalDeletion).toHaveBeenCalledWith(["2026_11_04"], false);
    expect(deletePage).toHaveBeenCalledExactlyOnceWith("nov 4th, 2026");
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("Deleted 1 journal pages"), "success", expect.any(Object));
  });

  it("confirms exact dates, rechecks, deletes by verified name, verifies absence and waits for sync", async () => {
    const { deletePage, recheck, showMsg, off } = setup();
    await run();
    expect(confirmJournalDeletion).toHaveBeenCalledWith(["2026_11_04"], false);
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(deletePage).toHaveBeenCalledExactlyOnceWith("nov 4th, 2026");
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("Deleted 1 journal pages"), "success", expect.any(Object));
    expect(off).toHaveBeenCalledOnce();
  });
  it("does not write when confirmation is cancelled", async () => {
    const { deletePage, recheck } = setup();
    vi.mocked(confirmJournalDeletion).mockResolvedValue(false);
    await run();
    expect(deletePage).not.toHaveBeenCalled();
    expect(recheck).not.toHaveBeenCalled();
  });
  it("verifies real DB soft deletion while the journal-day and UUID remain", async () => {
    const { current, deletePage, showMsg } = setup();
    deletePage.mockImplementation(async () => {
      current.set(15416, emptyJournal({
        "logseq.property/deleted-at": 1795830353682,
        "block/parent": { "db/id": 182, "block/uuid": RECYCLE_PAGE_UUID }
      }));
    });
    await run();
    expect(deletePage).toHaveBeenCalledOnce();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("Deleted 1 journal pages"), "success", expect.any(Object));
  });
  it("never offers an already recycled journal again", async () => {
    const { deletePage } = setup([emptyJournal({
      "logseq.property/deleted-at": 1795830353682,
      "block/parent": { "block/uuid": RECYCLE_PAGE_UUID }
    })]);
    await run();
    expect(confirmJournalDeletion).not.toHaveBeenCalled();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("continues to the next approved page after a verified soft deletion", async () => {
    const second = emptyJournal({ "db/id": 15417, "block/uuid": "00000001-2026-1103-0000-000000000000",
      "block/name": "nov 3rd, 2026", "block/title": "2026_11_03", "block/journal-day": 20261103 });
    const { current, deletePage, showMsg } = setup([emptyJournal(), second]);
    deletePage.mockImplementation(async name => {
      for (const [id, page] of current) if (page["block/name"] === name) {
        current.set(id, { ...page, "logseq.property/deleted-at": 1795830353682,
          "block/parent": { "block/uuid": RECYCLE_PAGE_UUID } });
      }
    });
    await run();
    expect(deletePage).toHaveBeenCalledTimes(2);
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("Deleted 2 journal pages"), "success", expect.any(Object));
  });
  it("excludes today, properties, content, references and unreadable pages", async () => {
    const { deletePage } = setup([
      emptyJournal({ "block/journal-day": 20261105 }),
      emptyJournal({ "user.property/mood": false }),
      emptyJournal({ "block/_page": [{ "db/id": 2, "block/title": "Keep" }] }),
      emptyJournal({ "block/_refs": [{ "db/id": 3 }] }),
      emptyJournal({ "block/_page": null })
    ]);
    await run();
    expect(confirmJournalDeletion).not.toHaveBeenCalled();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("skips a page that gains notes after confirmation", async () => {
    const { deletePage, current, showMsg } = setup();
    vi.mocked(confirmJournalDeletion).mockImplementation(async () => {
      current.set(15416, emptyJournal({ "block/_page": [{ "db/id": 2, "block/title": "Arrived remotely" }] }));
      return true;
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("skipped 1"), "success", expect.any(Object));
  });
  it("rejects a changed graph even when it switches back", async () => {
    const { changeGraph, deletePage } = setup();
    vi.mocked(confirmJournalDeletion).mockImplementation(async () => { changeGraph(); return true; });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("skips a replaced UUID or a name that resolves to a different entity", async () => {
    const { deletePage, getPage } = setup();
    getPage.mockResolvedValue({ id: 999, uuid: "other-uuid" });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("rechecks today's exclusion after midnight", async () => {
    const { deletePage } = setup([emptyJournal({ "block/journal-day": 20261106 })]);
    vi.mocked(confirmJournalDeletion).mockImplementation(async () => {
      vi.setSystemTime(new Date(2026, 10, 6, 0, 0, 1)); return true;
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("stops if sync advances after the recheck, even when the new state is settled", async () => {
    const { App, getPage, deletePage } = setup();
    getPage.mockImplementation(async () => {
      App.getStateFromStore.mockResolvedValue(syncedState({ localTx: 18050, remoteTx: 18050 }));
      return { id: 15416, uuid: emptyJournal()["block/uuid"] };
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("stops after a failed deletion and reports the uncertain result without retrying", async () => {
    const { deletePage, showMsg } = setup();
    deletePage.mockRejectedValue(new Error("Lost response"));
    await run();
    expect(deletePage).toHaveBeenCalledOnce();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("result for 2026_11_04 is uncertain"), "warning", expect.any(Object));
  });
  it("does not report success for a no-op delete", async () => {
    const { deletePage, showMsg } = setup();
    deletePage.mockResolvedValue(undefined);
    await run();
    expect(deletePage).toHaveBeenCalledOnce();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("could not be verified"), "warning", expect.any(Object));
  });
  it("discloses a stable checksum mismatch before deletion and in the completion message", async () => {
    const { App, deletePage, showMsg } = setup();
    App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "mismatch" }));
    await run();
    expect(confirmJournalDeletion).toHaveBeenCalledWith(["2026_11_04"], true);
    expect(deletePage).toHaveBeenCalledExactlyOnceWith("nov 4th, 2026");
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("Deleted 1 journal pages"), "warning", expect.any(Object));
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("graph consistency is unverified"), "warning", expect.any(Object));
  });
  it("does not delete if the checksum warning is cancelled", async () => {
    const { App, deletePage } = setup();
    App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "mismatch" }));
    vi.mocked(confirmJournalDeletion).mockResolvedValue(false);
    await run();
    expect(confirmJournalDeletion).toHaveBeenCalledWith(["2026_11_04"], true);
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("requires a new confirmation if a mismatch first appears after approval", async () => {
    const { App, deletePage, showMsg } = setup();
    vi.mocked(confirmJournalDeletion).mockImplementation(async () => {
      App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "mismatch" }));
      return true;
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("mismatch appeared after confirmation"), "warning", expect.any(Object));
  });
  it("stops if only the remote checksum changes after the last page recheck", async () => {
    const { App, getPage, deletePage } = setup();
    App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "first" }));
    getPage.mockImplementation(async () => {
      App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "second" }));
      return { id: 15416, uuid: emptyJournal()["block/uuid"] };
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it.each([
    { remoteTx: 18050 }, { unpushedBlockUpdateCount: 1 },
    { pendingServerOpsCount: 1 }, { pendingAssetOpsCount: 1 },
    { rtcLock: false }, { remoteChecksum: undefined }
  ])("still blocks unsafe sync state despite a checksum mismatch: %j", async extra => {
    const { App, deletePage } = setup();
    App.getStateFromStore.mockResolvedValue(syncedState({ remoteChecksum: "mismatch", ...extra }));
    await run();
    expect(confirmJournalDeletion).not.toHaveBeenCalled();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("rejects overlapping commands", async () => {
    const { deletePage, showMsg } = setup();
    const first = deleteEmptyJournalPages();
    await deleteEmptyJournalPages();
    await vi.advanceTimersByTimeAsync(60000);
    await first;
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("already running"), "warning");
    expect(deletePage).toHaveBeenCalledOnce();
  });
  it("cancels an active operation before it can write", async () => {
    const { deletePage, getPage } = setup();
    getPage.mockImplementation(async () => {
      cancelActiveJournalDeletion();
      return { id: 15416, uuid: emptyJournal()["block/uuid"] };
    });
    await run();
    expect(deletePage).not.toHaveBeenCalled();
  });
  it("stops a multi-page batch when the first deletion fails", async () => {
    const second = emptyJournal({ "db/id": 15417, "block/uuid": "00000001-2026-1103-0000-000000000000",
      "block/name": "nov 3rd, 2026", "block/title": "2026_11_03", "block/journal-day": 20261103 });
    const { deletePage } = setup([emptyJournal(), second]);
    deletePage.mockRejectedValue(new Error("Write failed"));
    await run();
    expect(deletePage).toHaveBeenCalledExactlyOnceWith("nov 4th, 2026");
  });
  it("does not claim success if the last deletion fails to settle in sync", async () => {
    const { App, deletePage, current, showMsg } = setup();
    deletePage.mockImplementation(async () => {
      current.delete(15416);
      App.getStateFromStore.mockResolvedValue(syncedState({ unpushedBlockUpdateCount: 1 }));
    });
    await run();
    expect(deletePage).toHaveBeenCalledOnce();
    expect(showMsg).toHaveBeenCalledWith(expect.stringContaining("1 delete requests completed"), "warning", expect.any(Object));
    expect(showMsg.mock.calls.some(call => call[1] === "success")).toBe(false);
  });
});

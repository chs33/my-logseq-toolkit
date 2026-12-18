import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelJournalDeletion, confirmJournalDeletion, registerJournalDeletionConfirmation } from "./deleteConfirmation";

let model: Record<string, (event?: unknown) => void>;
let provideUI: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  provideUI = vi.fn();
  vi.stubGlobal("logseq", { provideUI, provideModel: (value: typeof model) => { model = value; } });
  registerJournalDeletionConfirmation();
});
afterEach(() => { cancelJournalDeletion(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const currentId = () => /data-request-id="(\d+)"/u.exec(provideUI.mock.calls.at(-1)![0].template)![1];

it("escapes labels and discloses backup/offline-device risks before approval", async () => {
  const result = confirmJournalDeletion(['<img src=x onerror="evil()">']);
  const html = provideUI.mock.calls.at(-1)![0].template;
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img');
  expect(html).toContain('all devices have synced');
  expect(html).toContain('I have a backup');
  expect(html).toContain('could remove notes that arrive later');
  model.toolkitApproveJournalDeletion({ dataset: { requestId: currentId() } });
  await expect(result).resolves.toBe(true);
  expect(provideUI).toHaveBeenLastCalledWith(expect.objectContaining({ template: "", reset: true }));
});
it("cancels without approving", async () => {
  const result = confirmJournalDeletion(['2026_11_04']);
  model.toolkitCancelJournalDeletion();
  await expect(result).resolves.toBe(false);
});
it("shows a checksum warning and explains that approval continues despite it", async () => {
  const result = confirmJournalDeletion(['2026_11_04'], true);
  const html = provideUI.mock.calls.at(-1)![0].template;
  expect(html).toContain('Checksum warning:');
  expect(html).toContain('graph consistency is unverified');
  expect(html).toContain('Choosing Delete continues despite this mismatch');
  model.toolkitCancelJournalDeletion();
  await expect(result).resolves.toBe(false);
});
it("expires without a deletion decision", async () => {
  const result = confirmJournalDeletion(['2026_11_04']);
  await vi.advanceTimersByTimeAsync(300000);
  await expect(result).resolves.toBe(false);
});
it("ignores approval events from an older dialog", async () => {
  const first = confirmJournalDeletion(['2026_11_04']);
  const oldId = currentId();
  const second = confirmJournalDeletion(['2026_11_03']);
  const approved = vi.fn();
  void second.then(approved);
  model.toolkitApproveJournalDeletion({ dataset: { requestId: oldId } });
  await Promise.resolve();
  expect(approved).not.toHaveBeenCalled();
  await expect(first).resolves.toBe(false);
  model.toolkitCancelJournalDeletion();
  await expect(second).resolves.toBe(false);
});

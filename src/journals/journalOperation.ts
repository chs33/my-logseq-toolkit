let running = false;

export function beginJournalOperation(): boolean {
  if (running) return false;
  running = true;
  return true;
}

export function endJournalOperation(): void {
  running = false;
}

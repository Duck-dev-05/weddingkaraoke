export function shouldHandlePlaybackError(
  errorSessionId: number | undefined,
  currentSessionId: number,
): boolean {
  return errorSessionId === undefined ||
    (errorSessionId > 0 && errorSessionId === currentSessionId);
}

export function shouldHandlePlaybackEnded(
  endedSessionId: number,
  currentSessionId: number,
  lastHandledSessionId: number | null,
): boolean {
  return endedSessionId > 0 && endedSessionId === currentSessionId && endedSessionId !== lastHandledSessionId;
}

export type QueueAdvanceDecision<Entry> =
  | { type: "play"; index: number; entry: Entry }
  | { type: "preserve-current" }
  | { type: "finish-current" };

export function decideQueueAdvance<Entry>(
  queue: readonly Entry[],
  isEligible: (entry: Entry) => boolean,
  manual: boolean,
): QueueAdvanceDecision<Entry> {
  const index = queue.findIndex(isEligible);
  if (index >= 0) return { type: "play", index, entry: queue[index] };
  return manual ? { type: "preserve-current" } : { type: "finish-current" };
}

export function shouldRecordPlaybackHistory(
  playbackSessionId: number,
  lastRecordedSessionId: number | null,
  hasSong: boolean,
): boolean {
  return hasSong && playbackSessionId > 0 && playbackSessionId !== lastRecordedSessionId;
}

export function shouldAcceptTvPresentation(
  incomingSessionId: number,
  currentSessionId: number,
): boolean {
  return incomingSessionId >= currentSessionId;
}

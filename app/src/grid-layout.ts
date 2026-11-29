export const MAX_GRID_TILES = 4;

export type ViewerLayoutMode = "focus" | "grid";
export type GridColumnsMode = "single" | "split" | "quad";

export interface GridViewState {
  mode: ViewerLayoutMode;
  focusedStreamId: string | null;
  gridStreamIds: string[];
}

function normalizeMaxTiles(maxTiles: number): number {
  if (!Number.isFinite(maxTiles)) return MAX_GRID_TILES;
  return Math.max(0, Math.floor(maxTiles));
}

function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function canUseGridView(availableCount: number): boolean {
  return Number.isFinite(availableCount) && availableCount >= 2;
}

export function getGridColumnsMode(tileCount: number): GridColumnsMode {
  if (!Number.isFinite(tileCount) || tileCount <= 1) return "single";
  if (tileCount === 2) return "split";
  return "quad";
}

export function reconcileGridStreams(
  currentIds: readonly string[],
  availableIds: readonly string[],
  maxTiles = MAX_GRID_TILES
): string[] {
  const limit = normalizeMaxTiles(maxTiles);
  if (limit === 0) return [];

  const uniqueAvailable = dedupeIds(availableIds);
  const availableSet = new Set(uniqueAvailable);
  const next: string[] = [];
  const added = new Set<string>();

  for (const id of currentIds) {
    if (next.length >= limit) break;
    if (!id || added.has(id) || !availableSet.has(id)) continue;
    added.add(id);
    next.push(id);
  }

  for (const id of uniqueAvailable) {
    if (next.length >= limit) break;
    if (added.has(id)) continue;
    added.add(id);
    next.push(id);
  }

  return next;
}

export function reconcileViewerLayout(
  state: GridViewState,
  availableIds: readonly string[],
  maxTiles = MAX_GRID_TILES
): GridViewState {
  const uniqueAvailable = dedupeIds(availableIds);
  const availableSet = new Set(uniqueAvailable);
  const gridStreamIds = reconcileGridStreams(state.gridStreamIds, uniqueAvailable, maxTiles);

  const focusedStreamId =
    state.focusedStreamId !== null && availableSet.has(state.focusedStreamId)
      ? state.focusedStreamId
      : gridStreamIds[0] ?? uniqueAvailable[0] ?? null;

  const canStayGrid =
    state.mode === "grid" &&
    canUseGridView(uniqueAvailable.length) &&
    gridStreamIds.length >= 2;

  return {
    mode: canStayGrid ? "grid" : "focus",
    focusedStreamId,
    gridStreamIds,
  };
}

export function enterGridMode(
  state: GridViewState,
  availableIds: readonly string[],
  maxTiles = MAX_GRID_TILES
): GridViewState {
  const uniqueAvailable = dedupeIds(availableIds);
  const availableSet = new Set(uniqueAvailable);
  const seeded = state.focusedStreamId
    ? [state.focusedStreamId, ...state.gridStreamIds]
    : state.gridStreamIds;
  const gridStreamIds = reconcileGridStreams(seeded, uniqueAvailable, maxTiles);

  const focusedStreamId =
    state.focusedStreamId !== null && availableSet.has(state.focusedStreamId)
      ? state.focusedStreamId
      : gridStreamIds[0] ?? uniqueAvailable[0] ?? null;

  const mode: ViewerLayoutMode =
    canUseGridView(uniqueAvailable.length) && gridStreamIds.length >= 2 ? "grid" : "focus";

  return {
    mode,
    focusedStreamId,
    gridStreamIds,
  };
}

export function focusStream(
  state: GridViewState,
  streamId: string | null,
  availableIds: readonly string[],
  maxTiles = MAX_GRID_TILES
): GridViewState {
  const uniqueAvailable = dedupeIds(availableIds);
  const availableSet = new Set(uniqueAvailable);
  const gridStreamIds = reconcileGridStreams(state.gridStreamIds, uniqueAvailable, maxTiles);

  let focusedStreamId: string | null = null;
  if (streamId !== null && availableSet.has(streamId)) {
    focusedStreamId = streamId;
  } else if (state.focusedStreamId !== null && availableSet.has(state.focusedStreamId)) {
    focusedStreamId = state.focusedStreamId;
  } else {
    focusedStreamId = gridStreamIds[0] ?? uniqueAvailable[0] ?? null;
  }

  return {
    mode: "focus",
    focusedStreamId,
    gridStreamIds,
  };
}

export function getWatchedStreamIdsForState(
  state: GridViewState,
  selfId: string | null | undefined
): string[] {
  if (state.mode === "grid") {
    return dedupeIds(state.gridStreamIds).filter((id) => id !== selfId);
  }
  if (!state.focusedStreamId || state.focusedStreamId === selfId) {
    return [];
  }
  return [state.focusedStreamId];
}

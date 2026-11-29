import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canUseGridView,
  enterGridMode,
  focusStream,
  getGridColumnsMode,
  getWatchedStreamIdsForState,
  MAX_GRID_TILES,
  reconcileGridStreams,
  reconcileViewerLayout,
} from "../src/grid-layout.ts";

describe("grid-layout constants and helpers", () => {
  it("exports MAX_GRID_TILES = 4", () => {
    assert.equal(MAX_GRID_TILES, 4);
  });

  it("canUseGridView returns true only for 2 or more streams", () => {
    assert.equal(canUseGridView(-1), false);
    assert.equal(canUseGridView(0), false);
    assert.equal(canUseGridView(1), false);
    assert.equal(canUseGridView(2), true);
    assert.equal(canUseGridView(4), true);
    assert.equal(canUseGridView(Number.NaN), false);
  });

  it("getGridColumnsMode maps tile counts 0..4 correctly", () => {
    assert.equal(getGridColumnsMode(0), "single");
    assert.equal(getGridColumnsMode(1), "single");
    assert.equal(getGridColumnsMode(2), "split");
    assert.equal(getGridColumnsMode(3), "quad");
    assert.equal(getGridColumnsMode(4), "quad");
    assert.equal(getGridColumnsMode(6), "quad");
  });
});

describe("reconcileGridStreams", () => {
  it("preserves existing still-live tile order and fills open slots", () => {
    assert.deepEqual(
      reconcileGridStreams(["b", "a"], ["a", "b", "c", "d"]),
      ["b", "a", "c", "d"]
    );
  });

  it("removes ended streams and fills freed slots from remaining available streams", () => {
    assert.deepEqual(
      reconcileGridStreams(["a", "b", "c"], ["b", "d", "e"]),
      ["b", "d", "e"]
    );
  });

  it("caps at MAX_GRID_TILES (4) and deduplicates both inputs", () => {
    assert.deepEqual(
      reconcileGridStreams(["b", "b", "a"], ["a", "b", "c", "c", "d", "e", "f"]),
      ["b", "a", "c", "d"]
    );
  });

  it("handles invalid maxTiles values safely", () => {
    assert.deepEqual(reconcileGridStreams(["a"], ["a", "b"], 0), []);
    assert.deepEqual(reconcileGridStreams(["a"], ["a", "b"], -3), []);
    assert.deepEqual(
      reconcileGridStreams(["a"], ["a", "b", "c", "d", "e"], Number.NaN),
      ["a", "b", "c", "d"]
    );
    assert.deepEqual(reconcileGridStreams(["a"], ["a", "b", "c"], 2.9), ["a", "b"]);
  });
});

describe("reconcileViewerLayout", () => {
  it("keeps grid mode when >= 2 streams remain", () => {
    const next = reconcileViewerLayout(
      { mode: "grid", focusedStreamId: "b", gridStreamIds: ["a", "b"] },
      ["a", "b", "c"]
    );
    assert.deepEqual(next, {
      mode: "grid",
      focusedStreamId: "b",
      gridStreamIds: ["a", "b", "c"],
    });
  });

  it("auto-falls back from grid to focus when fewer than 2 streams remain", () => {
    const oneLeft = reconcileViewerLayout(
      { mode: "grid", focusedStreamId: "a", gridStreamIds: ["a", "b"] },
      ["b"]
    );
    assert.deepEqual(oneLeft, {
      mode: "focus",
      focusedStreamId: "b",
      gridStreamIds: ["b"],
    });

    const noneLeft = reconcileViewerLayout(
      { mode: "grid", focusedStreamId: "a", gridStreamIds: ["a", "b"] },
      []
    );
    assert.deepEqual(noneLeft, {
      mode: "focus",
      focusedStreamId: null,
      gridStreamIds: [],
    });
  });

  it("falls back focusedStreamId when the focused stream ends", () => {
    const next = reconcileViewerLayout(
      { mode: "focus", focusedStreamId: "a", gridStreamIds: ["a", "b", "c"] },
      ["b", "c"]
    );
    assert.deepEqual(next, {
      mode: "focus",
      focusedStreamId: "b",
      gridStreamIds: ["b", "c"],
    });
  });
});

describe("enterGridMode", () => {
  it("seeds grid with the currently focused stream first", () => {
    const next = enterGridMode(
      { mode: "focus", focusedStreamId: "e", gridStreamIds: ["a", "b", "c", "d"] },
      ["a", "b", "c", "d", "e"]
    );
    assert.deepEqual(next, {
      mode: "grid",
      focusedStreamId: "e",
      gridStreamIds: ["e", "a", "b", "c"],
    });
  });

  it("stays in focus mode when fewer than 2 streams are available", () => {
    const next = enterGridMode(
      { mode: "focus", focusedStreamId: "a", gridStreamIds: [] },
      ["a"]
    );
    assert.deepEqual(next, {
      mode: "focus",
      focusedStreamId: "a",
      gridStreamIds: ["a"],
    });
  });
});

describe("focusStream", () => {
  it("switches to focus mode on the requested stream while keeping gridStreamIds reconciled", () => {
    const next = focusStream(
      { mode: "grid", focusedStreamId: "a", gridStreamIds: ["a", "b", "c"] },
      "c",
      ["a", "b", "c"]
    );
    assert.deepEqual(next, {
      mode: "focus",
      focusedStreamId: "c",
      gridStreamIds: ["a", "b", "c"],
    });
  });

  it("falls back gracefully if requested streamId is not available", () => {
    const next = focusStream(
      { mode: "grid", focusedStreamId: "b", gridStreamIds: ["a", "b"] },
      "missing",
      ["a", "b"]
    );
    assert.deepEqual(next, {
      mode: "focus",
      focusedStreamId: "b",
      gridStreamIds: ["a", "b"],
    });
  });
});

describe("getWatchedStreamIdsForState", () => {
  it("excludes selfId in focus mode", () => {
    assert.deepEqual(
      getWatchedStreamIdsForState(
        { mode: "focus", focusedStreamId: "host", gridStreamIds: ["host", "v1"] },
        "v1"
      ),
      ["host"]
    );
    assert.deepEqual(
      getWatchedStreamIdsForState(
        { mode: "focus", focusedStreamId: "v1", gridStreamIds: ["host", "v1"] },
        "v1"
      ),
      []
    );
    assert.deepEqual(
      getWatchedStreamIdsForState(
        { mode: "focus", focusedStreamId: null, gridStreamIds: [] },
        "v1"
      ),
      []
    );
  });

  it("excludes selfId and deduplicates in grid mode", () => {
    assert.deepEqual(
      getWatchedStreamIdsForState(
        { mode: "grid", focusedStreamId: "host", gridStreamIds: ["host", "v1", "v2", "host"] },
        "v1"
      ),
      ["host", "v2"]
    );
  });
});

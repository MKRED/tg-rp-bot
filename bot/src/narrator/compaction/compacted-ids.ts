/** Границы памяти: диапазон (fromAnchorId, toAnchorId] по цепочке parentId. */
export type CompactionAnchors = { fromAnchorId: number | null; toAnchorId: number };

/** Граница памяти на графе строится по родителям, без привязки к порядку id. */
export function collectCompactedIds(anchors: CompactionAnchors[], rows: { id: number; parentId: number | null }[]): Set<number> {
  const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
  const compacted = new Set<number>();
  for (const { fromAnchorId, toAnchorId } of anchors) {
    let cur: number | null = toAnchorId;
    while (cur !== null && cur !== fromAnchorId) {
      compacted.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
  }
  return compacted;
}

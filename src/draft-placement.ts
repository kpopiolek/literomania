export interface DraftPlacement {
  row: number
  col: number
  tileId: string
  assignedLetter: string | null
}

export function removeDraftPlacement(
  placements: DraftPlacement[],
  tileId: string,
): DraftPlacement[] {
  return placements.filter((placement) => placement.tileId !== tileId)
}

// Each chapter owns an equal stretch of the pinned scroll distance.
export function chapterAt(offset: number, distance: number, count: number) {
  return Math.min(count - 1, Math.max(0, Math.floor(offset / distance * count)))
}

export function chapterCenter(index: number, distance: number, count: number) {
  return (index + .5) * distance / count
}

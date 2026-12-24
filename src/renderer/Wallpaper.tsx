import { useEffect, useState } from 'react'
import type { Look, WallpaperId } from '../shared/look'
import alpenglow from './walls/alpenglow.webp'
import alpenglowSmall from './walls/alpenglow-small.webp'
import aurora from './walls/aurora.webp'
import auroraSmall from './walls/aurora-small.webp'
import contour from './walls/contour.webp'
import contourSmall from './walls/contour-small.webp'
import dunes from './walls/dunes.webp'
import dunesSmall from './walls/dunes-small.webp'
import mist from './walls/mist.webp'
import mistSmall from './walls/mist-small.webp'
import silk from './walls/silk.webp'
import silkSmall from './walls/silk-small.webp'

const FULL: Record<WallpaperId, string> = { aurora, alpenglow, mist, dunes, silk, contour }
/** For the picker. Six full pictures would take about 100 MB of memory. */
export const SMALL: Record<WallpaperId, string> = {
  aurora: auroraSmall,
  alpenglow: alpenglowSmall,
  mist: mistSmall,
  dunes: dunesSmall,
  silk: silkSmall,
  contour: contourSmall
}

/** The address of the user's picture. Main sends the bytes, because the window can read no file. */
export function useOwnPicture(id: number | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (id === undefined) return
    let current: string | null = null
    let gone = false
    void window.snowy.ownWallpaper().then((bytes) => {
      if (!bytes || gone) return
      current = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
      setUrl(current)
    })
    return () => {
      gone = true
      if (current) URL.revokeObjectURL(current)
    }
  }, [id])
  return url
}

/** The picture behind the whole window. The glass look has none. */
export default function Wallpaper({ look }: { look: Look }) {
  const own = useOwnPicture(look.wallpaper === 'own' ? look.own?.id : undefined)
  if (look.wallpaper === 'glass') return null
  const src = look.wallpaper === 'own' ? own : FULL[look.wallpaper]
  return <div className="wallpaper">{src && <img key={src} src={src} alt="" draggable={false} />}</div>
}

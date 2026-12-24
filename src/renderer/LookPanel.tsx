import { Check, ImagePlus } from 'lucide-react'
import { paletteOf, SCHEMES, WALLPAPERS, type Look, type Palette, type SchemeId, type WallpaperId } from '../shared/look'
import './look.css'
import { SMALL, useOwnPicture } from './Wallpaper'

const ids = Object.keys(WALLPAPERS) as WallpaperId[]
const schemes = Object.keys(SCHEMES) as SchemeId[]

/** The sidebar view that picks the wallpaper and the colors. A click shows at once, and is saved. */
export default function LookPanel({ look }: { look: Look }) {
  const own = useOwnPicture(look.own?.id)
  const wall = (id: Look['wallpaper'], name: string, picture: string | null) => (
    <button
      key={id}
      className={`wall is-${id}`}
      aria-pressed={look.wallpaper === id}
      onClick={() => window.snowy.setLook({ wallpaper: id, colors: look.colors })}
    >
      {picture && <img src={picture} alt="" draggable={false} />}
      <span className="wall-name">{name}</span>
    </button>
  )
  const scheme = (id: Look['colors'], name: string, colors: Palette) => (
    <button
      key={id}
      className="scheme"
      aria-pressed={look.colors === id}
      onClick={() => window.snowy.setLook({ wallpaper: look.wallpaper, colors: id })}
    >
      <span className="swatch" style={{ background: colors.base }}>
        {[colors.text, colors.accent, colors.second].map((color) => (
          <i key={color} style={{ background: color }} />
        ))}
      </span>
      <span className="scheme-name">{name}</span>
      {look.colors === id && <Check size={14} />}
    </button>
  )
  return (
    <div className="panel look">
      <div className="panel-list">
        <h2>Wallpaper</h2>
        <div className="walls">
          {ids.map((id) => wall(id, WALLPAPERS[id].name, SMALL[id]))}
          {look.own && wall('own', 'Yours', own)}
          {wall('glass', 'Glass', null)}
        </div>
        <button className="pick" onClick={() => window.snowy.pickWallpaper()}>
          <ImagePlus size={15} />
          Use your own picture
        </button>
        <h2>Colors</h2>
        {scheme('auto', 'From wallpaper', paletteOf({ ...look, colors: 'auto' }))}
        {schemes.map((id) => scheme(id, SCHEMES[id].name, SCHEMES[id].palette))}
      </div>
    </div>
  )
}

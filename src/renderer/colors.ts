import type { CSSProperties } from 'react'
import type { Palette } from '../shared/look'

/** The palette as the CSS variables that colors.css builds the other colors from. */
export const colorVars = ({ base, text, accent, second }: Palette): CSSProperties =>
  ({ '--base': base, '--text': text, '--ice': accent, '--second': second }) as CSSProperties

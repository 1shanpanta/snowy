import type { KeyboardEvent } from 'react'

/** True while an input method builds text, so Enter and Escape belong to it and not to the app. */
export const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing

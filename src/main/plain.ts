/** Text from outside snowy (a page, a file name, a program) made safe to show on a card: no control or bidi characters. */
export const plain = (text: string): string => text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim() || 'unknown'

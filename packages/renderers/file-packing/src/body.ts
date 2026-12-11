/** What a file's body is filled with: its language's color, that color muted toward its ground, or neutral. */
export type Body = 'language' | 'muted' | 'neutral'

/**
 * What a file's body is filled with. Outside a comparison, its language's color. In a comparison an unchanged file's
 * language color is muted toward the ground it stands on, as context, and a changed file's body is neutral under its
 * change ring and status: so a change hue only ever touches neutral.
 */
export function fileBody({folder, comparing, emphasized}: {folder: boolean; comparing: boolean; emphasized: boolean}): Body {
  if (folder || !comparing) return 'language'
  return emphasized ? 'neutral' : 'muted'
}

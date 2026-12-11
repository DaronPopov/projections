// Text in the kit's type roles (`Text`) and the quiet text pieces (`Code`, `Slot`, `Tag`).
import type {ElementType, ReactNode} from 'react'
import {declaredFont, identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {token, type FontSizeStep, type FontWeightStep} from '@githubnext/projections-renderer-sdk/protocol'
import {toneAttributes, type Tone} from '../tone.js'
import {typeRoleClass, type TypeRole} from '../type-roles.js'
import {inFont} from './breakable.js'
import {declaredFontOf} from './value-font.js'

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

/**
 * The font a piece of text is set in: `text`, the UI font, for words (labels, prose, counts, descriptions); `code`, the
 * monospace font, for what a person would type or search for (identifiers, paths, versions, expressions, commands),
 * marked as an identifier. Components that draw a value take it as `font` (or `titleFont`, `labelFont`, `valueFont`,
 * `subtitleFont` for one of several parts); none switches font by what its text looks like.
 */
export type TextFont = 'text' | 'code'

/**
 * Text in the theme's type. Prefer a role (`variant`: `title`, `heading`, `kind`, `label`, `value`, `code`, `meta`,
 * `figure`; see `TypeRole`), which carries its size, weight, font and tone; `size` and `weight` are for the rare text
 * no role fits, and override the role's. `muted` and `subtle` are for secondary text. The kit's tones (`Tone`) say how
 * much the text asks for attention: `quiet` for a lesser item, `flag` for a domain flag that isn't a change (semibold,
 * whatever `weight` says). Change colors are never a tone (use the kit's status components).
 */
export function Text({
  children,
  variant,
  size,
  weight,
  tone = 'default',
  as: As = 'span',
}: {
  children: ReactNode
  variant?: TypeRole
  size?: FontSizeStep
  weight?: FontWeightStep
  tone?: Tone | 'muted' | 'subtle'
  as?: ElementType
}) {
  const colorOf = () => {
    if (tone === 'muted') return token.color('fg-muted')
    return tone === 'subtle' ? token.color('fg-subtle') : undefined
  }
  const color = colorOf()
  // Without a role, plain text is the body size at normal weight, as before roles.
  const fontSize = size ?? (variant === undefined ? 'md' : undefined)
  const fontWeight = weight ?? (variant === undefined ? 'normal' : undefined)
  return (
    <As
      className={variant === undefined ? 'pk-text' : `pk-text ${typeRoleClass(variant)}`}
      {...(variant === 'code' ? identifierAttributes : {})}
      {...toneAttributes(tone === 'muted' || tone === 'subtle' ? undefined : tone)}
      style={{
        ...(fontSize !== undefined ? {fontSize: token.fontSize(fontSize)} : {}),
        ...(tone === 'flag' || fontWeight === undefined ? {} : {fontWeight: token.fontWeight(fontWeight)}),
        ...(color ? {color} : {}),
      }}
    >
      {children}
    </As>
  )
}

/**
 * Code inside running text or a value: an expression, a path, a version. Set in the monospace font in the color of the
 * text around it, with no fill or edge, so it adds one treatment, not three. `Identifier` is the same for names. Its
 * text, at its top level or in a fragment there, wraps only between its words and separators (`BreakableText`), never
 * inside a word, as an identifier's does.
 */
export function Code({children, className}: {children: ReactNode; className?: string}) {
  return (
    <code {...identifierAttributes} className={join('pk-code-inline', className)}>
      {inFont(children, 'code')}
    </code>
  )
}

/**
 * A named blank in a template, such as a matrix value a run's name is spelled from (`Build on os`): its name as code,
 * muted, with no brackets or accent color. `title` says what fills it, for a pointer.
 */
export function Slot({children, title}: {children: ReactNode; title?: string}) {
  return (
    <code {...identifierAttributes} className="pk-slot" title={title}>
      {children}
    </code>
  )
}

/**
 * A quiet categorical label (a lifetime, a kind, a mode): a recessed fill with no edge, in the `label` role. Unlike a
 * `Chip` it isn't selectable and carries no change of its own; use it for a word that classifies the item around it.
 */
export function Tag({
  children,
  font,
  code = false,
  title,
}: {
  children: ReactNode
  /** `text` (the default) for a word; `code` for a code name (a lifetime such as `scoped`), in the monospace font. */
  font?: TextFont
  /** The older spelling of `font="code"`, kept for renderers written before `font`. */
  code?: boolean
  title?: string
}) {
  return (
    <span className="pk-tag" title={title} {...declaredFont(declaredFontOf(font, code))}>
      {/* A flex item, so its text is trimmed to its capitals in the font it is drawn in. */}
      <span className="pk-label" {...((font ?? (code ? 'code' : 'text')) === 'code' ? identifierAttributes : {})}>
        {children}
      </span>
    </span>
  )
}

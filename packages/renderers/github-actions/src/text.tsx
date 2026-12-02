// Text that may hold expressions: what a run evaluates is drawn as code, never guessed.
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {hasExpression} from './model.js'

/** A text cut where `pattern` (with one capture group) matches, each part with its offset, which keys it. */
function parts(text: string, pattern: RegExp): {at: number; text: string; match: boolean}[] {
  const out: {at: number; text: string; match: boolean}[] = []
  let at = 0
  for (const [index, part] of text.split(pattern).entries()) {
    if (part) out.push({at, text: part, match: index % 2 === 1})
    at += part.length
  }
  return out
}

const expression = /(\$\{\{[\s\S]*?\}\})/u
const placeholder = /(\$\{\{\s*matrix\.[\w-]+\s*\}\})/u

/** Text with each `${{ … }}` only a run can evaluate drawn as code. */
export function Spelled({text}: {text: string}) {
  if (!hasExpression(text)) return <>{text}</>
  return (
    <>
      {parts(text, expression).map(part =>
        part.match ? (
          <code key={part.at} {...identifier} className="gha-expression" title="Evaluated when the workflow runs">
            {part.text}
          </code>
        ) : (
          <span key={part.at}>{part.text}</span>
        ),
      )}
    </>
  )
}

/** A name spelled from the matrix, in monospace, each matrix value as a quiet placeholder: `Build on {os}`. */
export function Template({text}: {text: string}) {
  return (
    <span className="gha-template">
      {parts(text, placeholder).map(part => {
        const key = part.match ? /matrix\.([\w-]+)/u.exec(part.text)?.[1] : undefined
        return key !== undefined ? (
          <span key={part.at} {...identifier} className="gha-placeholder" title={part.text}>
            {key}
          </span>
        ) : (
          <Spelled key={part.at} text={part.text} />
        )
      })}
    </span>
  )
}

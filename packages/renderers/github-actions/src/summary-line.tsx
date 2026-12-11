// What sums a job up under its title (its runs, policy and timeout), and what its matrix says among its facts.
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import type {ReactNode} from 'react'
import {asText, type Entry, type JobData} from './model.js'
import type {MatrixView} from './grid.js'
import {Changed, code, Row, Single, Values, type Frame} from './values.js'
import {Spelled} from './text.js'

const minutes = (value: unknown) => (typeof value === 'number' ? `${value} min` : asText(value))
export const timeout = (job: JobData) => (job.timeoutMinutes !== undefined ? minutes(job.timeoutMinutes) : undefined)
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const spelled = (text: string) => (
  <code {...identifier} className="gha-code">
    <Spelled text={text} />
  </code>
)
/** A value every run shares: its key in words, its value as code. */
const pair = (text: string) => {
  const at = text.indexOf('\u0000')
  return (
    <span className="gha-pair">
      <span className="gha-pair-key">{text.slice(0, at)}</span> {code(text.slice(at + 1))}
    </span>
  )
}

/** What a matrix says in the facts: what every run shares, or the expression only a run knows. */
export function MatrixFacts({view, frame, strength}: {view: MatrixView | undefined; frame: Frame; strength: number}) {
  if (!view) return null
  if (view.kind === 'unknown') {
    return (
      <Row title="Matrix">
        <Single before={view.before} after={view.after} frame={frame} strength={strength} render={spelled} />{' '}
        <span className="gha-note">known only at run time</span>
      </Row>
    )
  }
  if (view.kind === 'exceeds') {
    return (
      <Row title="Matrix">
        <Values items={view.dimensions} frame={frame} strength={strength} label="Matrix" />{' '}
        <span className="gha-note">more than {view.limit} runs, not expanded</span>
      </Row>
    )
  }
  if (!view.constants.length) return null
  const items: Entry[] = view.constants.map(entry => ({
    ...entry,
    text: `${entry.key}\u0000${entry.text}`,
    ...(entry.was !== undefined ? {was: `${entry.key}\u0000${entry.was}`} : {}),
  }))
  const title = view.constantsOf === 'grid' ? 'Every grid run' : 'Every run'
  return (
    <Row title={title}>
      <Values items={items} frame={frame} strength={strength} render={pair} separator="·" label={title} />
    </Row>
  )
}

/** The line under the title: the matrix's runs and policy, and the timeout. */
export function summary(view: MatrixView | undefined, before: JobData, after: JobData, frame: Frame, strength: number) {
  const parts: {key: string; node: ReactNode}[] = []
  if (view?.kind === 'grid') {
    const {before: was, after: is} = view.count
    const runs = (count: number) => plural(count, 'run', 'runs')
    parts.push({
      key: 'runs',
      node:
        was !== undefined && is !== undefined && was !== is && frame.side === 'diff' ? (
          <Changed before={runs(was)} after={runs(is)} />
        ) : (
          runs(is ?? was ?? 0)
        ),
    })
  }
  if (view && view.policy.length > 0) {
    parts.push({
      key: 'policy',
      node: <Values items={view.policy} frame={frame} strength={strength} render={text => <span>{text}</span>} label="Policy" />,
    })
  }
  if (timeout(before) !== undefined || timeout(after) !== undefined) {
    parts.push({
      key: 'timeout',
      node: (
        <Single
          before={timeout(before)}
          after={timeout(after)}
          frame={frame}
          strength={strength}
          render={text => <span>times out after {text}</span>}
        />
      ),
    })
  }
  return parts
}

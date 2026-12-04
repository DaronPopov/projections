import React from 'react'
import {createRoot} from 'react-dom/client'
import {resolveThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'
import {Chip, Group} from '@githubnext/projections-renderer-kit/react'
import '@githubnext/projections-renderer-kit/react.css'
import './prototype.css'

for (const [name, value] of Object.entries(resolveThemeTokens({colorMode: 'light', tokens: {}}))) {
  document.documentElement.style.setProperty(`--projections-${name}`, value)
}

type Option = 'A' | 'B' | 'C'
const progressValues = [0, 0.25, 0.5, 0.75, 1]
const descriptions: Record<Option, string> = {
  A: 'Reserve sign space',
  B: 'Animate chip width',
  C: 'Keep endpoint signs',
}

function Frame({option, progress}: {option: Option; progress: number}) {
  const strength = progress === 0 || progress === 1 ? 0 : Math.sin(Math.PI * progress)
  const signStrength = option === 'C' ? 1 : strength
  const signWidth = option === 'B' ? strength : 1
  const style: React.CSSProperties & Record<`--${string}`, number> = {
    '--sign-opacity': signStrength,
    '--sign-width': signWidth,
  }
  return (
    <section className="sample" data-option={option} data-progress={progress} style={style}>
      <div className="sample-heading">
        <strong>{Math.round(progress * 100)}%</strong>
        <span>{progress === 0 ? 'Before' : progress === 1 ? 'After' : 'Transition'}</span>
      </div>
      <div className="pk stage">
        <Group title="strings" titleFont="code" meta="template functions" padded>
          <div className="function-row">
            <Chip label="strings.Join" />
            <span className="signature">(values) string</span>
          </div>
          <div className="function-row" data-identity="removed" style={{opacity: 1 - progress}}>
            <Chip label="strings.Truncate" change="removed" sign emphasis={strength} />
            <span className="signature">(text) string</span>
          </div>
          <div className="function-row" data-identity="added" style={{opacity: progress}}>
            <Chip label="strings.TruncateWords" change="added" sign emphasis={strength} />
            <span className="signature">(text) string</span>
          </div>
        </Group>
      </div>
    </section>
  )
}

function OptionImage({option}: {option: Option}) {
  return (
    <main className="canvas" data-image={option}>
      <header className="title">
        <span className="letter">{option}</span>
        <div>
          <h1>{descriptions[option]}</h1>
          <p>Hugo-like template functions · light theme · the same change at five points</p>
        </div>
      </header>
      <div className="frames">
        {progressValues.map(progress => (
          <Frame key={progress} option={option} progress={progress} />
        ))}
      </div>
    </main>
  )
}

function ComparisonImage() {
  return (
    <main className="canvas comparison" data-image="comparison">
      <header className="title">
        <div>
          <h1>Chip sign options</h1>
          <p>Before and mid-change · light theme</p>
        </div>
      </header>
      <div className="comparison-grid">
        {(['A', 'B', 'C'] as const).map(option => (
          <div className="comparison-column" key={option}>
            <div className="column-heading">
              <span className="letter">{option}</span>
              <strong>{descriptions[option]}</strong>
            </div>
            <Frame option={option} progress={0} />
            <Frame option={option} progress={0.5} />
          </div>
        ))}
      </div>
    </main>
  )
}

const query = new URLSearchParams(location.search)
const option = query.get('option')
const root = document.getElementById('root')
if (!root) throw new Error('Prototype root not found')
createRoot(root).render(option === 'A' || option === 'B' || option === 'C' ? <OptionImage option={option} /> : <ComparisonImage />)

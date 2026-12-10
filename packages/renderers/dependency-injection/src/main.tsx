import '@githubnext/projections-renderer-kit/react.css'
import './styles.css'
import './captive.css'
import {zoomControls} from '@githubnext/projections-renderer-kit'
import {mountRenderer} from '@githubnext/projections-renderer-kit/react'
import {DependencyInjectionRenderer, layoutControl} from './renderer.js'
import {dependencyInjectionFacts, dependencyInjectionNouns} from './summary.js'
import {accepts} from './accepts.js'
import {diStepSlots} from './step-slots.js'

mountRenderer(DependencyInjectionRenderer, {
  name: 'dependency-injection',
  // The Changes scope lays out only the changed services and their context, each card whole.
  scope: {layout: 'subset', parts: 'whole'},
  accepts,
  capabilities: {changeHighlighting: 'supported', comparisonModes: ['side-by-side', 'animated', 'swipe', 'diff']},
  // The host's summary bar counts services, registrations and links, and states the facets that changed.
  nouns: dependencyInjectionNouns,
  facts: dependencyInjectionFacts,
  // Zoom in the host's toolbar, and the Layout setting: the composition, or lifetime bands.
  controls: [...zoomControls, layoutControl],
  // In the lifetime bands, a step they draw nothing for takes no time, and a captive beat takes longer.
  stepSlots: diStepSlots,
})

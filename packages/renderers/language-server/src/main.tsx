import '@githubnext/projections-renderer-kit/react.css'
import './styles.css'
import {mountRenderer} from '@githubnext/projections-renderer-kit/react'
import {LanguageServerView} from './view.js'
import {languageServerNouns} from './summary.js'
import {accepts} from './accepts.js'
import {describe} from './document.js'

// What a payload type carries is opened on a selected message, never drawn as relationships of its own.
mountRenderer(LanguageServerView, {
  name: 'language-server',
  accepts,
  capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'side-by-side'], drawsRelationships: false, changesScope: true},
  nouns: languageServerNouns,
  // PROTOTYPE: the host draws the selected item's details from this document.
  details: describe,
})

// The language server's details module: a frame-free function of the extraction (or comparison) that says what the
// host's details surface shows for a message or a payload type. It imports no React and no DOM, so the Inspector, a
// VS Code tree, a pull-request comment or a test can call it without the renderer's frame.
import {comparisonModel, extractionModel} from '@githubnext/projections-renderer-kit'
import type {DescribeItem} from '@githubnext/projections-renderer-sdk/protocol'
import {describe} from './document.js'

export const describeItem: DescribeItem = (subject, id) => {
  const model =
    subject.mode === 'extraction' ? extractionModel(subject.extraction) : comparisonModel(subject.before, subject.after, subject.comparison)
  return describe({id, model, comparing: subject.mode === 'comparison'})
}

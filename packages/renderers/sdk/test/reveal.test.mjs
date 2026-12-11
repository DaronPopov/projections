import {test} from 'node:test'
import assert from 'node:assert/strict'
import {revealAlong} from '../dist/interactions/scroll.js'

// A document 4000px long in an 800px frame, scrolled to its top, that pads its top by 12px.
const frame = {scroll: 0, scrollSize: 4000, start: 0, size: 800, paddingStart: 12, paddingEnd: 0}

test('reveal leaves an item already in view where it is', () => {
  assert.deepEqual(revealAlong(frame, 100, 300), {hidden: false, value: 0})
})

test('reveal centres an item that fits in the frame, less its padding', () => {
  // 200px tall at 1000: centred in the 788px below the padding, its middle at 12 + 394.
  assert.deepEqual(revealAlong(frame, 1000, 1200), {hidden: true, value: 1100 - 406})
})

test('reveal shows an item taller than the frame from its start, at the padding', () => {
  // Centring the 1800px item would put its top 500px above the frame: only its sides would show.
  assert.deepEqual(revealAlong(frame, 1000, 2800), {hidden: true, value: 988})
  // Scrolled past it, the same: its start comes back to the padding.
  assert.deepEqual(revealAlong({...frame, scroll: 3200}, -2200, -400), {hidden: true, value: 988})
})

test('reveal counts what the scroll padding covers as hidden', () => {
  // Under a 100px overlay, an item at 20–120 isn't shown: it is centred in the 700px below the overlay.
  const overlaid = {...frame, scroll: 1000, paddingStart: 100}
  assert.deepEqual(revealAlong(overlaid, 20, 120), {hidden: true, value: 1000 + 70 - (100 + 350)})
})

test('reveal keeps within the scroll range', () => {
  assert.deepEqual(revealAlong(frame, 3500, 3990), {hidden: true, value: 3200})
  // Starting 5px down the document, it can only scroll to the top.
  assert.deepEqual(revealAlong({...frame, scroll: 500}, -495, 505), {hidden: true, value: 0})
})

// What a counted header says it lists, and what its element visibly lists (probe call `headerCounts`).
import type {HeaderCount} from '../types.js'
import {describe} from './paint.js'

/** The kit's markers (renderer kit `counts.ts`): a counted element, the label that shows its count, and what it lists. */
const counted = 'data-projections-count'
const countLabel = 'data-projections-count-label'
const listed = 'data-projections-listed'
const countOf = 'data-projections-count-of'
const countTotal = 'data-projections-count-total'
const countSource = 'data-projections-count-source'

/** Whether an element is drawn: it takes room, and neither it nor an ancestor is hidden, transparent or out of the view. */
function shown(element: Element): boolean {
  if (element.closest('[inert], [hidden]')) return false
  if (!element.getClientRects().length) return false
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true})
  }
  for (let at: Element | null = element; at; at = at.parentElement) {
    const style = getComputedStyle(at)
    if (style.visibility === 'hidden' || style.opacity === '0' || style.display === 'none') return false
  }
  return true
}

/** The IDs an attribute names, as a JSON array of strings (an ID may hold spaces); none if it isn't one. */
function ids(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** How many items one listed element stands for (`data-projections-listed`): 1 unless it says. */
function stands(element: Element): number {
  const value = Number(element.getAttribute(listed) ?? '1')
  return Number.isFinite(value) && value >= 0 ? value : 1
}

/**
 * Every counted element the document draws, each with the count its header shows and how many items it visibly lists:
 * the listed elements inside it, not inside a listed or counted element of their own within it, each standing for its
 * `data-projections-listed` items; or, for an element that names what it counts (`data-projections-count-of`, a graph
 * tray whose cards aren't inside it), those of the items it names that are drawn.
 */
export function headerCounts(): HeaderCount[] {
  return [...document.querySelectorAll(`[${counted}]`)].flatMap(element => {
    if (!shown(element)) return []
    const count = Number(element.getAttribute(counted))
    const label = element.querySelector(`[${countLabel}]`)
    // Its heading without the count it shows.
    const heading = element.querySelector('h1, h2, h3, h4, h5, h6')?.textContent
    const title = (heading?.replace(label?.textContent ?? '', '') ?? element.getAttribute('aria-label') ?? '').trim()
    const named = element.getAttribute(countOf)
    let items = 0
    const listedIds: string[] = []
    if (named !== null) {
      for (const id of ids(named)) {
        const drawn = [
          ...document.querySelectorAll(`[data-entity-id="${CSS.escape(id)}"], [data-graph-synthetic="${CSS.escape(id)}"]`),
        ].some(shown)
        if (drawn) items += 1
      }
    } else {
      for (const item of element.querySelectorAll(`[${listed}]`)) {
        // The nearest counted or listed element around it is this one: an item a nested list or card holds is its own.
        if (item.parentElement?.closest(`[${counted}], [${listed}]`) !== element) continue
        if (!shown(item)) continue
        items += stands(item)
        const id = item.getAttribute('data-entity-id')
        if (id !== null) listedIds.push(id)
      }
    }
    return [
      {
        element: describe(element),
        title,
        count,
        ...(label ? {label: label.textContent.trim()} : {}),
        listed: items,
        ...(element.hasAttribute(countTotal)
          ? {
              total: Number(element.getAttribute(countTotal)),
              source: ids(element.getAttribute(countSource) ?? '[]'),
              listedIds,
            }
          : {}),
      },
    ]
  })
}

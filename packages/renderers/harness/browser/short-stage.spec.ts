import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * Compact examples open whole in a short, wide stage that fills its frame: 1056 by 520, about a carousel slide's at a
 * 1280 px window. A host that draws a slide in a fixed stage like this one can't scroll it, so nothing in the
 * renderer's document may scroll vertically here, in the diff or at either end (Before and After). (A host may instead
 * size a slide's frame to its content and scale it down to fit, as the hosted site's carousel does; then no height
 * scrolls.) `opens-fitted` lets a large view open at the text floor and scroll; these scenarios promise more, so a card
 * that grows (a matrix laid out down the side instead of across, say) fails here rather than on a host's homepage.
 */
const cases = ['github-actions/delivery', 'github-actions/build', 'dependency-injection/orders']

const stage = {width: 1056, height: 520}

for (const key of cases) {
  test(`${key}: opens whole in a short, wide stage, with nothing to scroll`, async ({page}, info) => {
    test.skip(info.project.name !== 'chromium-desktop', 'The stage is a fixed size; one engine measures it.')
    // The diff, then each end as a progress presentation draws it (Before at 0, After at 1); a diff never seeks.
    const presentations = [
      {name: 'the diff', comparisonMode: 'diff', progress: 1},
      {name: 'Before', comparisonMode: 'animated', progress: 0},
      {name: 'After', comparisonMode: 'animated', progress: 1},
    ] as const
    for (const {name, comparisonMode, progress} of presentations) {
      const opened = await openStage(page, harnessInspector(), {scenario: key, ...stage, progress, comparisonMode})
      const scrolling = () =>
        opened.frame.locator('body').evaluate(() =>
          [...new Set([document.scrollingElement, ...document.querySelectorAll('*')])]
            .filter((element): element is Element => {
              if (!element || element.scrollHeight <= element.clientHeight + 1) return false
              if (element === document.scrollingElement) return true
              return ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)
            })
            .map(
              element =>
                `${element.tagName.toLowerCase()}.${[...element.classList].join('.')} ${element.scrollHeight}>${element.clientHeight}`,
            ),
        )
      // A renderer may draw before its stage settles to the frame's height, so this waits for the fit.
      await expect.poll(scrolling, {message: `${key}, ${name}, scrolls vertically`, timeout: 3000}).toEqual([])
      await opened.iframe.screenshot({path: info.outputPath(`${key.replace('/', '--')}-${name.replace(' ', '-')}.png`)})
    }
  })
}

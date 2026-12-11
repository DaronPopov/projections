// The scale a stage first fits its content at, before the host answers with the height it gives the frame.
import {rendererLimits} from '@githubnext/projections-renderer-sdk/protocol'
import {fitScale, type FitOptions} from '../fit.js'

/**
 * The fit for content of `size` on a stage measured at `measured` (CSS px), with `down` px of padding above and below:
 * none until both are measured; content at its own size on a stage with no width (a hidden frame); in a content-sized
 * host, the width's fit (the host gives the frame the height it reports); on a stage with no height yet (an offscreen
 * frame laid out before its pane), the width's fit too, never collapsing the content; else the fit to both.
 */
export function stageFit(
  size: {width: number; height: number} | undefined,
  measured: {width: number; height: number} | undefined,
  contentSized: boolean,
  down: number,
  {padding, maxScale}: Required<Pick<FitOptions, 'padding' | 'maxScale'>>,
): {scale: number; widthFirst: number} | undefined {
  if (!measured || !size || size.width <= 0 || size.height <= 0) return undefined
  if (measured.width <= 0) return {scale: maxScale, widthFirst: maxScale}
  if (contentSized) return fitScale(size, {width: measured.width, height: rendererLimits.maxHeight}, {padding, maxScale})
  if (measured.height <= down) {
    const {widthFirst} = fitScale(size, measured, {padding, maxScale})
    return {scale: widthFirst, widthFirst}
  }
  return fitScale(size, measured, {padding, maxScale})
}

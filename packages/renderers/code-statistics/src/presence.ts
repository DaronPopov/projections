// When a language's slot, fading in or out, is interactive: the one rule the share ring and the bars both apply.
import {interactivePresence} from './constants.js'

/** Whether a slot at this presence takes focus and is exposed to assistive technology: from `interactivePresence`. */
export const isInteractive = (presence: number): boolean => presence >= interactivePresence

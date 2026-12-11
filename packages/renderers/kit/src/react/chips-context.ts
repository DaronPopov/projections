import {createContext} from 'react'
import type {TextFont} from './type.js'

/** Whether a chip is in a `Chips` list, whose lines keep a growing chip's room instead of the chip itself. */
export const ChipsContext = createContext(false)

/**
 * The font the renderer declared for the chips' labels in a `ValueList` of chips (its `font`, or `code`): each label is
 * marked with it (`declaredFont`), so the `code-font` check takes it at its word, while the label itself stays the
 * caller's text, which `Chip` draws as data text (`chipLabel`).
 */
export const DeclaredChipFontContext = createContext<TextFont | undefined>(undefined)

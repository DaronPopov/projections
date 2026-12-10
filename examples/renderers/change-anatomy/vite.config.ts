import {defineConfig} from 'vite'
import {rendererConfig} from '@githubnext/projections-sdk/vite'

// The build generates the entry: the kit's shell mounts `View` from src/view.tsx with these capabilities.
export default defineConfig({
  ...rendererConfig({
    view: 'src/view.tsx',
    name: 'change-anatomy',
    title: 'Change anatomy',
    handles: [],
    // A prototype: diff, the mode a comparison opens in, only.
    comparisonModes: ['diff'],
  }),
  esbuild: {jsx: 'automatic'},
})

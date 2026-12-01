import {defineConfig} from 'vite'
import {rendererConfig} from '@githubnext/projections-renderer-sdk/vite'
import {accepts} from './src/accepts.js'

export default defineConfig({
  ...rendererConfig({
    entry: 'src/main.tsx',
    name: 'language-server',
    accepts,
    title: 'Language server',
    handles: ['language-server'],
    comparisonModes: ['diff', 'side-by-side'],
  }),
  esbuild: {jsx: 'automatic'},
})

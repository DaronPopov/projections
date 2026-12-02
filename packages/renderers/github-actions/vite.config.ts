import {defineConfig} from 'vite'
import {rendererConfig} from '@githubnext/projections-renderer-sdk/vite'
import {accepts} from './src/accepts.js'

export default defineConfig({
  ...rendererConfig({
    entry: 'src/main.tsx',
    name: 'github-actions',
    accepts,
    title: 'GitHub Actions',
    handles: ['github-actions'],
    comparisonModes: ['side-by-side', 'diff'],
  }),
  esbuild: {jsx: 'automatic'},
})

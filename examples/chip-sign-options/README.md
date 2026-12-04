# Chip sign options (prototype)

This throwaway scenario compares three ways to draw signs on the kit's `Chip`.
It uses the actual kit components and default light-theme tokens, in a small
Hugo-like template-functions timeline rather than the full host. The old
function fades out as the new function fades in; the unchanged function never
gets a sign slot. The prototype deliberately illustrates tradeoffs, not a fix.

- A reserves the sign's space for changed chips and fades the sign in and out.
- B fades the sign and grows or shrinks its space with progress.
- C reserves the sign's space and keeps the sign visible at both endpoints.

After installing the repository dependencies, run
`npm run tools -- build packages/renderers/sdk`,
`npm run build --workspace @githubnext/projections-renderer-kit`, then
`node examples/chip-sign-options/render.mjs`. It renders the four PNGs using
local Chrome at device scale factor 2 and checks the sign opacity and
changed-chip widths. `CHROME_PATH` selects another Chrome binary. The
measurements are prototype-specific, not the host's automated checks.

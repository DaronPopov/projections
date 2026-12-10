# Test coverage

`npm run tools -- test --coverage` measures the line, branch and function
coverage of every renderer workspace's Node tests (`packages/renderers/*`: the
SDK, kit, testing package and built-in renderers);
`npm run tools -- test <workspace> --coverage` measures one workspace, renderer
or not. It runs the tests as `tools test` does, with V8's own coverage recording
(`NODE_V8_COVERAGE`, no instrumentation or extra test framework), maps what ran
back to the workspace's `src/` through the source maps its builds write, and
prints a table per workspace. A source file no test loads counts as wholly
uncovered, and only lines the build emits code for count: blank lines, comments
and types are neither covered nor uncovered. Branches are V8's blocks, as in c8.
Reports go to `coverage/`, which git ignores: `coverage/summary.md` (the table
and each workspace's least-covered files), `coverage/summary.json` and, per
workspace, `coverage/<workspace>/index.html` and `lcov.info`.

It measures the Node tests alone. The renderer harness and the scenario checks
run renderers in Chromium and WebKit as bundles built without source maps, so
the code only they exercise (views, canvases, browser measurement) shows as
uncovered here. Coverage makes the tests two to three times slower.

CI's `renderer-coverage` job runs it when a change touches a renderer workspace,
and on every full run. It only reports: the table goes to the run's summary, the
reports to the `renderer-coverage` artifact, and no threshold applies yet.

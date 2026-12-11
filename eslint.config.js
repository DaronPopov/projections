import {readFileSync, readdirSync} from 'node:fs'
import js from '@eslint/js'
import eslintReact from '@eslint-react/eslint-plugin'
import {createTypeScriptImportResolver} from 'eslint-import-resolver-typescript'
import importX from 'eslint-plugin-import-x'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'
import regexp from 'eslint-plugin-regexp'
import unicorn from 'eslint-plugin-unicorn'
import globals from 'globals'
import {defineConfig} from 'eslint/config'
import tseslint from 'typescript-eslint'
import {consideredPlugin} from './tools/scripts/considered-rule.mjs'
import {constantsPlugin} from './tools/scripts/constants-rule.mjs'
import {engineContracts, engineContractsRule} from './tools/scripts/engine-contracts.mjs'
import {schemaContracts} from './tools/scripts/schema-contracts.mjs'
import {lifecycleFiles, machinesPlugin} from './tools/scripts/check-machines/lifecycle-rule.mjs'

// Vendored shadcn/ui components: each with a pristine base in upstream/, which test/shadcn.test.mjs reproduces it from.
const shadcn = 'packages/host/core/src/ui/components'
const vendored = readdirSync(`${import.meta.dirname}/${shadcn}/upstream`)
  .filter(file => file.endsWith('.json') && file !== 'manifest.json')
  .map(file => `${shadcn}/${file.replace(/\.json$/u, '.tsx')}`)

// Workspace directories (a single trailing `/*` level is a glob, as in tools/scripts/lint.mjs).
const {workspaces} = JSON.parse(readFileSync(`${import.meta.dirname}/package.json`, 'utf8'))

// The workspaces whose source is React.
const react = [
  'packages/{schemas,machine,cli,integrations/vscode}/src/**/*.{ts,tsx}',
  'packages/host/{core,vscode-ui,inspector}/src/**/*.{ts,tsx}',
  'packages/{engine,renderers,extractors}/*/src/**/*.{ts,tsx}',
  'examples/renderers/*/src/**/*.{ts,tsx}',
  'tools/storybook/{src,stories,harness}/**/*.{ts,tsx}',
]

// No text heuristics (AGENTS.md#invariants): the SDK's and the kit's classifiers and word rules, which ESLint stops
// shipped code importing, by package, facade or relative path.
const textHeuristics = [
  'readsAsProse',
  'readsAsWords',
  'codeIn',
  'humanizeKind',
  'kindWords',
  'pluralWord',
  'adjectivalKind',
  'sentenceCase',
  'pluralKind',
  'identifierParts',
  'entityKindLine',
]
const textHeuristicMessage =
  'No text heuristics: take a font, casing or wording from what the extraction, vocabulary or definition declares (a label format, a kind noun), else a fixed default (AGENTS.md#invariants).'
const guessedCodeMessage =
  'No text heuristics: let the producer mark code (Prose reads backtick spans) instead of guessing it (AGENTS.md#invariants).'

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/storybook-static/**',
      'tools/storybook/static/**',
      '**/target/**',
      '**/node_modules/**',
      '**/fixtures/**',
      '**/bin/**',
      '**/obj/**',
      '**/.data/**',
      '**/.venv/**',
      '**/__pycache__/**',
      '**/test-results/**',
      '**/.vscode-test/**',
      // Scaffolding templates are checked filled in: the CLI's browser test
      // builds and checks a scaffolded renderer with its own TypeScript setup.
      'packages/cli/templates/renderer/**',
      // Generated from packages/sdk/src/extractor.ts, which is linted.
      'packages/cli/node/extractor.mjs',
      '**/playwright-report/**',
      // Build and test output, as the .gitignore files list it.
      '**/pkg/**',
      'packages/engine/js/artifacts/**',
      'packages/sdk/vendor/**',
      'packages/integrations/vscode/.package/**',
      'packages/extractors/typescript-support/.runtime-*/**',
      'tools/storybook/screenshots/**',
      ...vendored,
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  regexp.configs['flat/recommended'],
  {
    languageOptions: {
      globals: {...globals.node, ...globals.browser},
      parserOptions: {
        // Each file's nearest tsconfig.json: a workspace's own, or its browser/ or test/ one.
        projectService: {
          // Configuration beside a workspace's tsconfig.json, which compiles only src.
          allowDefaultProject: [
            'examples/renderers/minimal/playwright.config.ts',
            'packages/cli/playwright.config.ts',
            'packages/host/core/playwright.config.ts',
            'packages/host/inspector/playwright.config.ts',
            'packages/host/vscode-ui/playwright.config.ts',
            'packages/host/inspector/vite.config.ts',
            'packages/host/core/build/*.d.mts',
            'packages/host/core/scripts/*.d.mts',
          ],
          defaultProject: 'tsconfig.base.json',
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 12,
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Tuned: each option allows one well-defined idiom and nothing else (docs/maintainers/linting.md).
      '@typescript-eslint/restrict-template-expressions': ['error', {allowNumber: true}],
      '@typescript-eslint/no-confusing-void-expression': ['error', {ignoreArrowShorthand: true}],
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            {
              from: 'package',
              package: 'node:test',
              name: ['test', 'it', 'describe', 'suite', 'before', 'after', 'beforeEach', 'afterEach'],
            },
          ],
        },
      ],
      '@typescript-eslint/strict-boolean-expressions': ['error', {allowNullableString: true, allowNullableBoolean: true}],
      '@typescript-eslint/prefer-promise-reject-errors': ['error', {allowThrowingUnknown: true}],
      '@typescript-eslint/no-use-before-define': ['error', {functions: false, classes: false, typedefs: false, ignoreTypeReferences: true}],
      '@typescript-eslint/class-methods-use-this': ['error', {ignoreClassesThatImplementAnInterface: true, ignoreOverrideMethods: true}],
      '@typescript-eslint/no-shadow': ['error', {ignoreTypeValueShadow: true, ignoreFunctionTypeParameterNameValueShadow: true}],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/require-array-sort-compare': ['error', {ignoreStringArrays: true}],
      '@typescript-eslint/parameter-properties': ['error', {prefer: 'class-property'}],
      '@typescript-eslint/method-signature-style': ['error', 'property'],
      '@typescript-eslint/consistent-type-imports': ['error', {fixStyle: 'inline-type-imports'}],
      '@typescript-eslint/consistent-type-exports': ['error', {fixMixedExportsWithInlineTypeSpecifier: true}],
      '@typescript-eslint/consistent-return': 'error',
      '@typescript-eslint/default-param-last': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-loop-func': 'error',
      '@typescript-eslint/no-unsafe-type-assertion': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/strict-void-return': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // The TypeScript versions above replace these.
      'no-unused-vars': 'off',
      'consistent-return': 'off',
      curly: ['error', 'multi-line'],
      eqeqeq: ['error', 'always'],
      // The u flag: strict escapes, and code points rather than UTF-16 halves (docs/maintainers/linting.md).
      'regexp/require-unicode-regexp': 'error',
      // `!!value` narrows `value` in TypeScript; `Boolean(value)` doesn't.
      'no-implicit-coercion': ['error', {allow: ['!!']}],
      ...Object.fromEntries(
        [
          'array-callback-return',
          'default-case-last',
          'grouped-accessor-pairs',
          'guard-for-in',
          'logical-assignment-operators',
          'no-alert',
          'no-caller',
          'no-constructor-return',
          'no-eval',
          'no-extend-native',
          'no-extra-bind',
          'no-labels',
          'no-lone-blocks',
          'no-lonely-if',
          'no-multi-assign',
          'no-new',
          'no-new-func',
          'no-new-wrappers',
          'no-object-constructor',
          'no-param-reassign',
          'no-promise-executor-return',
          'no-proto',
          'no-return-assign',
          'no-script-url',
          'no-self-compare',
          'no-sequences',
          'no-template-curly-in-string',
          'no-unassigned-vars',
          'no-unmodified-loop-condition',
          'no-unneeded-ternary',
          'no-unreachable-loop',
          'no-useless-assignment',
          'no-useless-call',
          'no-useless-computed-key',
          'no-useless-concat',
          'no-useless-rename',
          'no-useless-return',
          'no-var',
          'object-shorthand',
          'operator-assignment',
          'prefer-arrow-callback',
          'prefer-const',
          'prefer-exponentiation-operator',
          'prefer-numeric-literals',
          'prefer-object-has-own',
          'prefer-object-spread',
          'prefer-regex-literals',
          'prefer-rest-params',
          'prefer-spread',
          'prefer-template',
          'preserve-caught-error',
          'radix',
          'symbol-description',
          'yoda',
        ].map(rule => [rule, 'error']),
      ),
    },
  },
  {
    // Shipped libraries and UIs report through their callers, not the console; CLIs, scripts and tests print by design.
    files: ['packages/**/src/**/*.{ts,tsx}'],
    ignores: ['packages/integrations/github-action/**'],
    rules: {'no-console': 'error'},
  },
  {
    // What Considered measures (.considered.yaml) has to be readable by its scc provider (tools/scripts/considered-rule.mjs).
    plugins: {considered: consideredPlugin},
    rules: {'considered/regex-backtick': 'error'},
  },
  {
    // Tests of GitHub Actions workflows, of prose about template literals and of lint rules on code that has them: the
    // literal `${` text is what they check.
    files: [
      'packages/cli/test/release.test.mjs',
      'packages/integrations/github-action/test/action.test.mjs',
      'packages/renderers/agentic-workflows/test/agentic-workflows.test.mjs',
      'packages/schemas/test/prose.test.mjs',
      'tools/scripts/engine-contracts.test.mjs',
    ],
    rules: {'no-template-curly-in-string': 'off'},
  },
  {
    // JavaScript has no annotations, so type-aware rules would only report `any`; every other rule still applies.
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Decisions the engine owns (tools/scripts/engine-contracts.mjs): the code outside it asks the engine.
    files: ['**/src/**/*.{ts,tsx,js,mjs}', 'tools/**/*.{ts,tsx,js,mjs}'],
    // Renderers apply them too: they can't reach the engine from their sandboxed frames, so they read the review a host
    // gives them (`init.review`).
    ignores: ['packages/engine/**', 'tools/scripts/engine-contracts.test.mjs'],
    rules: {'no-restricted-syntax': engineContractsRule},
  },
  {
    // Shapes the schemas own (tools/scripts/schema-contracts.mjs): the VS Code extension takes their types and decoders
    // from `@githubnext/projections-schemas` rather than declaring its own. Beside the engine's contracts, which this
    // entry replaces for these files.
    files: ['packages/integrations/vscode/src/**/*.ts'],
    rules: {'no-restricted-syntax': ['error', ...engineContracts, ...schemaContracts()]},
  },
  {
    // Hosts should use host core's `rendererCatalog` so callers share in-flight requests and failed loads report their
    // error and retry instead of looking like an empty catalog.
    files: ['**/*.{ts,tsx,js,mjs}'],
    ignores: [
      'packages/host/core/**',
      // Re-exports `loadRendererCatalog` alongside `rendererCatalog` for hosts wrapping a custom request.
      'packages/host/inspector/src/mount.tsx',
      '**/test/**',
      '**/browser/**',
      '**/*.{test,spec}.*',
      'tools/storybook/harness/**',
      'packages/renderers/testing/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Only from host core: the Inspector's mount re-exports it for hosts that wrap it in `rendererCatalog`, and
          // they import that module whole.
          name: '@githubnext/projections-host',
          importNames: ['loadRendererCatalog'],
          message: 'Use rendererCatalog(...).load() instead of loadRendererCatalog so load failures are reported and retried.',
        },
      ],
    },
  },
  {
    // No text heuristics (AGENTS.md#invariants): what ships never picks a font, casing or wording by what text looks
    // like, nor by word lists or English rules (`textHeuristics`, above). The uses and re-exports left are recorded
    // debt (docs/design/text-heuristics-audit.md) and only step down. A separate rule from `no-restricted-imports`, so
    // neither block's options replace the other's.
    files: ['packages/**/src/**/*.{ts,tsx}', 'examples/renderers/**/src/**/*.{ts,tsx}'],
    ignores: ['packages/renderers/testing/**', 'packages/renderers/harness/**', 'packages/sdk/src/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...[
              '@githubnext/projections-renderer-sdk',
              '@githubnext/projections-renderer-sdk/presentation',
              '@githubnext/projections-renderer-kit',
              '@githubnext/projections-host',
              '@githubnext/projections-sdk/renderer',
              '@githubnext/projections-sdk/kit',
            ].map(name => ({name, importNames: textHeuristics, message: textHeuristicMessage})),
            ...['@githubnext/projections-renderer-kit/react', '@githubnext/projections-sdk/kit/react'].map(name => ({
              name,
              importNames: ['IdentifierText'],
              message: guessedCodeMessage,
            })),
          ],
          // Within the SDK and the kit, the same names by relative path from the modules that define them
          // (`../../card-text.js`). Not any relative path: `importNames` flags every `export *`.
          patterns: [
            {
              regex: String.raw`^\.{1,2}/(.*/)?(kind-nouns|code-text|card-text|counts|identifiers)\.js$`,
              importNames: textHeuristics,
              message: textHeuristicMessage,
            },
            {regex: String.raw`^\.{1,2}/(.*/)?identifiers\.js$`, importNames: ['IdentifierText'], message: guessedCodeMessage},
          ],
        },
      ],
    },
  },
  {
    // The Rules of Hooks and the React Compiler's rules (refs, purity, immutability, set-state-in-effect…), all errors.
    files: react,
    plugins: {'react-hooks': reactHooks},
    rules: Object.fromEntries(Object.keys(reactHooks.configs['recommended-latest'].rules).map(rule => [rule, 'error'])),
  },
  {
    // What the React Compiler's rules don't cover: leaked listeners and timers, unstable context values and default
    // props, conditions that render `0`, index keys, and the APIs React 19 replaces (docs/maintainers/linting.md).
    files: react,
    // The extractors aren't React, and NestJS has a `forwardRef` of its own.
    ignores: ['packages/extractors/**'],
    plugins: {'@eslint-react': eslintReact},
    rules: Object.fromEntries(
      [
        'no-leaked-conditional-rendering',
        'no-unstable-context-value',
        'no-unstable-default-props',
        'no-array-index-key',
        'web-api-no-leaked-event-listener',
        'web-api-no-leaked-timeout',
        'dom-no-flush-sync',
        'no-context-provider',
        'no-forward-ref',
        'no-use-context',
      ].map(rule => [`@eslint-react/${rule}`, 'error']),
    ),
  },
  {
    // Accessibility of the hosts' and renderers' markup: semantic elements, keyboard support for what responds to the
    // mouse, and a name for every control.
    files: ['**/*.tsx'],
    ...jsxA11y.flatConfigs.strict,
    rules: {
      ...jsxA11y.flatConfigs.strict.rules,
      // Its label may be text a few elements in: a table header's button's code, a heading's prose.
      'jsx-a11y/control-has-associated-label': [
        'error',
        {...jsxA11y.flatConfigs.strict.rules['jsx-a11y/control-has-associated-label'][1], depth: 4},
      ],
      // A tab panel, a window splitter (a focusable separator) and a scrollable region take focus in the ARIA patterns.
      'jsx-a11y/no-noninteractive-tabindex': ['error', {roles: ['tabpanel', 'separator', 'region']}],
      // A component's `autoFocus` prop is its own API: the pane that takes focus when asked to (focus moves on purpose).
      'jsx-a11y/no-autofocus': ['error', {ignoreNonDOM: true}],
    },
  },
  {
    // Imports between modules and packages: cycles, duplicate and redundant imports, and packages a workspace uses
    // without declaring. TypeScript already reports imports that don't resolve, so no rule here repeats that.
    plugins: {'import-x': importX},
    settings: {
      'import-x/extensions': ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
      'import-x/parsers': {'@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts']},
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          // Each workspace's tsconfig.json and its browser/ and test/ ones; a file resolves through the one including it.
          project: workspaces.flatMap(workspace => [`${workspace}/tsconfig.json`, `${workspace}/{browser,test}/tsconfig.json`]),
          noWarnOnMultipleProjects: true,
        }),
      ],
      // The VS Code host provides it to the extension at run time.
      'import-x/core-modules': ['vscode'],
    },
    rules: {
      // Type-only imports don't count: they're erased, so they can't make modules evaluate in the wrong order.
      'import-x/no-cycle': ['error', {ignoreExternal: true}],
      'import-x/no-self-import': 'error',
      'import-x/no-duplicates': ['error', {'prefer-inline': true}],
      'import-x/no-useless-path-segments': 'error',
      'import-x/no-mutable-exports': 'error',
      'import-x/first': 'error',
      'import-x/no-extraneous-dependencies': 'error',
    },
  },
  {
    // What ships imports only its dependencies and peer dependencies; tests, specs, scripts and configuration may also
    // use development ones. Workspaces that bundle their build declare what they bundle as development dependencies:
    // the SDK bundles the internal workspaces, the VS Code extension everything but `vscode`, and the TypeScript helper
    // replaces `typescript` with the examined repository's own installation.
    files: ['packages/**/src/**'],
    ignores: ['packages/sdk/**', 'packages/integrations/vscode/**', 'packages/extractors/typescript-support/**'],
    rules: {'import-x/no-extraneous-dependencies': ['error', {devDependencies: false}]},
  },
  {
    // The renderers' and the kit's browser suites run in the renderer harness, so they import it and what it declares
    // (as npm run check:boundaries allows).
    files: ['packages/renderers/*/browser/**'],
    rules: {
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          packageDir: [`${import.meta.dirname}/packages/renderers/harness`],
          whitelist: ['@githubnext/projections-renderer-harness'],
        },
      ],
    },
  },
  {
    // eslint-plugin-unicorn's rules that find bugs and footguns: mutating sorts, coercing globals, lost error types, wrong
    // DOM and promise APIs. Its stylistic rules stay off (docs/maintainers/linting.md#eslint-plugin-unicorn).
    plugins: {unicorn},
    rules: {
      'unicorn/prefer-export-from': ['error', {checkUsedVariables: false}],
      ...Object.fromEntries(
        [
          'consistent-assert',
          'error-message',
          'new-for-builtins',
          'no-array-reverse',
          'no-array-sort',
          'no-await-in-promise-methods',
          'no-instanceof-builtins',
          'no-invalid-remove-event-listener',
          'no-new-array',
          'no-single-promise-in-promise-methods',
          'no-typeof-undefined',
          'no-unnecessary-await',
          'no-useless-fallback-in-spread',
          'no-useless-promise-resolve-reject',
          'no-useless-spread',
          'no-useless-switch-case',
          'prefer-add-event-listener',
          'prefer-array-find',
          'prefer-array-flat-map',
          'prefer-array-index-of',
          'prefer-array-some',
          'prefer-at',
          'prefer-global-this',
          'prefer-includes',
          'prefer-node-protocol',
          'prefer-number-properties',
          'prefer-regexp-test',
          'prefer-set-has',
          'prefer-string-replace-all',
          'prefer-structured-clone',
          'prefer-type-error',
          'require-array-join-separator',
          'text-encoding-identifier-case',
          'throw-new-error',
        ].map(rule => [`unicorn/${rule}`, 'error']),
      ),
    },
  },
  {
    // innerText lays the page out to read it: shipped code reads textContent. Browser tests read what is rendered.
    files: ['packages/**/src/**/*.{ts,tsx}'],
    rules: {'unicorn/prefer-dom-node-text-content': 'error'},
  },
  {
    // A fixed sleep is too long on a fast machine and too short on a slow one (docs/maintainers/linting.md#rules-of-our-own).
    files: ['**/*.{ts,tsx,js,mjs}'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'waitForTimeout',
          message:
            'Wait for what the test needs: expect(…).toPass / expect.poll, a web-first assertion, waitForFunction with a function, or an event.',
        },
      ],
    },
  },
  {
    // A decision is a named rule (a helper, a lookup table, a function that returns early), not a chain of ternaries
    // (docs/maintainers/linting.md#rules-of-our-own). Tests too: a test's expectation should read as plainly as the code.
    files: ['**/*.{ts,tsx}'],
    rules: {'no-nested-ternary': 'error'},
  },
  {
    // Sizes, thresholds, limits and timings are named and documented in a constants file (tools/scripts/constants-rule.mjs).
    // Tests, their Playwright helpers and fixtures, stories and configuration state their numbers where they use them;
    // the screenshot sources under docs/ are sample projects.
    files: ['**/*.{ts,tsx}'],
    ignores: [
      '**/test/**',
      '**/tests/**',
      '**/browser/**',
      '**/playwright/**',
      '**/fixtures.ts',
      '**/*.{test,spec}.{ts,tsx}',
      '**/*.stories.{ts,tsx}',
      'tools/storybook/stories/**',
      '**/*.config.ts',
      '**/*.d.{ts,mts}',
      'docs/**',
    ],
    plugins: {constants: constantsPlugin},
    rules: {'constants/no-bare-numbers': 'error'},
  },
  {
    // Lifecycles are explicit state machines (docs/guides/state-machines.md). A warning here; npm run check:machines
    // fails when a file gains one over tools/scripts/check-machines/baseline.json.
    files: lifecycleFiles,
    plugins: {machines: machinesPlugin},
    rules: {'machines/lifecycle': 'warn'},
  },
)

---
section: fixes
---

- **`nestjs-di` loads `.tsx`, `.cts` and `.mts` sources** (#PR). An application that required a `.tsx` file (a React Email template, say) failed to load with "Unexpected token" because only `.ts` files were compiled, and a CommonJS application's `.cts` files and decorated `.mts` files failed the same way. Every TypeScript source now compiles with the repository's own compiler, JSX as the tsconfig's `jsx`, `jsxImportSource`, `jsxFactory` and `jsxFragmentFactory` say. A `.tsx` file whose JSX the tsconfig leaves as written (`"jsx": "preserve"`, `"react-native"` or no `jsx` setting) stops the extraction with an error naming the file and the setting to change; one without JSX loads under any setting. Changes to `.tsx`, `.mts` and `.cts` files now count as relevant to a `nestjs-di` projection too. Thanks to @MrFruitDude for the report and minimal reproduction.

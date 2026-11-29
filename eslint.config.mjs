// ESLint for the TypeScript workspace (server, web, scripts, examples). Formatting is Prettier's job.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "var/**",
      ".runtime/**",
      ".tools/**",
      "contracts/**",
      "knowledge-base/**",
      "sources/**",
      "apps/web/public/**",
      "plans/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    languageOptions: { globals: globals.browser },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/main.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: String.raw`:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=/(?:^|\u002F)App(?:\.[jt]sx?)?$/i]`,
          message: "Only main.tsx may import App. Import UI and hooks from their own modules.",
        },
      ],
    },
  },
  {
    files: ["apps/server/**/*.ts", "scripts/**/*.{mjs,cjs,js}", "examples/**/*.{mjs,js}", "*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    // CoC7 reaches the platform only through the module SDK: of everything outside its folder
    // it imports apps/server/src/sdk/index.ts alone (packages such as fastify are fine), and it
    // keeps its data in ctx.storage, never ctx.db. Triangle Agency is not held to this yet.
    files: ["apps/server/src/coc7/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: String.raw`^\.\./(?!sdk/index\.js$)`,
              message: "CoC7 uses the platform only through the module SDK (../sdk/index.js).",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: String.raw`ImportExpression[source.value=/^\.\.\u002F(?!sdk\u002Findex\.js$)/]`,
          message: "CoC7 uses the platform only through the module SDK (../sdk/index.js).",
        },
        {
          selector: String.raw`TSImportType[argument.literal.value=/^\.\.\u002F(?!sdk\u002Findex\.js$)/]`,
          message: "CoC7 uses the platform only through the module SDK (../sdk/index.js).",
        },
      ],
      "no-restricted-properties": [
        "error",
        { object: "ctx", property: "db", message: "CoC7 keeps its data in ctx.storage." },
      ],
    },
  },
  {
    rules: {
      // The API layer deliberately handles loosely typed JSON in places.
      "@typescript-eslint/no-explicit-any": "off",
      // Chinese text and patterns use the full-width space (U+3000) on purpose.
      "no-irregular-whitespace": [
        "error",
        { skipStrings: true, skipRegExps: true, skipTemplates: true },
      ],
      // Input sanitizers strip control characters deliberately.
      "no-control-regex": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
    },
  },
);

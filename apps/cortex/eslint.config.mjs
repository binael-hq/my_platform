import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// ESLint flat config (ESLint 9): Next's official presets. core-web-vitals
// brings the Next, React, react-hooks, import and jsx-a11y rules; typescript
// adds the TS parser and typescript-eslint rules. (The previous hand-rolled
// config had no parser or `files` for .ts/.tsx, so `eslint .` silently skipped
// every TypeScript file.)
const eslintConfig = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Intent inputs that take nothing are declared as empty interfaces on
      // purpose (`export interface QueryListInput {}`), one named Input type per
      // intent per docs/Cortex-SubApp-Standard.md.
      "@typescript-eslint/no-empty-object-type": ["error", { allowInterfaces: "always" }],
      // A leading underscore marks a parameter the contract signature requires
      // but this implementation doesn't use (`_ctx`, `_emit`, `_props`, `_logic`).
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
    },
  },
  // ARCHITECTURE.md #67 — ONE place decides "who is acting, and may they act":
  // lib/acting-user.ts (getActingUser / assertMayAct; requireSession calls it).
  // Importing getCurrentUser directly would skip that gate, so it is allowed
  // only in the files below: the gate itself, the flows that must stay open to
  // a user who may not act (confirming, resending the link, signing in), and
  // the framework-free cores that run behind requireSession().
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@platform/auth",
              importNames: ["getCurrentUser"],
              message: "Use getActingUser from @/lib/acting-user (ARCHITECTURE.md #67).",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/lib/acting-user.ts",
      "src/lib/session.ts",
      "src/app/(auth)/confirm/route.ts",
      "src/app/(auth)/google-linked/route.ts",
      "src/app/(auth)/join/actions.ts",
      "src/app/(auth)/join/page.tsx",
      "src/app/(auth)/login/page.tsx",
      "src/app/(auth)/set-password/page.tsx",
      "src/app/(auth)/verify-email/actions.ts",
      "src/app/(auth)/verify-email/page.tsx",
      "src/lib/platform-admin-core.ts",
      "src/tools/staff/login-link-core.ts",
    ],
    rules: { "no-restricted-imports": "off" },
  },
  {
    ignores: [".next/**", "node_modules/**", "public/sw.js", "next-env.d.ts"],
  },
];

export default eslintConfig;

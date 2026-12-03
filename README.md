# GAB Project Manager

This monorepo hosts tooling for GAB's internal project management system.
Shared TypeScript, ESLint, and Prettier settings live in `packages/config`.

## Getting started

Use the latest Node.js 22 patch (`nvm install`) and pnpm 12.21.0. From the repository root, run:

```sh
pnpm install
```

## Commands

- `pnpm lint` and `pnpm typecheck` check the workspace.
- `pnpm format` formats files; `pnpm format:check` checks without writing.
- `pnpm dev`, `pnpm build`, and `pnpm test` run matching package scripts as applications are added.

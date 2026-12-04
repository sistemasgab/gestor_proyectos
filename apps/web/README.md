# GAB web

Run `pnpm --filter @gab/shared build`, start the API, then run `pnpm --filter @gab/web dev`. Open http://127.0.0.1:5173. Keep this origin in the API's trusted origins and use it for WEB_URL. Vite proxies both /api and /v1 to VITE_API_PROXY_TARGET (default http://127.0.0.1:4000) in dev and preview. The client uses first-party cookies. VITE_SENTRY_DSN is optional and public; set it at build time to enable minimal error events. Never put secrets in VITE_* variables.

Use apps/web as the Vercel project root, enable access to workspace packages, and build with `cd ../.. && pnpm turbo run build --filter=@gab/web` (output: dist relative to the project root). Replace both REPLACE-WITH-RAILWAY-API-HOST placeholders in vercel.json before deployment. Set WEB_URL and trusted origins to the actual HTTPS web origin. Keep API rewrites before the SPA fallback.

Routes are code-based and typed. The Input component is copied from shadcn/ui's new-york-v4 registry; its CSS variables follow the system light/dark preference. Reset links are generated imperatively and exist only in the open dialog, not in TanStack Query or browser storage.

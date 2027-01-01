# Hospital Ops Copilot: web app

The main interface: a Next.js dashboard with the copilot docked beside it. It runs in one of two modes,
selected at build time with `NEXT_PUBLIC_ENGINE`:

- `server` (default): data comes from the FastAPI service in the repository root.
- `browser`: data and the offline analyst run in the page from `src/engine`, a TypeScript port of the
  Python analytics. This is how the GitHub Pages demo is built. Parity tests (`src/engine/parity.test.ts`)
  compare it with fixtures exported from Python.

## Stack

| Concern | Choice |
|---|---|
| Framework | Next.js 16 (App Router) with React 19 |
| Language | TypeScript (strict) |
| Styling | Tailwind CSS v4, light and dark themes |
| Components | Radix UI (dialogs, popovers, sliders, tooltips), lucide icons, cmdk command palette |
| Data | TanStack Query; typed API client in `src/lib/api.ts` |
| Charts | Small SVG components (percentile strips, sparklines); Recharts for the Trends view, loaded on demand |
| Tests | Vitest (engine and parity); Storybook for components |

## Notes

- The copilot panel (`⌘J`) streams answers, shows which tools ran, lists sources (CMS report ID, fiscal
  period, fields) and marks whether every figure in the answer was found in the tool output.
- Hospital, year, peer group and view are kept in the URL, so a view can be shared.
- Each view is its own chunk; the copilot and command palette load on first use.
- In server mode, a small inline script starts the first view's requests before the bundle loads.

## Run

With the API running (`hoc api` from the repository root, port 8000):

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Set `NEXT_PUBLIC_API_URL` if the API is not at `http://localhost:8000`.

To run without the API, in browser mode, first export the data from the repository root with
`hoc export-web`, then:

```bash
NEXT_PUBLIC_ENGINE=browser npm run dev
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` / `npm run typecheck` | ESLint and TypeScript |
| `npm run data` | Export the browser dataset and parity fixtures (runs `hoc export-web`) |
| `npm test` | Vitest, including the parity suite |
| `npm run storybook` | Component workshop on port 6006 |

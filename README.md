# BioChef · website

The website of the [BioChef](https://github.com/ieeta-pt/biochef-app) project: open, signed bioinformatics tools that run in your browser as WebAssembly, and the BioChef agent, in development, that runs them next to the data.

**Live:** https://home.biochef.app/

The BioChef web app itself lives at https://biochef.app/, in [ieeta-pt/biochef-app](https://github.com/ieeta-pt/biochef-app).

## What's here

- **Why BioChef** · the problem, the solution and a comparison with traditional toolchains
- **Architecture** · the path a tool takes from a recipe to your browser, and every check on the way
- **Workflows** · how a workflow is built and tested, a demo video and 14 tutorials (`/workflows/tutorials/*`)
- **Tools** · every tool and operation in the signed catalogue, read from the registry at build time
- **Developers** · write a recipe, run the app or the agent, pull and verify a tool
- **Community** · roadmap, team, citation and repositories
- **News** · releases, publications and talks
- **Privacy** · the privacy notice of the BioChef LS Login test clients
- `llms.txt` (hand-written index) and `llms-full.txt` (generated at build time from every page by `integrations/llms-full.mjs`)

## The catalogue at build time

`src/utils/catalog.ts` reads the signed catalogue (`biochef-plugins-index:latest`) from registry.biochef.app and checks its ES256 signature with the key the web app pins. The Tools page, the counts on other pages and the architecture diagram come from it. If it cannot be read or does not check out, a local build falls back to the last known numbers and a CI build fails, so a deploy never publishes numbers it did not read.

## Tech

- [Astro 7](https://astro.build) (static site)
- [React 18](https://react.dev) (islands)
- [Tailwind CSS 4](https://tailwindcss.com) (via `@tailwindcss/vite`)
- Roboto and JetBrains Mono

## Develop locally

Requires Node.js 22.12 or later.

```bash
npm install
npm run dev      # serves at http://localhost:4321/
npm run build    # static build to dist/
npm run preview  # serve the production build
```

## Deploy

`.github/workflows/deploy.yml` builds the site with `npm ci && npm run build` and publishes `dist/` to GitHub Pages on every push to `main`, on manual runs, and every day at 05:00 UTC, so the catalogue numbers follow the registry.

## License

Site source: Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
BioChef code: Apache-2.0 (earlier web app code was MIT; see LICENSE-MIT in biochef-app).
BioChef paper: CC-BY 4.0 ([10.1186/s12859-026-06431-1](https://doi.org/10.1186/s12859-026-06431-1)).

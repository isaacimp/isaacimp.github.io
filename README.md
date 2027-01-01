# isaacmp.xyz

Plain static HTML website — zero build step required to edit or deploy.

```text
personal-website/
├── site/          ← the live website (deployed directly to GitHub Pages)
│   ├── index.html       Home
│   ├── heroes.html      Intellectual Heroes
│   ├── now.html         Now archive
│   ├── uses.html        Uses
│   ├── bookmarks.html   Bookmarks
│   ├── site.html        Site index
│   ├── writing/         Writing posts (optional Markdown in writing/posts/)
│   ├── projects/        Project pages
│   ├── health/          Health wiki (optional Markdown in health/notes/)
│   ├── reading/         Reading bookshelf app
│   └── assets/          CSS, JS, images, PDFs, downloads
├── drafts/        ← private drafts (gitignored)
└── tools/         ← optional local helpers (preview server, Markdown compilers, Hero Studio)
```

## Everyday workflows

- **Edit any page:** Open its `.html` (or CSS inside `site/assets/`) directly, save, and push.
- **Add a brand-new standalone page:** Drop `site/cool-idea/index.html` (or `site/cool-idea.html`) with whatever custom HTML/CSS/JS you want.
- **Preview locally:** `node tools/serve.js` → `http://localhost:8000`
- **Add a Writing post (optional Markdown):** Drop `.md` in `site/writing/posts/`, run `node tools/build-writing.js`.
- **Add a Health Wiki note (optional Markdown):** Drop `.md` in `site/health/notes/` (supports `[[wikilinks]]` and backlinks), run `node tools/build-health.js`.
- **Generate a Hero SVG:** Double-click `tools/Hero Studio.command` (or run `python3 tools/hero-studio.py --open`).

# isaacmp.xyz

Plain static HTML website — **zero build step required** to edit pages, create brand-new standalone pages, or deploy to GitHub Pages.

## Folder map (what you see = what goes live)

- `index.html` + `home.css` — Homepage (Cenotaph, Day/Night dome, orbital links)
- `heroes.html` + `heroes.css` — Intellectual Heroes poster deck (`img/heroes/*.svg`)
- `reading/` — Standalone visual bookshelf (`index.html`, `style.css`, `app.js`)
- `writing/` — Minimal essays (`page.css`) + optional Markdown sources in `writing/posts/`
- `projects/` — Minimal project pages (`page.css`)
- `health/` — Health wiki (`wiki.css`) + Markdown notes with `[[wikilinks]]` in `health/notes/`
- `now/index.html`, `uses.html`, `bookmarks.html`, `archive/index.html`, `site.html` — Plain HTML pages (`page.css`)
- `img/`, `pdfs/`, `downloads/` — Static files
- `drafts/` — Local gitignored drafts (never deployed)
- `tools/` — Optional helper scripts (never deployed)

## Everyday workflow

- **Preview locally:** `npm run dev` → opens at `http://localhost:8000`
- **Edit any page:** Open its `.html` or `.css` file, save, refresh browser, `git push`.
- **Create a totally different new page:** Make a new folder (e.g. `music/index.html` + `music/style.css`) and link to it — it's 100% isolated from the rest of the site.
- **Add a writing post (optional Markdown helper):** Write a `.md` file in `writing/posts/` and run `npm run writing` (or just write plain HTML directly in `writing/`).
- **Add a health wiki note:** Write a `.md` file in `health/notes/` (supports `[[wikilinks]]` & backlinks) and run `npm run health`.
- **Make a hero portrait SVG:** Double-click `Hero Studio.command` (or run `npm run studio`) — saves directly to `img/heroes/<slug>.svg` with no rebuild needed.

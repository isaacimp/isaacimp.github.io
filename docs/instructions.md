# Notes

## Layout
- `content/index.md` is your short homepage bio; the home template automatically pulls in your latest `now` entry, your projects, and your writing list
- `content/now.md` is your single `Now` log — just add a new `## YYYY-MM-DD` heading at the top in Obsidian and write underneath it
- `content/bookmarks.md` and `content/uses.md` are standalone markdown pages
- `content/writing/` and `content/projects/` hold one markdown file per item
- `reading/` is the standalone reading & media catalogue served at `/reading/` (backed by Cloudflare Workers + D1 SQLite; `library/` redirects to `/reading/`)
- `worker/` holds the Cloudflare Worker API (`worker/index.js`) and D1 SQLite schema (`worker/schema.sql`) deployed at `https://isaac-library.imorrisperrott.workers.dev`
- `content/site.json` holds your name, URL, location, email, David Deutsch maxim, nav links, and social links
- `content/img/` holds the Day/Night Cenotaph plates (`cenotaph-day.webp`, `cenotaph-night.webp`, plus `cenotaph-day.jpg` for Open Graph) and referenced photos; `content/pdfs/` holds PDFs
- `theme/style.css` is all the CSS, inlined into every built page
- `engine/build.js` reads `content/` and writes static HTML, `feed.xml`, and `sitemap.xml` into `dist/`

## How it works
- Front matter: `title`, `date`, `description`, `tags: [a, b]`
- Add `archived: true` to any project, writing piece, or page to move it off the homepage and main lists into `/archive/` while keeping its URL live
- Add `unlisted: true` (and `robots: "noindex, follow"`) to keep an early draft out of the homepage, `/writing/`, `/tags/`, `feed.xml`, and `sitemap.xml` while still keeping its URL alive
- Projects also use `url`, `download`, and `order`
- `[[word|explanation]]` in any markdown file renders an inline tooltip (hover, tap, or keyboard focus) and degrades cleanly to parentheticals in `feed.xml`
- Click the Cenotaph dome, click `Day / Night`, or press `d` to switch between Day (pure white) and Night (obsidian + starry dome)
- Push to `main` and GitHub Actions runs `node engine/build.js` and deploys `dist/`

## Commands
- `npm run dev` — local preview at `http://localhost:8000` (auto-rebuilds on save)
- `npm run build` — builds `dist/`

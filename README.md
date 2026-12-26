# isaacmp.xyz

Static personal website built from Markdown (`content/`) + plain HTML layouts (`layout/`) + standalone Cloudflare D1 reading page (`reading/`).

## Folder map

```text
content/     All your writing, projects, health wiki, now log, bio, links, images, PDFs, downloads
layout/      Plain HTML templates (home.html, archive.html, subpage.html, wiki.html) and style.css
reading/     Standalone /reading/ bookshelf app + its Cloudflare Worker (worker.js, schema.sql)
build.js     Builds dist/ and runs the local dev server (you rarely need to touch this)
```

## Where to change things

- **Post a Now update:** `content/now.md` (add a new `## YYYY-MM-DD` heading at the top)
- **Add / edit a project:** `content/projects/*.md` (add `archived: true` to move it to `/archive/`)
- **Add / edit writing:** `content/writing/*.md` (add `archived: true` to archive, or `unlisted: true` for drafts)
- **Edit homepage bio, Uses, or Bookmarks:** `content/index.md`, `content/uses.md`, `content/bookmarks.md`
- **Change nav links, email, location, or social links:** `content/site.json`
- **Move links or edit HTML layout:** `layout/home.html`, `layout/archive.html`, `layout/subpage.html`
- **Change colors, fonts, or spacing:** `layout/style.css`
- **Add / edit Health Wiki entries:** `content/health/*.md` (copy `_template.md`, link pages with `[[Topic]]`, auto-generates backlinks & search at `/health/`; add `{"label": "Health", "path": "/health/"}` to `content/site.json` when ready to link it publicly)
- **Add / edit books, covers, or notes:** https://isaacmp.xyz/reading/?edit

## Commands

```bash
npm run dev    # local preview at http://localhost:8000 (auto-rebuilds on save)
npm run build  # builds dist/ (GitHub Actions runs this automatically on git push)
```

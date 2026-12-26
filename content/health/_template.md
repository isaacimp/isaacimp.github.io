---
# Copy this file to content/health/<your-topic>.md to publish a new wiki entry.
# Files starting with _ (like this template) are ignored by the build.
# Every field below is optional — only the filename (or title) is required.

# Page title (if omitted, uses the filename or a # Heading at top of the body)
title: Topic Name

# Sidebar & directory group (any name works; defaults to "Notes")
# Suggested order: Foundations, Protocols, Environment, Nutrition, Sleep, Substances, Experiments, Notes
category: Foundations

# Last updated date: YYYY-MM-DD or YYYY-MM (shown in hatnote, ledger, and Recently Updated)
updated: 2026-12-26

# Optional one-line summary of what you actually do.
# Automatically compiled into the "Current Protocols" table on /health/ and shown in the side ledger.
# Supports [[wikilinks]] inside the protocol text too.
protocol: Short summary of your current routine, dose, or rule (can link to [[Other Topic]]).

# Optional one-sentence lead shown under the title, in search results, directory, and fallback backlinks.
summary: One-sentence overview of what this page covers.

# Optional alternate names so other pages can link here with [[Short Name]] or [[Alternate Name]].
# Shown in the italic "Also: ..." hatnote under the title.
aliases: [Short Name, Alternate Name]

# Optional manual "See also" links (related pages are also inferred automatically from shared links & category).
# related: [Other Topic, Another Topic]

# Optional sort order inside its category (lower numbers appear first; alphabetical if omitted).
# order: 1

# Optional draft mode — keeps the page off the sidebar, directory, search, and backlinks while still building its URL.
# unlisted: true
---

Lead paragraph. Everything before the first `##` heading flows beside the right-hand side ledger (Category, Updated, Protocol, Links to, Linked from). If your entry has 2 or more `##` headings, a hairline `01 / 02 / 03` Table of Contents is inserted automatically right before the first `##`.

## Linking & Connections

- **Standard wikilink:** `[[Other Topic]]` — matches by filename slug, title, or `aliases` (case-insensitive). Automatically adds this page to the target's **What links here** backlinks along with the surrounding sentence as context.
- **Custom link text:** `[[Other Topic|custom display text]]` — links to `Other Topic` while displaying custom text.
- **Section jump link:** `[[Other Topic#Core Model]]` or `[[Other Topic#Core Model|custom text]]` — jumps straight to a `##` heading on another wiki page.
- **Redlink (unwritten page):** `[[Future Topic]]` — when no `.md` file exists for a `[[...]]` target yet, it renders with a dotted underline and automatically appears under **Unwritten Topics** (`/health/#wanted`) with a list of every page referencing it. The moment you create `future-topic.md`, every redlink across the wiki turns into a live link automatically.
- **Inline hover tooltip:** `[[ATP|Adenosine triphosphate — the main energy currency of the cell]]` — whenever the left side of `[[term|text]]` is *not* an existing wiki page, it renders as a hover/tap glossary tooltip instead.
- **Links to the rest of your site & external sources:** Use regular Markdown links like `[Dust mites](/writing/dust-mites.html)`, `[PDF note](/pdfs/example.pdf)`, or `[External source](https://example.com)` (external links automatically get a subtle `↗`).

## Formatting & Blocks

Standard GitHub-flavored Markdown all works out of the box:

> Blockquotes get your gold highlight left bar — good for key quotes, axioms, or excerpts from books/papers.

Tables render with crisp hairlines:

| Item | Dose / Target | Notes |
| :--- | :--- | :--- |
| Example A | Morning | Links like [[Other Topic]] work inside tables too |
| Example B | Evening | Keep notes concise |

Task lists for things you are testing or tracking:

- [x] Something you have already tested or locked in
- [ ] Something you still want to experiment with

Horizontal rules (`---`) create a subtle dashed divider:

---

Images placed in `content/img/` automatically get width/height dimensions and lazy loading:

<!-- ![Caption](/img/example.jpg) -->

Inline `code` and fenced code blocks work if you want to log formulas, scripts, or structured data:

```text
wake  -> outdoor light
noon  -> main meal
night -> dim warm light
```

## Making /health/ Public Later

Right now `/health/` is live at `https://isaacmp.xyz/health/` but unlisted from your homepage, nav, and `sitemap.xml`.
Whenever you want to link it publicly, add this line to `nav` in `content/site.json`:

```json
{ "label": "Health", "path": "/health/" }
```

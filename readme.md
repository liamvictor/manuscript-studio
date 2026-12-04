# Manuscript Studio

A fast, lightweight, personal writing studio designed for long-form manuscripts, novels, and non-fiction books. Built with a local-first architecture that works seamlessly both online and offline.

---

## Key Features

1. **Local-First & Offline PWA**
   * IndexedDB primary storage capable of handling massive manuscripts (100,000+ words). A typical 300-page novel (~75,000–90,000 words) takes **under 1 MB** in IndexedDB (~450–550 KB of plain Markdown) and compresses to **~200–250 KB** in GitHub (~2–10 MB even after 500+ commits).
   * Progressive Web App with Service Worker caching (`sw.js`) and web app manifest (`manifest.json`).
   * Zero external server requirements; can be hosted statically on GitHub Pages or run locally.

2. **Project Hierarchy & Drag-and-Drop Navigator**
   * Multi-book support: Switch between distinct projects at the top level.
   * Standard project structure:
     * **Manuscript:** Arbitrary nesting of Parts, Chapters, and Pages.
     * **Reference:** Dedicated root for outlines, character sheets, world-building, and background notes.
     * **Rubbish:** Recoverable holding area with single-click restore or permanent emptying.
     * **📚 Guides (Built-In):** Sectioned, searchable, read-only Studio Guides (User Guide, Plain-English GitHub Sync Guide, and Sync Architecture) available automatically in every project and openable side-by-side in Split Screen without polluting your book's local folder or GitHub repository.
   * Deterministic drag-and-drop reordering, re-parenting, inline renaming, and duplication.

3. **Multi-Device Synchronisation & Backup**
   * **Direct GitHub Sync (PC & Mobile):** Push and pull clean numbered Markdown files directly with any private or shared GitHub repository from desktop or phone browsers—with atomic commits, conflict protection, and branch-based collaboration.
   * **Desktop Local Folder Sync (File System Access API):** Mirrors your Navigator into clean numbered Markdown (`.md`) subdirectories with a `manuscript.json` manifest (e.g. `Manuscript/01-chapter-one/01-opening-page.md`) for local Git or cloud-drive folders, and safely offers to pull when linking an existing folder.
   * **Folder Import & Manual Backup:** Import any local Manuscript Studio folder in any desktop browser via **📥 Import**, or export/restore one-click JSON project backups.

4. **Writing & Editing**
   * Distraction-free WYSIWYG editor saving clean Markdown under the hood.
   * **Continuous View:** Click any chapter or the Manuscript root to read and edit across page boundaries in a continuous vertical stack.
   * **Split-Screen Workspace:** Open two independent panes side-by-side (e.g. drafting a page while referencing your outline or Reference notes).
   * Live word counts for active scene, selected chapter, and the full manuscript.

5. **Multi-Format Export**
   * Select whole manuscript or specific chapters/scenes.
   * Export to Markdown (`.md`), Plain Text (`.txt`), self-contained HTML (`.html`), or print-ready PDF (`.pdf`).

6. **Customisable Typography & Appearance**
   * Instant font and size adjustment via the top-bar **`Aa Fonts & Appearance`** dialogue.
   * Toggle between System Sans, Book Serif, Modern Clean, Humanist, and Monospace.
   * Light and Dark studio colour themes.

---

## Getting Started

Run with any lightweight local server (e.g. Python):

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080` in your web browser.

---

## Documentation

* **[Plain-English GitHub Sync Guide](github-sync-guide.md):** Step-by-step, non-technical walkthrough covering starting a new project, saving locally and to GitHub, joining an existing repository, why branches are useful, and how owners review and merge Pull Requests.
* **[User Guide](user-guide.md):** Complete walkthrough covering the Navigator, Continuous View, Split Screen, Links, Direct GitHub Sync (PC ↔ Phone), Collaboration, and Multi-Format Export.
* **[Sync & Storage Architecture](sync-architecture.md):** Detailed overview of current and future storage, multi-device sync, and collaboration options.

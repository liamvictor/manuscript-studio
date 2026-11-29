# Manuscript Studio

A fast, lightweight, personal Scrivener-style writing application designed for long-form manuscripts, novels, and research projects. Built with a local-first architecture that works seamlessly both online and offline.

---

## Key Features

1. **Local-First & Offline PWA**
   * IndexedDB primary storage capable of handling massive manuscripts (100,000+ words).
   * Progressive Web App with Service Worker caching (`sw.js`) and web app manifest (`manifest.json`).
   * Zero external server requirements; can be hosted statically on GitHub Pages or run locally.

2. **Project Hierarchy & Drag-and-Drop Binder**
   * Multi-book support: Switch between distinct projects at the top level.
   * Standard project structure:
     * **Manuscript:** Arbitrary nesting of Parts, Chapters, and Scenes.
     * **Research:** Dedicated root for character sheets, world-building, and reference notes.
     * **Trash:** Recoverable holding area with single-click restore or permanent emptying.
   * Deterministic drag-and-drop reordering, re-parenting, inline renaming, and duplication.

3. **Dual Synchronisation & Backup**
   * **Git-Friendly Local Folder Sync (File System Access API):** Mirrors your Binder into clean numbered Markdown (`.md`) subdirectories (e.g. `Manuscript/01-chapter-one/01-opening-scene.md`) for clean Git diffs.
   * **Manual Backup & Restore:** Portable one-click JSON backup export and import.

4. **Writing & Editing**
   * Distraction-free WYSIWYG editor saving clean Markdown under the hood.
   * **Continuous Scroll (Scrivenings Mode):** Click any chapter or the Manuscript root to read and edit across scene boundaries in a continuous vertical stack.
   * **Split-Screen Workspace:** Open two independent panes side-by-side (e.g. drafting a scene while referencing research notes).
   * Live word counts for active scene, selected chapter, and the full manuscript.

5. **Compile & Multi-Format Export**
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

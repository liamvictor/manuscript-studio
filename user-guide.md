# Manuscript Studio – Complete User Guide & Reference Manual

Welcome to **Manuscript Studio**, a local-first writing environment built for novelists, biographers, screenwriters, and researchers. This guide explains every feature of the studio, from initial drafting to Git synchronisation and final export.

---

## 1. Quick Start & Core Philosophy

Manuscript Studio is designed to keep you focused on writing while giving you complete ownership of your words.
* **Local-First & Offline:** All projects, documents, and reference notes are saved locally in your browser's IndexedDB database. You can work without an internet connection indefinitely.
* **No Word Count Limits:** Unlike applications that rely on `localStorage` (capped at 5 MB), IndexedDB supports large multi-volume manuscripts exceeding 100,000+ words without slowdown.
* **Plain Markdown Under the Hood:** The distraction-free WYSIWYG editor stores your prose as clean, standard Markdown. Your files remain universally readable in any text editor.

---

## 2. The Navigator & Project Structure

The left sidebar represents your **Navigator**, the central hub for organising your project.

### The Three Root Folders
Each project is structured into three primary root sections:
1. **Manuscript:** The book itself. Only items placed inside the Manuscript root are included when exporting the book.
2. **Reference:** Outlines, character sheets, world-building lore, timelines, and background notes. These notes are excluded from book export but can be viewed side-by-side with your manuscript pages.
3. **Rubbish:** A safe holding area for deleted items. Items in Rubbish can be restored to their original location at any time or emptied permanently.

### Creating & Managing Items
* **Add Page (`+ 📄 Page` or `Ctrl+N`):** Creates a new document inside the currently selected folder or alongside the selected page.
* **Add Folder (`+ 📁 Folder`):** Creates a new grouping folder (useful for Parts, Chapters, or Sections).
* **Inline Renaming:** Double-click any title in the Navigator (or click the ✏️ pencil icon) to edit its name inline. Press `Enter` to confirm or `Escape` to cancel.
* **Duplication (📋):** Creates an exact deep clone of any document or folder with all child pages intact.
* **Move to Rubbish (🗑️):** Moves unwanted items to the Rubbish folder.
* **Restore (↩):** Restores an item from Rubbish back to its previous position.
* **Empty Rubbish:** Permanently purges all items currently in the Rubbish root.

### Drag-and-Drop Reordering
* Drag any item up or down to reorder chapters and scenes.
* Hover over the middle of a folder to nest items inside it.
* Drop indicators appear above, below, or around folders to provide clear visual feedback before dropping.

---

## 3. Writing, Continuous View & Split Screen

### Distraction-Free WYSIWYG Editor
The editor offers rich-text convenience with plain Markdown fidelity:
* **Bold:** `Ctrl+B` (or `Cmd+B`)
* **Italic:** `Ctrl+I` (or `Cmd+I`)
* **Headings:** `Ctrl+1`, `Ctrl+2`, `Ctrl+3`
* **Normal Paragraph:** `Ctrl+0`
* **Scene Divider (`***`):** Inserts a classic three-asterisk scene break.
* **Links (`Ctrl+K` / `Cmd+K` or `🔗 Link`):** Insert or edit clickable links in both Manuscript pages and Reference notes. Typing or pasting a bare `https://` URL converts it into a clickable link automatically, and standard Markdown links (`[Link Text](https://example.com)`) are also supported. Click any link to open, edit, or unlink it (or `Ctrl+Click` to open it straight away).
* **Blockquotes & Lists:** Available directly from the editor toolbar.
* **Debounced Auto-Save:** Content saves automatically after every keystroke, indicated by the green **"All changes saved"** status badge in the footer.

### Continuous View
* Clicking an individual page opens that single page.
* **Clicking any Chapter folder or Part folder** activates **Continuous View**: all descendant pages are stacked vertically into a single seamless continuous scroll.
* You can read through or edit across page boundaries without switching back and forth between individual files.
* Double-clicking the **Manuscript** root header opens the entire book in Continuous View!

### Split-Screen Workspace (`Ctrl+\`)
* Click the **◫ Split Screen** button in the top navigation bar (or press `Ctrl+\`).
* The central workspace divides into two independent side-by-side panes:
  * **Primary (Left):** Draft your scene.
  * **Secondary (Right):** Open an earlier chapter, an outline, or Reference notes simultaneously.
* Each pane tracks its own word count and document selection independently.

---

## 4. Typography & Interface Appearance

Personalise the visual environment to match your reading preferences:
* Click the **Aa Fonts & Appearance** button in the top bar (or the **Aa** button in the Navigator header).
* **Interface (UI) Font:** Choose between **System Sans (Default)**, **Modern Clean (Inter)**, **Book Serif**, **Humanist**, or **Monospace**.
* **Interface Scale:** Adjust UI font size from 11&nbsp;px to 20&nbsp;px.
* **Manuscript Font:** Select **Book Serif (Georgia / Garamond)**, **Modern Sans**, **Typewriter Monospace**, or **High Legibility (Atkinson Hyperlegible)**.
* **Manuscript Font Size:** Adjust text size from 13&nbsp;px to 30&nbsp;px with quick `A−` / `A+` buttons or keyboard shortcuts (`Ctrl+=` / `Ctrl+-`).
* **Line Spacing:** Choose between Compact (1.5), Standard (1.8), or Relaxed (2.1).
* **Theme Toggle (🌙 / ☀️):** Switch between Light Studio and Dark Room colour palettes.

---

## 5. Git-Friendly Local Folder Synchronisation

On supported browsers (Chrome, Edge, Chromium, Brave), you can mirror your project directly to a local directory on disk:
1. Click **Link Local Folder** in the top navigation bar.
2. Select a local folder (such as an empty directory or a local Git repository).
3. The studio automatically generates a numbered hierarchy:
   ```
   My-Novel/
   ├── Manuscript/
   │   ├── 01-part-one/
   │   │   ├── 01-chapter-one/
   │   │   │   ├── 01-opening-scene.md
   │   │   │   └── 02-confrontation.md
   │   │   └── 02-chapter-two/
   │   │       └── 01-the-archives.md
   └── Reference/
       ├── 01-outline/
       │   └── 01-book-outline-example.md
       └── 02-reference-notes/
           └── 01-character-subject-template.md
   ```
4. **Clean Git Diffs:** Front matter metadata (`title`, `status`, `synopsis`) is stored cleanly at the head of each `.md` file.
5. **Two-Way Pull:** If you run `git pull` in the local repository or edit files in VS Code, click **Pull from Disk** to reload external changes into your Navigator.

---

## 6. Importing Existing Manuscripts

Click **📥 Import** in the top bar to ingest existing work:
1. **Markdown (`.md`) & Plain Text (`.txt`):** Automatically splits single files into chapters and scenes based on heading markers (`# Chapter`, `## Scene`) or scene divider asterisks (`***`).
2. **Scrivener Projects (`.scriv`):** Select your `.scriv` project folder. The studio reads the internal `.scrivx` XML manifest, reconstructs the folder tree, and decodes the internal `.rtf` text files into clean Markdown.
3. **Backup Restores (`.json`):** Restore an entire project archive in one step.

---

## 7. Multi-Format Export

When you are ready to share or publish your manuscript:
1. Click **📑 Export** in the top navigation bar.
2. Tick or untick chapters and scenes to select exactly what to include.
3. Choose your export format:
   * **Print / PDF (`.pdf`):** Formatted print preview with chapter page breaks, book typography, and configurable margins.
   * **Markdown (`.md`):** Stitched single manuscript file with clean headings and scene breaks.
   * **Self-Contained HTML (`.html`):** Standalone styled webpage ready for sharing or browser reading.
   * **Plain Text (`.txt`):** Clean text with formatting syntax stripped out.
4. Customise the title page, author name, and scene separator (e.g. `* * *` or `#`).

---

## 8. Keyboard Shortcuts Cheat Sheet

| Action | Shortcut |
| :--- | :--- |
| **New Page** | `Ctrl + N` (or `Cmd + N`) |
| **Toggle Split-Screen** | `Ctrl + \` (or `Cmd + \`) |
| **Bold** | `Ctrl + B` (or `Cmd + B`) |
| **Italic** | `Ctrl + I` (or `Cmd + I`) |
| **Underline** | `Ctrl + U` (or `Cmd + U`) |
| **Insert / Edit Link** | `Ctrl + K` (or `Cmd + K`) |
| **Heading 1 / 2 / 3** | `Ctrl + 1` / `Ctrl + 2` / `Ctrl + 3` |
| **Normal Paragraph** | `Ctrl + 0` |
| **Increase Writing Font Size** | `Ctrl + =` / `Ctrl + +` |
| **Decrease Writing Font Size** | `Ctrl + -` / `Ctrl + _` |
| **Force Immediate Save** | `Ctrl + S` |
| **Open Help & Guide** | `F1` |

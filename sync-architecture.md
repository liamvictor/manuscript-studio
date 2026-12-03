# Storage, Multi-Device Sync & Collaboration Architecture

Manuscript Studio uses a **local-first** architecture: your browser's IndexedDB (`manuscript-studio-db`) acts as a fast offline working cache, while external storage backends serve as the long-term source of truth across computers, phones, and collaborators.

This document records **all storage and synchronisation options** considered for the project—both what is currently implemented and what can be added as the studio expands.

---

## Architecture Overview

| Option | Status | PC & Mac | Phone (iOS / Android) | Backend Required? | Best For |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **IndexedDB Local Cache** | Implemented | Yes | Yes | No | Zero-latency typing and offline drafting |
| **1. Direct GitHub Sync** | Implemented | Yes | Yes | No *(static PWA)* | Cross-device PC/phone sync, full Git version history, async collaboration via branches & PRs |
| **2. Local Folder Sync** *(File System Access API)* | Implemented | Chromium only | No | No | Desktop users mirroring directly to a local Git repo, Dropbox, Google Drive, or Syncthing folder |
| **3. Manual JSON Backup / Restore** | Implemented | Yes | Yes | No | Portable offline snapshots and cold archives |
| **4. Cloud Drive / WebDAV Sync** | Future Option | Yes | Yes | OAuth app or WebDAV server | Writers who prefer Google Drive, Dropbox, OneDrive, or Nextcloud over GitHub |
| **5. Hosted Cloud Database** *(Firebase / Supabase)* | Future Option | Yes | Yes | Managed *(free tiers)* | Automatic real-time sync, user accounts, and Reference image/media storage |
| **6. Self-Hosted Sync Server** *(CouchDB / Node+SQLite)* | Future Option | Yes | Yes | Self-hosted VPS / LAN | 100% private infrastructure with full control and real-time or scheduled sync |

---

## Implemented Options

### 1. Direct GitHub Sync (`github-sync.js`)

Talks directly from the browser to the **GitHub REST & Git Data API** using a fine-grained Personal Access Token scoped to a single repository (`Contents: Read and write`).

- **How it works:**
  - Builds a deterministic file map (`Manuscript/`, `Reference/`, `README.md`, and `manuscript.json` for exact folder titles and metadata). Rubbish items stay local.
  - Uses the Git Data API (`blobs` → `trees` → `commits` → `refs`) so each push creates **one clean atomic commit** rather than one commit per file.
  - Preserves unrelated files in the repository (such as `.gitignore`, `LICENSE`, or sibling book subfolders).
  - Stores the last synced commit SHA (`lastSyncedSha`) per project. If the remote branch has moved ahead (from another device or a collaborator), pushes pause and warn you so edits are never silently overwritten.
  - Supports custom branches (default `main`) and optional repository subfolders (so multiple books can share one repository).
- **Security:** Tokens are stored locally in IndexedDB's `github_sync` store on each device and are never included in JSON backups or pushed to GitHub.
- **Limitations:** Asynchronous push/pull (not simultaneous Google-Docs-style live cursors); best for one active writer per branch at a time.

### 2. Desktop Local Folder Sync (`fs-sync.js`)

Uses the browser **File System Access API** (`showDirectoryPicker`) to mirror `Manuscript/` and `Reference/` directly to a directory on disk.

- **Pros:** Instant debounced writes to disk; works with any desktop sync tool (local Git CLI, Dropbox, iCloud Drive, OneDrive, Syncthing).
- **Limitations:** Not supported in iOS Safari, Android Chrome, or Firefox.

### 3. Manual JSON Backup & Restore (`importer.js`)

Exports or imports a single `.json` snapshot of a project. Universal fallback across all browsers and operating systems, though entirely manual.

---

## Future Expansion Options

### 4. Cloud Storage & WebDAV Sync

Direct browser-to-cloud storage without Git concepts.

- **Google Drive / Dropbox / OneDrive:** Requires registering an OAuth client ID (and a small redirect/PKCE flow). Files can be stored in an app folder or a visible folder in the user's drive.
- **WebDAV / Nextcloud:** Simple HTTP `PROPFIND` / `GET` / `PUT` / `DELETE` against a user's Nextcloud or self-hosted WebDAV server (requires CORS headers enabled on the server).
- **When to add:** If non-technical writers want PC ↔ phone sync without creating a GitHub account or Personal Access Token.

### 5. Hosted Cloud Database (Firebase Firestore or Supabase)

Moves remote storage to a managed database with authentication and object storage.

- **Pros:**
  - Seamless automatic background sync across PC and phone with email/Google sign-in.
  - Native binary storage (Firebase Storage / Supabase Storage) for **Reference image uploads** and mood boards.
  - Enables real-time collaborative editing (or chapter-level locking / live presence) if required later.
- **Trade-offs:** Introduces third-party account management, hosting rules/security policies, and potential usage costs at scale.

### 6. Self-Hosted Sync Server (CouchDB/PouchDB or Node + SQLite)

A lightweight self-hosted API or CouchDB instance (accessible via HTTPS or Tailscale).

- **Pros:** Complete data sovereignty, effortless multi-device replication (PouchDB replicates natively with IndexedDB), easy attachment storage for images, and zero vendor lock-in.
- **Trade-offs:** Requires running and maintaining a server.

---

## Collaboration Models

### Asynchronous Collaboration via GitHub (Available Now)

Multiple writers or editors can share a **private GitHub repository**:

1. **Owner** creates a private GitHub repository and invites collaborators (**Settings → Collaborators**).
2. Each collaborator connects Manuscript Studio on their own PC or phone to the same repository.
3. **Recommended workflow — Branch per Writer:**
   - The main manuscript lives on `main`.
   - Collaborator A sets their branch in Manuscript Studio to e.g. `alex-chapter-4` (Manuscript Studio automatically creates the branch from `main` on first push if it does not yet exist).
   - Collaborator A pushes their edits and opens a **Pull Request** on GitHub.
   - The lead author reviews clean, line-by-line Markdown diffs in GitHub, leaves inline comments on specific sentences, and merges approved changes into `main`.
   - All devices then click **Pull from GitHub** to receive the updated manuscript.
4. **Sequential workflow — Shared `main` branch:**
   - Works for small teams taking turns (e.g. Writer drafts, pushes; Editor pulls, edits, pushes).
   - Built-in commit SHA conflict detection prevents accidental overwrites if two people forget to pull first.

### Real-Time Co-Editing (Future Option)

Simultaneous live typing in the same chapter by multiple people requires a CRDT library (such as **Yjs** or **Automerge**) paired with a WebSocket relay or hosted backend (Option 5 or 6 above). Because each page in Manuscript Studio is already an independent Markdown document with its own ID, Yjs could be layered on per document without redesigning the Navigator or exporter.

---

## Storage Footprint & Performance (Typical 300-Page Novel)

A typical 300-page paperback novel contains roughly **75,000–90,000 words** (~250–300 words per page), or around **450–550 KB** of raw UTF-8 Markdown text (~6 bytes per word including spaces and punctuation).

| Layer | Typical 300-Page Novel Size | Notes & Practical Limits |
| :--- | :--- | :--- |
| **Plain Markdown Files** | **~0.5–1 MB** *(including outlines & reference notes)* | Plain text is extremely compact; adding 20 compressed reference images (~250 KB each) would add ~5 MB. |
| **Browser Database (IndexedDB)** | **< 1 MB** *(including indexes & metadata)* | Modern browsers allocate generous per-origin IndexedDB quotas (typically 10–60% of free disk space, often multiple gigabytes), easily holding hundreds of full-length novels. |
| **Browser Performance (RAM & Typing)** | **A few MB of RAM** | Editing individual pages or chapters (~1,500–4,000 words) is instantaneous with debounced auto-save (600 ms). Viewing an entire 90,000-word manuscript at once in Continuous View works well on desktop, though chapter- or part-level editing stays snappiest on mobile devices due to smaller DOM layout trees. |
| **GitHub Repository** | **~200–250 KB** *(initial commit)* / **~2–10 MB** *(after 500+ revision commits)* | Git compresses text with zlib and stores deltas across history. Well within GitHub's recommended repository size (< 1 GB; 100 MB per-file hard limit). Pushing a 30–60 file novel via Direct GitHub Sync uploads in small parallel batches and typically completes in a couple of seconds. |

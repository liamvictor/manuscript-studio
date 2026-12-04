# Plain-English Guide to Saving & Syncing with GitHub

This guide walks you through saving your writing locally, backing it up online to **GitHub**, working across multiple devices (like a laptop and a phone), and collaborating with co-authors or editors—**with zero technical jargon required**.

> **How to read this guide:** Start with **Section 1** so the key words make complete sense. Then jump straight to the section that matches your role:
> **Section 2** if you are starting a brand-new book, **Section 3** if you are joining an existing book (or adding your second device), or **Section 4** if you are the book's owner reviewing someone else's edits.

---

## 1. The Big Picture (No Jargon Needed)

Before clicking any buttons, it helps to know how the pieces fit together.

### Where Your Writing Lives
Manuscript Studio gives you up to **three layers of safety** for your book:

| Where it lives | What it is | Works offline? | Why it matters |
| :--- | :--- | :---: | :--- |
| **1. Your Browser (Automatic)** | Saved automatically inside Manuscript Studio as you type. | Yes | Instant saving with every sentence—you never have to press Save. |
| **2. A Local Folder (Optional, Desktop)** | Real Markdown (`.md`) files mirrored into a normal folder on your computer. | Yes | Easy to browse on your PC/Mac, back up to a USB drive, or sync with Dropbox/OneDrive. |
| **3. GitHub (Remote Cloud)** | A private online filing cabinet for your book. | Syncs when online | Syncs between PC, Mac, and phone, keeps a complete history of every past draft, and lets editors/co-authors collaborate safely. |

### Six Words You Will See (Translated into Plain English)

* **Repository (or "Repo"):** Your book's online filing cabinet on GitHub. You can make it **Private** so only you—and anyone you explicitly invite—can see it.
* **Commit:** A saved snapshot of your entire book at a point in time, with a short note explaining what you did (for example, *"Finished Chapter 3"*). Think of it like saving a dated backup copy, except GitHub keeps **every** snapshot forever so you can always look back.
* **Push (⬆️):** Sending your latest changes **up** from Manuscript Studio on your device to GitHub.
* **Pull (⬇️):** Bringing the latest copy **down** from GitHub into Manuscript Studio on your device.
* **Personal Access Token:** A special "spare key" you create on GitHub. Instead of giving Manuscript Studio your main GitHub password, you give it a spare key that **only** unlocks your book's filing cabinet.
* **Branch:** A safe working copy of your book. The official version is called **`main`**. Making a branch is like taking a photocopy of the book onto your own desk to make edits without touching the master copy until those edits are approved.

---

## 2. Understanding Branches (and Why They Are So Useful)

If you have ever saved files named `Book_Final.docx`, `Book_Final_v2.docx`, and `Book_Final_SarahEdits_REAL.docx`, **branches** solve that problem for good.

### The Master Copy vs. Your Desk Copy
Imagine your book sits in a binder labelled **`main`**. That binder is always the clean, official, approved version of the manuscript.

When you—or an editor or co-author—want to work on changes without risking the official draft, you work on a **branch** (for example, `sarah-chapter-2-edits` or `alternate-ending`):

```
Official book (main):   Draft 1 ─────── Draft 2 ─────────────────── Draft 3 (Merged!)
                                           \                         /
Editor's branch                             └── Sarah's edits ──────┘
(sarah-chapter-2-edits):                    (reviewed via Pull Request)
```

### Four Reasons Writers Love Branches

1. **You cannot accidentally ruin the official draft:** Because your changes go onto your own branch, `main` stays completely untouched until the owner reviews and approves them.
2. **Two people can edit at the same time:** Alex can work on `alex-chapter-4` while Sam proofreads on `sam-chapter-1`. Neither person overwrites the other's work.
3. **Line-by-line review before accepting changes:** When a branch is ready, the writer opens a **Pull Request** on GitHub. GitHub highlights every deleted word in **red** and every added word in **green**, making editorial review effortless.
4. **Fearless experimenting for solo writers:** Even if you work completely alone, you can switch to a branch called `try-new-ending`, rewrite the final chapter, and decide later whether to merge it into `main`—or simply abandon the branch and go right back to `main`.

### Good Branch Names
Keep branch names short, lowercase, and use hyphens instead of spaces:
* Good examples: `main`, `sarah-edits`, `chapter-5-rewrite`, `proofread-part-1`
* Avoid spaces or punctuation like `Sarah's Chapter 5 Edits!`

> **Tip for solo writers using one book on a PC and a phone:** If it is just *you* writing on one device at a time, you do **not** need extra branches for everyday writing. Just stay on **`main`**, click **⬇️ Pull from GitHub** before you start writing, and click **⬆️ Push to GitHub** when you finish.

---

## 3. Starting from Scratch (The Project Owner's Guide)

Follow this section if you are creating a **brand-new project**, want it saved locally, and want to connect it to a **brand-new GitHub repository**.

### Step 1: Create Your New Project in Manuscript Studio

1. Open Manuscript Studio and click the **Project Name** button in the top-left corner (next to the Manuscript logo, with the small `▼` arrow).
2. Scroll down to **Create New Project**.
3. Type your **Project Title** (e.g. `The Glass Harbour`) and **Author** name.
4. *(Optional)* Tick **Indent first line of paragraphs (book style)** if you prefer traditional book indentation.
5. Click **Create Project**.

Manuscript Studio opens your new book with a starter **Chapter One → Scene 1**. Everything you type is saved automatically in your browser—look for the green **All changes saved** badge in the bottom-right corner.

### Step 2: Save Locally on Your Computer (Optional Extra Safety)

Your writing is already saved locally inside your browser and works offline. If you are on a desktop computer using **Chrome, Edge, or Brave** and also want real files stored in a normal folder on your hard drive:

1. Create a new empty folder on your computer (for example, inside `Documents/My Books/the-glass-harbour`), **or** simply pick your main `My Books` folder.
2. In Manuscript Studio, click **📁 Link Local Folder** in the top bar.
3. Choose your folder and grant your browser permission to view and edit files in that folder when asked.
4. If you chose a parent folder (like `My Books`) that already holds other projects, Manuscript Studio will safely offer to **Create Subfolder & Sync** so your new book gets its own clean folder without touching anything else.
5. Once linked, every change you write is automatically mirrored to disk as clean Markdown files inside `Manuscript/`, `Reference/`, and `manuscript.json`.

> **Using Safari, Firefox, or a phone?** Browser folder linking is a desktop Chromium feature. You can still download a complete offline backup file at any time by clicking the **Project Name `▼`** button and clicking the **💾** (Export JSON backup) icon next to your project.

### Step 3: Create a Private Repository on GitHub

If you do not have a GitHub account yet, visit [github.com](https://github.com) and click **Sign up** (free accounts include unlimited private repositories).

1. Sign in to [github.com](https://github.com).
2. Click the **`+`** button in the top-right corner and select **New repository**.
3. Under **Repository name**, type a short name for your book using lowercase letters and hyphens (for example, `the-glass-harbour`).
4. Under **Visibility**, select **Private** so nobody else can see your book unless you invite them.
5. Leave the remaining options as they are (it does not matter whether the repository starts completely empty or with a README—Manuscript Studio handles both).
6. Click **Create repository**.
7. Make a note of your repository address in the format `your-username/your-repo-name` (for example, `jane-author/the-glass-harbour`). You can also simply copy the webpage URL from your browser's address bar.

### Step 4: Create Your "Spare Key" (Fine-Grained Personal Access Token)

You only need to do this once per device (or you can store the key safely in a password manager).

1. On GitHub, click your **profile picture** in the top-right corner and choose **Settings**.
2. Scroll to the very bottom of the left-hand menu and click **Developer settings**.
3. Click **Personal access tokens**, then click **Fine-grained tokens**.
4. Click **Generate new token** (GitHub may ask you to confirm your password).
5. Enter a **Token name** you will recognise later, such as `Manuscript Studio Laptop`.
6. Choose an **Expiration** (for example, `90 days` or `Custom` for up to 1 year). When it expires in the future, you simply generate a fresh one and paste it into Manuscript Studio.
7. Under **Repository access**, select **Only select repositories**, then open the dropdown and pick your book's repository (e.g. `the-glass-harbour`).
8. Under **Permissions → Repository permissions**, find **Contents** and change it from *No access* to **Read and write**. Leave all other permissions as *No access*.
9. Scroll to the bottom and click **Generate token**.
10. **Copy the token immediately** (it starts with `github_pat_...`). GitHub only shows it once—paste it straight into Manuscript Studio in the next step, and optionally save it in your password manager.

### Step 5: Connect Manuscript Studio and Push Your Book to GitHub

1. In Manuscript Studio, click **☁️ GitHub Sync** in the top bar.
2. In **GitHub Repository**, enter `your-username/your-repo-name` (or paste the full GitHub URL).
3. Keep **Branch** set to `main`.
4. Leave **Subfolder (optional)** blank (only fill this in if you intentionally keep several different books inside a single GitHub repository, such as `books/book-one`).
5. Paste your token into **Fine-Grained Personal Access Token**.
6. Click **🔍 Test Connection**. You should see a green confirmation banner saying you are connected to your repository.
7. Click **Save Settings**.
8. In **Commit Message (optional)**, type a short note such as `First upload of The Glass Harbour`.
9. Click **⬆️ Push to GitHub**.

In a few seconds, the banner will turn green and confirm how many files were pushed! If you refresh your repository page on GitHub.com, you will now see your `Manuscript/` and `Reference/` folders neatly stored online.

> **Privacy note:** Your Personal Access Token is stored **only** in that browser on your device. It is never uploaded to GitHub and never included in JSON backups.

### Step 6: Invite a Co-Author or Editor (If Collaborating)

If you want someone else to read or edit your private book:

1. Open your repository on [github.com](https://github.com).
2. Click the **Settings** tab (the gear icon near the top of your repository page—not your personal profile Settings).
3. In the left menu, click **Collaborators** (under *Access*).
4. Click **Add people**.
5. Type your collaborator's GitHub username or email address and select them.
6. Click **Add [name] to this repository**.

GitHub will email them an invitation. Tell them the repository name (e.g. `jane-author/the-glass-harbour`) and point them to **Section 4** below!

---

## 4. Joining an Existing Repository (Collaborator, Editor, or Your Own Second Device)

Follow this section if the book **already exists on GitHub**—either because:
* A project owner invited you to collaborate on their book, **or**
* You are the owner setting up Manuscript Studio on a second device (such as your phone, tablet, or second computer).

### Step 1: Accept the Invitation & Create Your Own Spare Key

* **If you are a collaborator or editor:** First open the invitation email from GitHub (or visit the repository link) and click **Accept invitation**. You need a free GitHub account of your own.
* **Create your Fine-Grained Personal Access Token:** Follow **Step 4 of Section 3** above (`Profile picture → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token`).
* **Important check for collaborators:** When creating a token for **someone else's** repository, look for the **Resource owner** dropdown near the top of the token page and switch it to the **project owner's GitHub username** (otherwise you will only see your own repositories in the list). Then choose **Only select repositories** → pick their book's repository → set **Contents** to **Read and write** → click **Generate token** and copy it.

> **Note:** If the repository owner's account restricts fine-grained tokens, or you do not see the owner in the Resource owner list, the owner can check *Settings → Personal access tokens* or you can create a **Classic token** (`Tokens (classic)`) with the `repo` scope ticked.

### Step 2: Create a Fresh Project Slot in Manuscript Studio

Always pull an existing GitHub book into a **new, dedicated project** in Manuscript Studio so you do not overwrite another book you already have open.

1. Open Manuscript Studio on your device.
2. Click the **Project Name `▼`** button in the top-left corner.
3. Under **Create New Project**, type the book's name (for example, `The Glass Harbour`) and click **Create Project**.

### Step 3: Pull the Latest Official Book (`main`) onto Your Device

1. Click **☁️ GitHub Sync** in the top bar.
2. In **GitHub Repository**, enter the owner's repository (for example, `jane-author/the-glass-harbour`).
3. Set **Branch** to `main`. *(Always pull `main` first so you start from the latest official draft.)*
4. Paste your **Personal Access Token**.
5. Click **🔍 Test Connection** and make sure the status banner turns green.
6. Click **Save Settings**.
7. Click **⬇️ Pull from GitHub**.
8. A confirmation box will ask if you want to update this project's Manuscript and Reference folders to match GitHub. Because this is your fresh placeholder project, click **OK**.

Within seconds, the entire book—every part, chapter, scene, and reference note—appears in your Navigator!

### Step 4: Save Locally on Your Computer Too (Optional, Desktop)

Your pulled copy is already saved locally in your browser so you can write offline right away. If you are on a desktop Chromium browser (Chrome, Edge, or Brave) and also want a local folder on your computer:

1. Click **📁 Link Local Folder** in the top bar.
2. Pick a new empty folder (or your shared books workspace folder, and let Manuscript Studio create a dedicated subfolder).
3. Your pulled book is written to disk and will keep saving locally as you type.

### Step 5: Choose Which Branch to Push To

Choose the option that matches how you are working:

#### Option A: You Are a Collaborator or Editor (Use Your Own Branch — Recommended!)

1. Open **☁️ GitHub Sync** in the top bar.
2. Change the **Branch** box from `main` to a short name for your edits—for example, `sam-chapter-2-edits` (use lowercase letters, numbers, and hyphens, with no spaces).
3. Click **Save Settings**. *(You do **not** need to create this branch on GitHub first—Manuscript Studio creates it automatically from `main` the first time you push!)*
4. Close the modal and make your edits in Manuscript Studio. Everything saves automatically locally as you write.
5. When you are ready to send your work to GitHub, open **☁️ GitHub Sync**, type a brief **Commit Message** (for example, `Suggested edits for Chapter 2`), and click **⬆️ Push to GitHub**.
6. You can keep editing and clicking **⬆️ Push to GitHub** as many times as you like—every push updates your branch safely without touching `main`.

#### Option B: You Are the Solo Owner Using Your Own Second Device (e.g. Phone ↔ PC)

If nobody else is editing the book at the same time, you can stay on **`main`**:

1. **Before you start writing** on a device: Open **☁️ GitHub Sync** and click **⬇️ Pull from GitHub** so you are editing the latest version.
2. Write your pages (everything auto-saves locally in your browser even if you go offline on a train or plane).
3. **When you finish writing:** Open **☁️ GitHub Sync**, add a quick **Commit Message** (e.g. `Drafted Scene 3 on phone`), and click **⬆️ Push to GitHub**.

### Step 6: Send Your Branch to the Owner (Open a Pull Request)

If you worked on your own branch (Option A above), your changes are now safely on GitHub—next, let the owner know they are ready to review:

1. Open the book's repository page on [github.com](https://github.com) in your web browser.
2. Near the top of the page, you will usually see a yellow banner saying **`[your-branch-name] had recent pushes`** with a green **Compare & pull request** button. Click it!
3. *(If you do not see the yellow banner: click the **Pull requests** tab at the top, click **New pull request**, leave **base** set to `main`, and change **compare** to your branch name.)*
4. Type a clear **Title** (for example, `Copy edits for Chapter 2`) and a short note in the **Description** box summarising what you changed or any questions for the author.
5. Click **Create pull request**.

That's it! GitHub notifies the owner automatically, and they can now review and merge your work.

---

## 5. Accepting & Merging Changes (The Owner's Review Guide)

When a collaborator or editor opens a Pull Request—or when you finish working on an experimental branch of your own—here is how the **owner** reviews, discusses, and merges those changes into the official `main` manuscript.

### Step 1: Open the Pull Request on GitHub

1. Click the link in the notification email from GitHub, **or** open your repository on [github.com](https://github.com) and click the **Pull requests** tab near the top.
2. Click the title of the Pull Request (for example, `Copy edits for Chapter 2`).

### Step 2: Read Every Change Line by Line

1. Inside the Pull Request, click the **Files changed** tab to see every chapter or page that was touched.
2. Read the colour-coded highlights: lines in **red** (with a `-`) are words that were **removed or replaced**, and lines in **green** (with a `+`) are words that were **added**.
3. *(Tip for side-by-side reading)* Click the small gear icon (⚙️) near the top of the *Files changed* screen to switch between **Unified** (old and new stacked) and **Split** (old on the left, new on the right—often much easier for reading paragraphs!).
4. *(Tip for formatted prose)* On any individual `.md` file, click the **Display the rich diff** icon (the little document icon next to the code icon on the right of the file bar) to read formatted prose instead of raw Markdown symbols.

### Step 3: Leave Comments or Ask for Tweaks (Optional)

You do not have to accept everything straight away—a Pull Request is also a conversation:

1. Hover your mouse over any line in **Files changed** and click the blue **`+`** button that appears on the left edge.
2. Type your comment (for example, *"Great pacing here—could we keep her original reply in the last line?"*).
3. Click **Start a review** (to bundle several comments together) or **Add single comment**.
4. When you have finished adding notes, click **Finish your review** in the top-right corner, add a short summary, choose **Comment** or **Request changes**, and click **Submit review**.
5. Your collaborator can make those tweaks right inside Manuscript Studio and click **⬆️ Push to GitHub** on the **same branch**—the Pull Request updates automatically with their new edits!

### Step 4: Accept and Merge into `main`

Once you are happy with the changes:

1. Click back to the **Conversation** tab of the Pull Request.
2. Scroll to the bottom where you will see a green check mark saying **This branch has no conflicts with the base branch**.
3. Click the green **Merge pull request** button.
4. Click **Confirm merge**.
5. *(Recommended housekeeping)* Click the **Delete branch** button that appears right after merging. This deletes only the finished temporary branch—every edit is now safely inside `main` and preserved in GitHub's history forever.

### Step 5: Pull the Updated Official Version Back into Manuscript Studio

Merging happens on GitHub, so the final step is bringing that freshly merged `main` version down to your devices:

* **For the Owner:** Open Manuscript Studio → click **☁️ GitHub Sync** → make sure **Branch** is `main` → click **⬇️ Pull from GitHub** → confirm. Your local Manuscript Studio now has all the merged edits!
* **For the Collaborator:** Open Manuscript Studio → click **☁️ GitHub Sync** → change **Branch** back to `main` → click **Save Settings** → click **⬇️ Pull from GitHub** → confirm. Next time they want to start a new round of edits, they simply type a fresh branch name (e.g. `sam-chapter-3-edits`), click **Save Settings**, and push again.

> **Using a Local Folder on your computer too?** As soon as you click **⬇️ Pull from GitHub**, Manuscript Studio loads the new version into your project. If you also have a linked local folder, click **📁 Local Synced** in the top bar and click **Push Now (Save to Disk)** to update your local disk copy straight away.

---

## 6. Everyday Good Habits & Safety Rules

### The Golden Rule
> **Pull before you start writing. Push when you finish writing.**

Following that single habit prevents almost every sync headache.

### Should I Turn On "Auto-Push"?
Inside **☁️ GitHub Sync**, there is a checkbox: **Auto-push to GitHub 4 seconds after edits**.

* **Turn it ON** if you are writing on one device at a time and want every pause in typing backed up to GitHub automatically without remembering to click Push.
* **Leave it OFF** if you prefer to finish a whole scene or chapter first and save one tidy, labelled Commit Message (like *"Finished Chapter 4 draft"*).
* **Built-in safety:** Even with Auto-push turned on, Manuscript Studio **never** blindly overwrites newer work from another device. If it spots newer commits on GitHub, it pauses and shows **GitHub: Pull Needed** in the bottom status bar.

### What If I See a "Remote Branch Has Newer Commits" Warning?
This happens if you forgot to **Pull** before editing—for example, you edited Chapter 2 on your phone, pushed it, and then typed a new paragraph on your laptop without pulling first.

**Do not panic—none of your writing is lost!** Here is the safest way to handle it:

1. Click **Cancel** on the overwrite warning (do **not** click OK unless you are 100% sure you want to throw away the newer version on GitHub).
2. Change the **Branch** name in **☁️ GitHub Sync** to a temporary rescue name (for example, `laptop-rescue-edits`), click **Save Settings**, and click **⬆️ Push to GitHub**.
3. Now **both** versions are safely stored on GitHub! You can open a Pull Request from `laptop-rescue-edits` into `main` on GitHub to see the exact difference side by side and combine the best of both.

---

## 7. Quick Troubleshooting

| Message or Problem | What It Means | How to Fix It |
| :--- | :--- | :--- |
| **Authentication failed (401)** | Your Personal Access Token was mistyped, revoked, or has expired. | Generate a new Fine-Grained Personal Access Token on GitHub (Section 3, Step 4), paste it into **☁️ GitHub Sync**, and click **Save Settings**. |
| **Repository not found (404)** | The repository name has a typo, or your token was not granted access to that repository. | Double-check `owner/repo-name` spelling. Check your token on GitHub to confirm **Only select repositories** includes this exact repository (and if you are a collaborator, that you accepted the invite email). |
| **Token has read-only access** | Your token can see the repo but is not allowed to save changes to it. | Edit or recreate your token on GitHub and set **Repository permissions → Contents** to **Read and write**. |
| **GitHub: Pull Needed** *(in bottom bar)* | Another device or collaborator pushed newer changes to this branch. | Click **GitHub: Pull Needed**, save/rescue any unsent local edits first if needed (see Section 6), then click **⬇️ Pull from GitHub**. |
| **GitHub says "This branch has conflicts that must be resolved"** *(on a Pull Request)* | Two people edited the exact same paragraph in the same file on different branches. | On the Pull Request page on GitHub, click **Resolve conflicts**. GitHub shows both versions between `<<<<<<<` and `>>>>>>>` markers—keep the wording you want, delete the marker lines, click **Mark as resolved**, then click **Commit merge**. |
| **Where did my Rubbish folder go on GitHub?** | By design, items in **Rubbish** stay private on your device and are not pushed to GitHub. | Restore any item you want synced back into **Manuscript** or **Reference**, then push again. |

---

## 8. Quick Reference Cheat Sheet

| I want to… | Where to click |
| :--- | :--- |
| Create a brand-new book | Top-left **Project Name `▼`** → **Create New Project** |
| Save real files to a folder on my PC/Mac | Top bar **📁 Link Local Folder** *(Chrome, Edge, Brave)* |
| Download an offline `.json` backup | Top-left **Project Name `▼`** → **💾** next to your project |
| Set up or check GitHub Sync | Top bar **☁️ GitHub Sync** (or bottom-right **GitHub** badge) |
| Get the latest book from GitHub | **☁️ GitHub Sync** → **⬇️ Pull from GitHub** |
| Upload my latest writing to GitHub | **☁️ GitHub Sync** → optional Commit Message → **⬆️ Push to GitHub** |
| Work on a safe copy without touching `main` | **☁️ GitHub Sync** → change **Branch** to e.g. `my-edits` → **Save Settings** → **⬆️ Push to GitHub** |
| Send my branch edits to the Owner | On GitHub.com → **Compare & pull request** → **Create pull request** |
| Review & accept a collaborator's edits | On GitHub.com → **Pull requests** → **Files changed** → **Merge pull request** → **Confirm merge** |

---

*Want to learn more about writing, Continuous View, Split Screen, or exporting to PDF? See the [User Guide](user-guide.md). Curious about how sync works under the hood? See [Sync & Storage Architecture](sync-architecture.md).*

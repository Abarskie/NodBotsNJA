---
title: Company Vault
description: Keep company notes, files and linked knowledge in the selected workspace.
sidebar:
  order: 3
---

Open **Company Vault** to browse the selected company's notes and attachments. Use **Notes** to read and edit Markdown. Create folders by including the folder name in a new note's path, such as `Projects/Launch.md`.

## Company workspaces

Use the company name at the top of the sidebar to switch companies or create a workspace. The existing source installation becomes **Al Narjis**. A new company starts with the standard 19 specialists and its own onboarding, chats, memory, connected accounts and Company Vault. Configure its model connection during onboarding. Each company has a separate database, data directory, browser container, workspace container, Docker network and storage volumes.

Switching opens a separate local origin for the company and restores its last chat in that browser. Active tasks continue in their original company. When the primary Nod server starts, it resumes the registered company servers so their schedules can run. Keep Nod and Docker running for scheduled work. Each running company uses additional system resources.

The company workspace manager currently runs in the source installation. Use `pnpm start` from the repository root to start it. Its private workspace registry and company data are under `.local`; include these and the company PostgreSQL volumes in backups. If Docker or a company fails to start, opening that company from the switcher retries startup and displays the failure.

To import an existing local Obsidian vault into the active source data root, run `pnpm exec tsx scripts/import-company-vault.ts "path/to/vault"`. The importer skips hidden application settings, preserves file paths, checks file hashes and refuses conflicting existing files. Repeating an import verifies unchanged files. Review links in Graph after importing. Keep the source vault as a backup until the imported records have been checked.

Link notes with `[[Projects/Launch]]` or a Markdown link such as `[Launch](Projects/Launch.md)`. The **Graph** shows links between notes and files that exist in this company's vault. Select a point to open its source. Search matches note paths and note text.

The company vault belongs to its workspace's data directory. Every company has its own vault. Switching workspaces switches the notes, attachments and graph available through the app.

Notes can be up to 2 MB. Attachments can be up to 90 MB. If another editor changes a note while you are editing, saving reports a conflict. Reload the saved note before applying your changes again.

Hidden paths, symbolic links, Windows device names and common credential file extensions are refused. Downloads are delivered as attachments. Markdown is stored as text.

Nod's **Settings → Vault** stores passwords and other credentials. Company Vault holds company knowledge and documents.

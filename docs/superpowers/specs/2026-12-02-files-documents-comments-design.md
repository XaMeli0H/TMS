# Company files, load documents and comments (design)

Date: 2026-12-02. Requests: `docs/requests/2026-11-30-colleague-13-points.md`, sections 10, 14 and 13.
Owner decisions: 406 (who sees the folders), 411 (a new Files section; existing files stay as they are).
Status: approved (decision 413, 2026-12-02). "My call" marks a choice the owner has not made.

## Why

- Safety needs one place with every paper a company audit asks for.
- Accounting has to open loads one by one to learn that the papers are in.
- Talk about a load is lost in chats.

## Goals

1. A Files section with fixed folders, own categories and own order.
2. Load documents of kind permit and revised rate confirmation.
3. Accounting sees which loads have all their papers.
4. A comment thread on each load.

Not goals: moving existing truck, trailer, accident or load files; reading text inside files; sharing a file by link; a file in two folders; push or email messages (group 6); mentions in comments.
It has failed if a person without the right can see a file, its name or its folder's contents.

## Approaches

1. **Chosen (411): a new Files section with its own tables and bucket.** Rights stay simple and existing files do not change. Cost: two places with files.
2. Folders over `room_files`. One place, but those files are read by other rights, so a mistake could open private papers.
3. Folders inside Safety and Accounting. Less menu, but no single search.

## A. Files section

- Page `/files` (the existing download route `/files/[id]` stays). Menu item Files; shown to a person who can view Safety or Accounting.
- Fixed folders, in this order:
  - Safety right: Company documentation, Accidents, Drivers qualification files, Hours of service, Vehicle maintenance record, Drug and alcohol, IFTA.
  - Accounting right: Accounting, Factoring.
- View right opens and downloads. Edit right uploads, moves, renames, links, removes and manages categories. Owners, room admins and platform admins can do everything.
- A room where the Safety or Accounting module is off does not have that module's folders.
- A "+" in a folder adds a category: a name, unique in the folder. One level deep (my call). A category can be renamed and archived; it must have no live files to be archived.
- Order: an Edit order mode with Move up and Move down, for folders and categories. One order for the whole room (my call). A folder moves within its own group.
- A file has a name, a note, an optional document date and an optional expiry date. Expired and "expires in 30 days" are marked in the list (my call); reminders are group 6.
- A file can be linked to one driver, truck, trailer or load (my call: one, not several). The card of that record gets a "Company files" section, shown only to people who may also see the folder. A person without the right to the record sees the file without a link.
- Moving: to any folder the person can edit. A move between Safety and Accounting changes who sees the file, so it asks for confirmation.
- Search by file name, category and linked record over the folders the person can see; 50 files a page.
- PDF, JPEG, PNG, HEIC or TIFF up to 25 MB, the same checks as `room_files`. Word and Excel files are not accepted (my call).
- Removing archives the row. The stored object stays, as everywhere in TMS.
- Every change is in the audit log. Only room owners and admins and platform admins read it (decision 416); they can still read old events of a switched-off module.

Data (migration 0048): tables `company_folders` (built-in key, position), `company_file_categories`, `company_files`; private bucket `company-files`. Clients only select; writes go through functions, as in 0035. Storage reads follow the live row's folder, so a move takes effect at once. The bucket joins the nightly backup in the same release.

## B. Load documents

- New kinds: Permit and Revised rate confirmation. The office and the driver's upload link accept Permit; only the office accepts Revised rate confirmation (my call).
- A revised rate confirmation also counts as the rate confirmation for invoicing (my call). Both the database check and `papers.ts` change together.
- "Fill from rate confirmation" is not changed.

## C. Papers complete

- Accounting's ready-to-invoice list gets a "Papers complete" tab and its count. A load is in it when nothing is in `documents_missing`.
- The Accounting menu item shows the count to people with Accounting rights.
- This is the notice until group 6 builds notifications (my call). The rule itself does not change.

## D. Comments on a load

- A Comments section on the load card: author, time, text up to 2000 characters; newest at the bottom.
- Anyone who can view loads reads. Anyone with loads edit writes.
- The author can edit or remove a comment for 15 minutes; after that only an owner or admin can remove it (my call). A removed comment leaves "Comment removed".
- Works on archived and paid loads for reading; writing stops on an archived load.
- Notes on the load stay. Drivers never see comments. A duplicated load starts with none.
- A load's row in the list does not count comments: the list reads only its own columns.

## Checks

Unit tests for the pure rules; qa-rls cases for each right, another room, module off, a moved file and storage reads; e2e for upload, move, link and comment.

## Release

Migration 0048 first, then the app. Existing data is not rewritten. Risk to know: Supabase Free has 1 GB of file storage in total, about 40 files of the largest size; the Files page shows the space company files use.

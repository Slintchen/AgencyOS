# Moving character sheets into their rules modules (contract 1.15.0, SDK 0.3.0)

**English** | [简体中文](sheet-migration.zh-CN.md)

Up to v1.0.0-rc.4 the platform kept every module's character sheets in its own MongoDB collection
`sheets`. From contract 1.15.0 each rules module keeps its own: the SDK's default implementation
stores them in the module's collection `{module id}Sheets` (for example `dice-chatSheets`) and the
copies tables keep when they end in `{module id}SheetSnapshots`. The server moves the existing
sheets by itself when it starts. Nothing needs to be run by hand; this page says what happens, how
to check it first and how to go back.

## What the server does

When a module that declares sheets starts, before it serves anything, the server:

1. creates the indexes of the module's collection;
2. copies every document of that module from `sheets` into it, **as it is**: the same id, version,
   owner, values, computed values, place in the owner's list (`slot`), operation id and the tokens
   of sheet work that was in progress. Seats (`Table.players[].sheetId`) and links name sheets by
   id, so they keep working, and clients see the same sheets with the same versions;
3. copies a document only where the module's collection has none with its id. A start that stopped
   half-way is finished by the next one; a sheet copied before (and maybe changed since) is never
   replaced by its old copy; two servers starting at once do not overwrite each other.

The log says `Moved N sheets of {module} into the module's collection` when it copied something.

- **`sheets` is never written again**, nor deleted: it stays exactly as it was at the upgrade, for a
  rollback. Delete it yourself once you no longer want to go back (back it up first).
- **A module that is not installed, or that no longer declares sheets,** leaves its sheets in
  `sheets`. They are copied when such a module starts. Until then nothing reads them:
  `GET /sheets/{id}` of such a sheet answers `404 SHEET_NOT_FOUND`.
- **A copy that fails** (a database error) fails that module's start: `GET /modules` shows it
  `failed`, its sheets answer `503 SHEET_UNAVAILABLE`, other modules run. Fix the cause and restart;
  the copy goes on where it stopped.
- **Work left at tables.** Sheet edits and actions in progress when the old server stopped left an
  entry on their table and a token on their sheet. The tokens are copied with the sheet; the first
  start clears the entries of stopped servers and takes the tokens back, as before.
- **A clash** can only come from a rollback in between (below): a sheet made under the old version
  may take the place (or operation id) of one made under the new version. It is copied all the
  same, into a free place and without its operation id, and counted as `moved`. Its owner may then
  have more sheets of that kind than the kind's `limit` and cannot create more until under it.

## Dry run

```powershell
npm run sheets:dry-run -- --uri mongodb://127.0.0.1:27118/triangle_agency
```

It reads only (counts, never contents) and writes nothing, not even an index. Without `--uri` it uses
`MONGODB_URI`, as the server does; `AGENCY_MODULES` decides which modules count as installed, as for
the server. `--json` prints the report as JSON. For each module found in `sheets` or declaring sheets
it gives:

- `state`: `migrates` (installed and declaring sheets: copied at the next start), `no-sheets`
  (installed, declaring none) or `not-installed` (both stay in `sheets`);
- the number of its sheets in `sheets`, how many of them are already in the module's collection,
  and how many the next start copies;

and the sheet work left at tables (entries, tables, sheets holding a token), which the first start
clears. Modules the registry refuses (an SDK it cannot run, for example a third-party module written
for SDK 0.2.x) are listed apart: their sheets stay in `sheets` until a version for SDK 0.3 is
installed.

## Rehearsal on a copy of the live data

Do this before upgrading the live server. Never point the new version, or the rehearsal, at the live
database; use a copy on a mongod of its own.

1. On the live machine, take a dump with the database's own tools (read-only for the live server):
   `mongodump --uri <live uri> --out <dump folder>`.
2. Start a throwaway mongod on another port and folder (for example
   `mongod --dbpath <empty folder> --port 27118`), and restore into it:
   `mongorestore --uri mongodb://127.0.0.1:27118 <dump folder>`.
3. Dry run against the copy with the live `AGENCY_MODULES`:
   `npm run sheets:dry-run -- --uri mongodb://127.0.0.1:27118/<database>`. Note the counts.
4. Start the new server against the copy (`MONGODB_URI` set to the copy, a free `PORT`, the live
   `AGENCY_MODULES`). Check the `Moved … sheets` lines and that `GET /modules` shows every module
   `running`.
5. Dry run again: every `migrates` module shows `to copy: 0`, and `copied already` equals the number
   in `sheets`. Open a few sheets and tables in the Web client: seats, versions and values as before.
6. Stop the server and the throwaway mongod, and delete the copy.

## Going back (rollback)

Stop the new server cleanly (so no sheet work is left in progress) and start the previous version on
the same database. It reads `sheets`, which is as it was when the new version first started.
What happened under the new version is not visible to it:

- sheet changes and sheets created under the new version (they are in the modules' collections);
- NPCs seated at tables (`npcs` on the table, which the old version ignores) and the copies kept at
  the end of tables (`{id}SheetSnapshots` and the table's `snapshotAt`, ignored too).

Upgrading again later copies the sheets made during the rollback, but **a sheet already copied keeps
its copy**: changes made to it during the rollback are not carried forward. To carry them forward
instead, back up and drop the module's collection `{id}Sheets` before upgrading again; the copy then
starts afresh from `sheets`, and the changes made under the new version the first time are lost.

## Copies kept at the end of a table

The copy is written right after the table's end. If the database fails at that moment, or the server
stops in between, the table is marked as still to keep: the next read of its sheets or the next
start writes the copies then. A sheet its owner changed in the meantime is kept as changed. A read
whose keep fails again answers `503 SHEET_UNAVAILABLE`, and the table stays marked. A copy
once written is never written again.

# Independent PowerShell 7 client

**English** | [简体中文](README.zh-CN.md)

`AgencyClient.ps1` implements HTTP/JSON, opaque bearer login/logout, errors and binary/text downloads using PowerShell 7 and .NET `HttpClient`. It imports no JavaScript, frontend code or database library. Install PowerShell 7 on Windows, macOS or Linux; the validated environment is Windows PowerShell 7.6.9.

```powershell
. ./examples/powershell/AgencyClient.ps1
$client = New-AgencyClient 'https://your-server.example/api/v1'
$protocol = Invoke-AgencyRequest $client GET '/protocol'
$password = Read-Host 'Password' -MaskInput
try {
  $user = Connect-Agency $client 'you@example.com' $password
  $cards = Invoke-AgencyRequest $client GET '/coc7/characters'
} finally {
  Disconnect-Agency $client
  Remove-Variable password
}
```

Keep the client object and password out of logs. Add platform-protected persistence if needed; this example stores no credentials on disk and performs no automatic retries. Socket.IO events require a compatible library/protocol implementation; the example deliberately uses the documented REST history and polling, not a pretend WebSocket connection.

`workflow.ps1` runs real player and GM workflows for both rule modules (using canonical `/ta/...` and `/coc7/...` routes), including custom weapon creation, review, dice, private chat and exports. It **creates data**. Use `npm run verify:independent-client` to provide a disposable server/database and temporary accounts automatically. The fixture drops only its randomly named test database afterward. It never uses the public production service. To use the script with your own isolated server, supply `AGENCY_API_BASE`, `AGENCY_GM_EMAIL`, `AGENCY_GM_PASSWORD`, `AGENCY_PLAYER_EMAIL`, `AGENCY_PLAYER_PASSWORD`; the player email must be new. Do not place credentials in arguments or commit them.

The workflow also plays a rules module it has no code for. When `GET /modules` lists a running module on the platform's generic table flow (the verification installs [`examples/modules/dice-chat`](../modules/dice-chat/README.md)), it starts a private table, joins it with the password, starts it, chats, makes free rolls with two visibilities and checks them in the chat and the roll log, and ends it, through `/tables` and `/dice/rolls` only. When the module declares sheets (`GET /modules` `sheets`, format 1) the stage also creates a sheet of the seated kind, joins with it and reads the table's sheets as the host, using nothing but the template. Where the template allows, it also changes the first field the player may edit whose type it changes generically (integer, number, boolean, text; and checks that a stale `version` is refused) and runs the first action the sheet offers at the table without a row. Both are optional in a declaration, so they are skipped when there is none, except when `AGENCY_GENERIC_MODULE` names the module (as the verification does with the sample): then they are required. Where the server offers NPC seats (contract 1.15.0, `sheets.npc-seats-v1`) and a kind is marked `hostSeat`, the host also creates a sheet of that kind and seats it at the table (`POST /tables/{id}/sheets`; a player is refused), and checks it in `Table.npcs` and, with `seat` `npc`, among the table's sheets, which players read too. Where the server keeps sheets at a table's end (`sheets.snapshots-v1`), after the end the host reads the copies of the seated sheets (`snapshot` set, nothing editable), renames the NPC and checks the copy did not change, and a player gets none. `AGENCY_GENERIC_MODULE` names the module to require; without it the stage uses any such module, or is skipped when there is none.

Where the server offers scene channels (contract 1.25.0, `tables.scene-chat-v1`) and the module takes part, the workflow opens a second table with two scenes. The player reads only messages and rolls of their own scene, loses the old scene's history after moving, and is refused when speaking in a scene they are not in. The host filters by scene. A second player then changes faction: only now do the faction channels open, and each player reads only their own. Where the server takes the built-in character art for map pawns (contract 1.26.0, `tables.pack-pawns-v1`), one scene also has such a pawn: the script downloads the pack, finds the parts the recipe names, checks that the host and the player get the recipe as published, and that a recipe for another pack is refused. `AgencyClient.ps1` has three functions for the channels:

```powershell
$channels = Get-AgencyChannel $client $tableId                          # channels usable now
$page = Get-AgencyTableHistory $client $tableId -Scene $channels.scenes[0].id  # also -Faction, -TableOnly, -Kind rolls, -Before
$null = Send-AgencyTableMessage $client $tableId 'Whispering' -Scene $channels.scenes[0].id
if ($channels.factionChat) {
  $null = Send-AgencyTableMessage $client $tableId 'For our side only' -Faction $channels.factions[0].name
}
```

A message without `-Scene` or `-Faction` goes to the whole table. A refused message is never redirected there: read the channels again and let the user choose.

With `tables.scenario-adapters-v1` the generic-table example also requires `studio.launch: "generic"`. Before saving, it sends the sample manuscript to `POST /scenario-studio/check`, checks that the receipt contains only `module` and `valid`, and compares the host's draft list before and after. This explicit check sends host notes too; do not run it automatically on a user's project.

With Scenario Studio and `tables.scenario-resources-v1`, the host publishes a private draft and opens the table with `scenarioReleaseId`. Players see the public map description, then a different clue after the chapter change, but not the NPC notes or template. With tactical events, a tactical map and `tables.tactical-setup-v1`, the host also binds the test player's card to `hero` during recruitment. `PUT /tables/{id}/tactical-setup` sends only the chapter `resourceId`, slot bindings and both current revisions. The running event turns the bound pawn and shows its dialogue to the witness without sending the action or host notes.

With `tables.scenario-releases-v1` (contract 1.36.0), the host advances table A, revises the same draft and publishes again. The script pages through `GET /scenario-studio/releases?module=…&draftId=…&limit=1` using `nextBefore` as `before`, and checks that the player cannot see the host’s summaries. Table B starts at the revised opening and table C at the original opening, both at progress `version: 0`. A stays on the second chapter of the original release. Repeating `POST /tables` with the same request and `operationId` returns B; changing only `scenarioReleaseId` returns 409, so C uses a new operation ID.

The workflow contains no imports from `apps/web` or the JS example. Node is used only by the fixture to launch the test server and create the server-side GM, as required by the platform's admin policy. All six requested stages—login, character, enrollment, chat, dice, ending—are performed by PowerShell over HTTP. Messages/files are checked through the receiving account and final exports. No Node runtime is required by `AgencyClient.ps1` itself.

Original example code is under the [MIT License](../LICENSE), separate from the repository's AGPL. Protocol interoperability does not require using this sample implementation.

using System.Net;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

static class CocPlayChecks
{
    public static async Task Run(string directory, Action<bool, string> check)
    {
        var card = Json.Object(new { id = "card", ownerId = "player", resources = new { luck = 20 } });
        var message = Json.Object(new { id = "roll", userId = "player", kind = "roll", roll = new { kind = "skill", characterId = "card", value = 50, target = 40, level = "failure" } });
        check(CocPlayControls.LuckLimit(message, [card], "player", null) == 20 && CocPlayControls.LuckLimit(message, [card], "other", null) == 0, "Luck controls only spend the current user's investigator resources");
        foreach (var kind in new[] { "sanity", "luck", "custom", "damage" }) { var excluded = message.Copy(); excluded["roll"]!["kind"] = kind; check(CocPlayControls.LuckLimit(excluded, [card], "player", null) == 0, kind + " results do not expose Luck spending"); }
        foreach (var level in new[] { "critical", "fumble" }) { var excluded = message.Copy(); excluded["roll"]!["level"] = level; check(CocPlayControls.LuckLimit(excluded, [card], "player", null) == 0, level + " cannot be changed with Luck"); }
        var low = message.Copy(); low["roll"]!["value"] = 3; check(CocPlayControls.LuckLimit(low, [card], "player", null) == 1, "Luck preview never offers a manufactured 01");
        low["roll"]!["luck"] = new JsonObject(); check(CocPlayControls.LuckLimit(low, [card], "player", null) == 0, "a spent result has no second Luck button");
        low = message.Copy(); low["roll"]!["malfunction"] = true; check(CocPlayControls.LuckLimit(low, [card], "player", null) == 0, "firearm malfunction does not expose Luck spending");
        var combat = Json.Object(new { combatId = "combat", version = 7, status = "active", pending = new { phase = "luck", attackMessageId = "roll", attacker = "investigator:card", confirmed = Array.Empty<string>() } });
        message["roll"]!["combatId"] = "combat";
        check(CocPlayControls.LuckLimit(message, [card], "player", combat) == 20 && CocPlayControls.LuckLimit(message, [card], "player", null) == 0, "battle Luck requires a matching current pending result");
        combat["pending"]!["confirmed"]!.AsArray().Add("investigator:card"); check(CocPlayControls.LuckLimit(message, [card], "player", combat) == 0, "confirmed combat results cannot offer Luck");
        var text = Json.Object(new { userId = "player", kind = "text" });
        check(CocPlayControls.CanRetract(text, "player", false, false) && !CocPlayControls.CanRetract(text, "other", false, false) && CocPlayControls.CanRetract(text, "keeper", true, true), "recall buttons respect ownership and room Keeper moderation");
        text["kind"] = "image"; check(CocPlayControls.CanRetract(text, "player", false, false) && !CocPlayControls.CanRetract(text, "player", false, true), "public images can be recalled without inventing private image operations");
        text["retractedAt"] = "now"; check(!CocPlayControls.CanRetract(text, "keeper", true, false), "recalled messages cannot be recalled again");
        var fields = Json.Object(new { target = "npc:enemy", weapon = 2 }); var command = CocPlayControls.Command(combat, "attack", fields); combat["version"] = 9; fields["weapon"] = 3;
        check(command.Number("version") == 7 && command.Number("weapon") == 2 && Guid.TryParse(command.Text("operationId"), out _), "native combat commands freeze the displayed version and selected weapon");
        var preferences = new SettingsStore(Path.Combine(directory, "play")); var hub = new StateHub(); var session = new SessionStore(hub, preferences); session.Set(new("http://127.0.0.1:3001", "coc7", new("user", "", "", "player")), "test");
        var calls = new List<string>();
        var transport = new HttpTransport(new HttpClient(new FakeHandler(req => { var path = req.RequestUri!.AbsolutePath; calls.Add(path); return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(path.EndsWith("/protocol") ? "{\"data\":{\"capabilities\":[\"coc7.combat-v1\",\"coc7.npc-speech\"]}}" : "{\"data\":{\"combat\":null}}") }); })), session);
        var disk = new SqliteCacheStore(Path.Combine(directory, "play-cache")); var store = new WorkspaceStore(transport, session, disk, hub);
        await store.LoadCocPlayAsync("/coc7/scenarios/test", false);
        check(calls.Any(p => p.EndsWith("/combat")) && !calls.Any(p => p.EndsWith("/npcs")), "players load the shared combat projection without requesting Keeper NPC data");
        check(await disk.ReadAsync(SqliteCacheStore.Key(session.Current, "/coc7/scenarios/test/combat")) is null, "combat state stays out of persistent offline snapshots");
        calls.Clear(); var oldTransport = new HttpTransport(new HttpClient(new FakeHandler(req => { calls.Add(req.RequestUri!.AbsolutePath); return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound) { Content = new StringContent("{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"old server\"}}") }); })), session);
        var oldStore = new WorkspaceStore(oldTransport, session, disk, hub); await oldStore.LoadCocPlayAsync("/coc7/scenarios/test", true); await oldStore.ReadCombatAsync("/coc7/scenarios/test");
        check(calls.Count == 1 && calls[0].EndsWith("/protocol"), "legacy servers do not receive unsupported combat or NPC calls");
    }
}

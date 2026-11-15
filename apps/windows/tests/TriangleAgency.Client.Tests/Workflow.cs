using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
static class Workflow
{
    public static async Task Run(string directory)
    {
        var address = Environment.GetEnvironmentVariable("AGENCY_API_BASE") ?? throw new Exception("No isolated test server configured");
        var root = address.Replace("/api/v1", "");
        var hub = new StateHub(); var settings = new SettingsStore(Path.Combine(directory, "workflow")); await settings.SaveAsync(s => s with { BaseUrl = root });
        (SessionStore Session, HttpTransport Api, AuthService Auth) Client() { var s = new SessionStore(hub, settings); var a = new HttpTransport(new HttpClient { Timeout = TimeSpan.FromSeconds(15) }, s); var auth = new AuthService(a, s, new MemoryCredentials(), settings, new SqliteCacheStore(Path.Combine(directory, Guid.NewGuid().ToString())), hub); a.Unauthorized = () => auth.LogoutAsync(true); return (s, a, auth); }
        var gm = Client(); var player = Client();
        string Env(string key) => Environment.GetEnvironmentVariable(key) ?? throw new Exception("Missing test credential");
        async Task<JsonNode> Get(HttpTransport a, string p) => await a.SendAsync(HttpMethod.Get, p);
        async Task<JsonNode> Post(HttpTransport a, string p, object? b = null) => await a.SendAsync(HttpMethod.Post, p, Json.Object(b ?? new { }));
        try
        {
            await gm.Auth.LoginAsync(Env("AGENCY_GM_EMAIL"), Env("AGENCY_GM_PASSWORD"), false);
            await player.Auth.RegisterAsync(Env("AGENCY_PLAYER_EMAIL"), "原生跨语言测试", Env("AGENCY_PLAYER_PASSWORD"), false);
            await player.Auth.LogoutAsync(); await player.Auth.LoginAsync(Env("AGENCY_PLAYER_EMAIL"), Env("AGENCY_PLAYER_PASSWORD"), false);
            var c = await Get(player.Api, "/characters/me"); var catalog = await Get(player.Api, "/catalog");
            c = await player.Api.SendAsync(HttpMethod.Patch, "/characters/me", Json.Object(new { version = c.Number("version"), name = "C# 特工", anomaly = catalog["anomalies"]![0].Text("id") }));
            var m = await Post(gm.Api, "/missions", new { code = "CS-" + Guid.NewGuid().ToString("N")[..8], name = "原生公开接口验证", type = "retrieval", scheduledAt = DateTimeOffset.UtcNow.ToString("O"), summary = "隔离测试", capacity = 1 }); var mp = "/missions/" + m.Text("id");
            await Post(player.Api, mp + "/join"); m = await Post(gm.Api, mp + "/start"); var rp = "/rooms/" + m.Text("roomId");
            var chat = await Post(player.Api, rp + "/messages", new { kind = "text", text = "C# 独立客户端消息" }); var roll = await Post(player.Api, rp + "/rolls", new { purpose = "ask_the_agency", quality = "professionalism", label = "协议验证" });
            if (roll["roll"]?["dice"]?.AsArray().Count != 6) throw new Exception("Missing authoritative dice");
            // Exercise the production C# Socket.IO adapter, including auth and room acknowledgement.
            var wsStore = new WorkspaceStore(player.Api, player.Session, new SqliteCacheStore(Path.Combine(directory, "socket")), hub);
            await using (var realtime = new RealtimeClient(player.Session, wsStore, hub)) { await realtime.ConnectAsync(); await realtime.JoinRoomAsync(m.Text("roomId")); using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15)); while (realtime.State != "Online") await Task.Delay(50, deadline.Token); }
            await Post(gm.Api, mp + "/complete"); await player.Api.SendAsync(HttpMethod.Put, mp + "/reports/me", Json.Object(new { outcome = "captured", alias = "测试", behavior = "测试", focus = "测试", domain = "测试", reportedChaos = roll["roll"].Number("chaos"), looseEnds = 0, narrative = "原生验证" }));
            await gm.Api.SendAsync(HttpMethod.Patch, mp + "/reports/" + player.Session.Current.User!.Id + "/review", Json.Object(new { status = "approved", note = "已核对" })); await Post(gm.Api, mp + "/finalize", new { outcome = "captured", reportQuality = "complete", finalGrade = "A", looseEnds = 0 });
            Console.WriteLine("PASS C# TA login/card/join/chat/dice/Socket.IO/report/end/settlement");
            var taOffline = await Get(player.Api, "/offline/snapshot?module=ta"); if (taOffline["account"].Text("id") != player.Session.Current.User!.Id) throw new Exception("Wrong snapshot identity"); player.Session.SwitchModule("coc7");
            var cocCatalog = await Get(player.Api, "/coc7/catalog"); var batch = await Post(player.Api, "/coc7/generation-batches"); c = await Post(player.Api, "/coc7/characters", new { batchId = batch.Text("id"), choice = 0, method = "random", profile = new { name = "C# 调查员", age = 25, occupationId = cocCatalog["occupations"]![0].Text("id") } });
            var s = await Post(gm.Api, "/coc7/scenarios", new { title = "C# 调查", summary = "独立协议验证", capacity = 1, startMode = "when_full" }); var sp = "/coc7/scenarios/" + s.Text("id");
            await Post(player.Api, sp + "/join", new { characterId = c.Text("id") }); await Post(gm.Api, sp + "/reviews/" + player.Session.Current.User.Id, new { characterId = c.Text("id"), cardVersion = c.Number("version"), decision = "approved" }); await Post(gm.Api, sp + "/start");
            await Post(player.Api, sp + "/messages", new { content = "C# 公开调查消息" }); await Post(player.Api, sp + "/rolls", new { kind = "attribute", key = "INT", purpose = "检查现场" }); await Post(player.Api, sp + "/whispers/" + s.Text("keeperId") + "/messages", new { operationId = Guid.NewGuid().ToString(), content = "C# 密语" }); await Post(gm.Api, sp + "/end");
            Console.WriteLine("PASS C# CoC generation/card/review/join/chat/percentile/whisper/end");
            var cocOffline = await Get(player.Api, "/offline/snapshot?module=coc7"); if (cocOffline.Number("schemaVersion") != 1 || cocOffline["resources"]!.AsArray().Any(r => r.Text("path").Contains("whispers"))) throw new Exception("Invalid public offline export");
            await new OfflineSnapshotService(player.Api, player.Session, new SqliteCacheStore(Path.Combine(directory, "offline-integration"))).TrySyncAsync(); Console.WriteLine("PASS C# public offline snapshots for both modules; excluded private conversations");
        }
        finally { await player.Auth.LogoutAsync(); await gm.Auth.LogoutAsync(); }
    }
}

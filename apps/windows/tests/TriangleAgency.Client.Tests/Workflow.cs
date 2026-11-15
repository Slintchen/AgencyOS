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
        async Task<JsonNode> Post(HttpTransport a, string p, object? b = null) { try { return await a.SendAsync(HttpMethod.Post, p, Json.Object(b ?? new { })); } catch (AgencyApiException e) { throw new Exception(p + ": " + e.Message + " " + string.Join("; ", e.Error.Details?.Select(d => d.Path + ": " + d.Message) ?? []), e); } }
        try
        {
            await gm.Auth.LoginAsync(Env("AGENCY_GM_EMAIL"), Env("AGENCY_GM_PASSWORD"), false);
            await player.Auth.RegisterAsync(Env("AGENCY_PLAYER_EMAIL"), "原生跨语言测试", Env("AGENCY_PLAYER_PASSWORD"), false);
            await player.Auth.LogoutAsync(); await player.Auth.LoginAsync(Env("AGENCY_PLAYER_EMAIL"), Env("AGENCY_PLAYER_PASSWORD"), false);
            var c = await Get(player.Api, "/characters/me"); var catalog = await Get(player.Api, "/catalog");
            c = await player.Api.SendAsync(HttpMethod.Patch, "/characters/me", Json.Object(new { version = c.Number("version"), name = "C# 特工", anomaly = catalog["anomalies"]![0].Text("id") }));
            var qualities = new JsonObject(); foreach (var quality in catalog["qualities"]!.AsArray()) qualities[quality!.Text("id")] = Json.Object(new { current = quality.Text("id") == "professionalism" ? 9 : 0, max = quality.Text("id") == "professionalism" ? 9 : 0 });
            c = await player.Api.SendAsync(HttpMethod.Patch, "/characters/me", Json.Object(new { version = c.Number("version"), qualities, relationships = new[] { new { id = Guid.NewGuid().ToString(), name = "联系人", playedBy = "同事", description = "公开接口验证", connection = 1, networked = false, bonus = "", active = false } }, requisitions = new[] { new { id = Guid.NewGuid().ToString(), name = "封存箱", effect = "记录", uses = 1, maxUses = 1 } }, customTracks = new[] { new { id = Guid.NewGuid().ToString(), name = "调查进度", capacity = 5, value = 1 } } }));
            c = await Post(gm.Api, "/gm/characters/" + c.Text("id") + "/work-life/time", new { version = c.Number("version"), availableTime = 3, operationId = Guid.NewGuid().ToString() });
            c = await Post(player.Api, "/characters/me/work-life/mark", new { version = c.Number("version"), track = "anomaly", position = 1, operationId = Guid.NewGuid().ToString() });
            if (c["workLife"]!["anomaly"]![0]!.ToString() != "marked" || c["workLife"]!["reality"]![29]!.ToString() != "struck" || c.Number("timeBudget") != 2) throw new Exception("Career time semantics drift");
            var documentAccess = await Get(player.Api, "/documents"); var privilege = documentAccess["peekableCodes"]!.AsArray().First(v => !c["unlockedCodes"]!.AsArray().Any(k => k!.ToString() == v!.ToString()))!.ToString();
            c = await gm.Api.SendAsync(HttpMethod.Patch, "/gm/characters/" + c.Text("id"), Json.Object(new { version = c.Number("version"), unlockedCodes = c["unlockedCodes"]!.AsArray().Select(v => v!.ToString()).Append(privilege).ToArray() })); if (!c["unlockedCodes"]!.AsArray().Any(v => v!.ToString() == privilege)) throw new Exception("Privilege grant missing");
            var mail = await Post(player.Api, "/mail", new { operationId = Guid.NewGuid().ToString(), audience = "selected", recipientIds = new[] { gm.Session.Current.User!.Id }, subject = "C# 内部邮件", body = "独立客户端验证" }); await Get(gm.Api, "/mail?box=inbox"); await Get(gm.Api, "/mail/" + mail.Text("id")); await gm.Api.SendAsync(HttpMethod.Patch, "/mail/" + mail.Text("id") + "/read", new());
            var notice = await Post(gm.Api, "/announcements", new { operationId = Guid.NewGuid().ToString(), title = "原生公开公告验证", content = "独立流程", level = "important" }); await Get(player.Api, "/announcements/pending"); await Post(player.Api, "/announcements/" + notice.Text("id") + "/acknowledge");
            var m = await Post(gm.Api, "/missions", new { code = "CS-" + Guid.NewGuid().ToString("N")[..8], name = "原生公开接口验证", type = "retrieval", scheduledAt = DateTimeOffset.UtcNow.ToString("O"), summary = "隔离测试", capacity = 1 }); var mp = "/missions/" + m.Text("id");
            await Post(player.Api, mp + "/join"); m = await Post(gm.Api, mp + "/start"); var rp = "/rooms/" + m.Text("roomId");
            var chat = await Post(player.Api, rp + "/messages", new { kind = "text", text = "C# 独立客户端消息" }); var roll = await Post(player.Api, rp + "/rolls", new { purpose = "ask_the_agency", quality = "professionalism", label = "协议验证" });
            if (roll["roll"]?["dice"]?.AsArray().Count != 6) throw new Exception("Missing authoritative dice");
            // Exercise the production C# Socket.IO adapter, including auth and room acknowledgement.
            var wsStore = new WorkspaceStore(player.Api, player.Session, new SqliteCacheStore(Path.Combine(directory, "socket")), hub);
            await using (var realtime = new RealtimeClient(player.Session, wsStore, hub)) { await realtime.ConnectAsync(); await realtime.JoinRoomAsync(m.Text("roomId")); using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15)); while (realtime.State != "Online") await Task.Delay(50, deadline.Token); }
            await Post(gm.Api, mp + "/complete"); await player.Api.SendAsync(HttpMethod.Put, mp + "/reports/me", Json.Object(new { outcome = "captured", alias = "测试", behavior = "测试", focus = "测试", domain = "测试", reportedChaos = roll["roll"].Number("chaos"), looseEnds = 0, narrative = "原生验证" }));
            await gm.Api.SendAsync(HttpMethod.Patch, mp + "/reports/" + player.Session.Current.User!.Id + "/review", Json.Object(new { status = "approved", note = "已核对" })); await Post(gm.Api, mp + "/finalize", new { outcome = "captured", reportQuality = "complete", finalGrade = "A", looseEnds = 0, additionalAwards = new[] { new { playerId = player.Session.Current.User.Id, commendations = 0, demerits = 0, growth = new { reality = 1 } } } });
            var rewarded = await Get(player.Api, "/characters/me"); if (rewarded["workLife"]!["reality"]![0]!.ToString() != "marked" || rewarded["workLife"]!["competency"]![28]!.ToString() != "empty") throw new Exception("Reward growth incorrectly struck another track");
            Console.WriteLine("PASS C# TA login/card/join/chat/dice/Socket.IO/report/end/settlement");
            var taOffline = await Get(player.Api, "/offline/snapshot?module=ta"); if (taOffline["account"].Text("id") != player.Session.Current.User!.Id) throw new Exception("Wrong snapshot identity"); player.Session.SwitchModule("coc7");
            var cocCatalog = await Get(player.Api, "/coc7/catalog"); var batch = await Post(player.Api, "/coc7/generation-batches"); c = await Post(player.Api, "/coc7/characters", new { batchId = batch.Text("id"), choice = 0, method = "random", profile = new { name = "C# 调查员", age = 25, occupationId = cocCatalog["occupations"]![0].Text("id") } });
            var editor = new CharacterDraft(c.AsObject()); editor.Profile["backpack"]!["items"]![0] = Json.Object(new { name = "急救包", icon = "🩹", quantity = 3 });
            editor.Profile["backpack"]!["weapons"]![1] = Json.Object(new { typeId = "custom", name = "平衡测试左轮", custom = new { skill = "斗殴", damage = "2D3+DB", range = "15 码", attacks = "1", ammo = "6", malfunction = "100", impale = true } });
            editor.Profile["background"]!["rows"]![0]!["value"] = "独立 C# 完整编辑"; editor.Profile["wealth"]!["description"] = "公开接口资产记录"; editor.Skill("left-33")["personal"] = 5;
            var preview = await Post(player.Api, "/coc7/sheet-preview", editor.Preview()); if (preview["weapons"]![1]!.Text("damage") != "2D3+DB") throw new Exception("Custom weapon preview drift");
            c = await player.Api.SendAsync(HttpMethod.Patch, "/coc7/characters/" + c.Text("id"), editor.Patch());
            if (c["profile"]!["backpack"]!["items"]![0]!.Number("quantity") != 3 || c["profile"]!["background"]!["rows"]![0]!.Text("value") != "独立 C# 完整编辑") throw new Exception("Full editor lost input");
            var s = await Post(gm.Api, "/coc7/scenarios", new { title = "C# 调查", summary = "独立协议验证", capacity = 1, startMode = "when_full" }); var sp = "/coc7/scenarios/" + s.Text("id");
            await Post(player.Api, sp + "/join", new { characterId = c.Text("id") }); await Post(gm.Api, sp + "/reviews/" + player.Session.Current.User.Id, new { characterId = c.Text("id"), cardVersion = c.Number("version"), decision = "approved" }); await Post(gm.Api, sp + "/start");
            await Post(player.Api, sp + "/messages", new { content = "C# 公开调查消息" }); await Post(player.Api, sp + "/rolls", new { kind = "attribute", key = "INT", purpose = "检查现场" }); await Post(player.Api, sp + "/whispers/" + s.Text("keeperId") + "/messages", new { operationId = Guid.NewGuid().ToString(), content = "C# 密语" });
            var npcPreview = await Post(gm.Api, sp + "/npcs/import-text", new { text = "古董商\n力量 50 体质 45 体型 55 敏捷 60 智力 65 意志 50\nHP 10 SAN 50" }); var npc = await Post(gm.Api, sp + "/npcs", new { name = "古董商", stats = new Dictionary<string,int> { ["STR"] = 50, ["CON"] = 45, ["SIZ"] = 55, ["DEX"] = 60, ["INT"] = 65, ["POW"] = 50 }, hp = 10, hpMax = 10, san = 50 });
            npc = await gm.Api.SendAsync(HttpMethod.Patch, sp + "/npcs/" + npc.Text("id"), Json.Object(new { version = npc.Number("version"), name = "古董商", stats = new Dictionary<string,int> { ["INT"] = 65 }, hp = 9, hpMax = 10, san = 50 })); await Post(gm.Api, sp + "/npcs/" + npc.Text("id") + "/rolls", new { kind = "attribute", key = "INT", purpose = "NPC私密线索", audience = "keeper" });
            if ((await Get(player.Api, sp + "/messages"))["items"]!.AsArray().OfType<JsonObject>().Any(m => m.Text("content").Contains("NPC私密线索"))) throw new Exception("NPC private roll leaked");
            var privateRollBody = new { operationId = Guid.NewGuid().ToString(), kind = "attribute", key = "INT", purpose = "私密线索检定" }; var privateRollPath = sp + "/whispers/" + s.Text("keeperId") + "/rolls";
            var privateRoll = await Post(player.Api, privateRollPath, privateRollBody); var sameRoll = await Post(player.Api, privateRollPath, privateRollBody);
            if (privateRoll.Text("id") != sameRoll.Text("id")) throw new Exception("Private roll retry generated another result");
            try { await player.Api.SendAsync(HttpMethod.Patch, "/coc7/characters/" + c.Text("id"), Json.Object(new { version = c.Number("version"), profile = c["profile"] })); throw new Exception("Enrolled card edit accepted"); } catch (AgencyApiException e) when (e.Status is 403 or 409) { }
            var bp = sp + "/characters/" + c.Text("id") + "/backpack"; var operation = new ConfirmedOperation(); var use = operation.Prepare(Json.Object(new { version = c.Number("version"), action = "use", slot = 0, quantity = 1, consumable = true, reason = "救治同伴" }));
            c = await Post(player.Api, bp, use); var repeated = await Post(player.Api, bp, use);
            if (c.Number("version") != repeated.Number("version") || repeated["profile"]!["backpack"]!["items"]![0]!.Number("quantity") != 2) throw new Exception("Consumable retry applied twice");
            c = await Post(gm.Api, bp, new { version = c.Number("version"), operationId = Guid.NewGuid().ToString(), action = "add", slot = 1, item = new { name = "线索纸条", icon = "📜", quantity = 1 }, reason = "在桌上找到" });
            c = await Post(gm.Api, bp, new { version = c.Number("version"), operationId = Guid.NewGuid().ToString(), action = "remove", slot = 1, quantity = 1, lossKind = "damaged", reason = "被火焚毁" });
            c = await Post(gm.Api, "/coc7/characters/" + c.Text("id") + "/growth", new { version = c.Number("version"), operationId = Guid.NewGuid().ToString(), scenarioId = s.Text("id"), skillId = "left-33", mode = "direct", amount = 1, reason = "实战经验", experienceConfirmed = true });
            c = await Post(gm.Api, "/coc7/characters/" + c.Text("id") + "/growth", new { version = c.Number("version"), operationId = Guid.NewGuid().ToString(), scenarioId = s.Text("id"), skillId = "left-33", mode = "check", reason = "调查后的练习", experienceConfirmed = true });
            var record = (await Get(gm.Api, sp + "/messages"))["items"]!.AsArray().OfType<JsonObject>().Select(m => m.Text("content")).ToArray(); if (!record.Any(m => m.Contains("救治同伴")) || !record.Any(m => m.Contains("实战经验")) || !record.Any(m => m.Contains("被火焚毁"))) throw new Exception("Missing inventory/growth announcements");
            if (record.Any(m => m.Contains("私密线索检定") || m.Contains("C# 密语"))) throw new Exception("Whisper leaked into public stream");
            Console.WriteLine("PASS C# full profile/background/wealth/custom weapon preview, enrollment lock, idempotent consumable use, KP inventory and both growth modes");
            var publicDiceBody = new { operationId = Guid.NewGuid().ToString(), count = 3, sides = 6, purpose = "C# 自定义骰" };
            var customDice = await Post(player.Api, sp + "/dice", publicDiceBody); var customRetry = await Post(player.Api, sp + "/dice", publicDiceBody);
            if (customDice.Text("id") != customRetry.Text("id") || customDice["roll"]!["results"]!.AsArray().Sum(n => n!.GetValue<int>()) != customDice["roll"]!.Number("total")) throw new Exception("Custom dice receipt mismatch");
            var speech = await Post(gm.Api, sp + "/messages", new { content = "C# NPC 发言", npcId = npc.Text("id") }); if (speech.Text("author") != "古董商") throw new Exception("NPC identity missing");
            var recalled = await Post(player.Api, sp + "/messages", new { content = "C# 撤回测试" }); await Post(player.Api, sp + "/messages/" + recalled.Text("id") + "/retract", new { operationId = Guid.NewGuid().ToString() });
            var changedMessages = await Post(player.Api, sp + "/messages/updates", new { ids = new[] { recalled.Text("id") } }); if (changedMessages["items"]![0]!.Text("retractedAt").Length == 0) throw new Exception("Recall update missing");
            JsonNode? eligibleLuck = null;
            for (var attempt = 0; attempt < 30 && eligibleLuck is null; attempt++) { var r = await Post(player.Api, sp + "/rolls", new { kind = "attribute", key = "INT", purpose = "C# 燃运验证" }); if (r["roll"]!.Number("value") > 2 && r["roll"]!.Text("level") is not ("critical" or "fumble")) eligibleLuck = r; }
            if (eligibleLuck is null) throw new Exception("No eligible Luck roll");
            c = await Get(player.Api, "/coc7/characters/" + c.Text("id")); var luckBefore = c["resources"]!.Number("luck"); var luckBody = new { operationId = Guid.NewGuid().ToString(), amount = 1 };
            var lucky = await Post(player.Api, sp + "/rolls/" + eligibleLuck.Text("id") + "/luck", luckBody); await Post(player.Api, sp + "/rolls/" + eligibleLuck.Text("id") + "/luck", luckBody);
            c = await Get(player.Api, "/coc7/characters/" + c.Text("id")); if (c["resources"]!.Number("luck") != luckBefore - 1 || lucky["roll"]!.Number("value") != eligibleLuck["roll"]!.Number("value") - 1) throw new Exception("Luck charged twice");
            var thread = sp + "/whispers/" + s.Text("keeperId"); await Post(player.Api, thread + "/dice", new { operationId = Guid.NewGuid().ToString(), count = 2, sides = 3, purpose = "C# private custom" });
            var privateText = await Post(player.Api, thread + "/messages", new { operationId = Guid.NewGuid().ToString(), content = "C# private recall" }); await Post(player.Api, thread + "/messages/" + privateText.Text("id") + "/retract", new { operationId = Guid.NewGuid().ToString() }); await Post(player.Api, thread + "/messages/updates", new { ids = new[] { privateText.Text("id") } });
            var enemy = await Post(gm.Api, sp + "/npcs", new { name = "训练对手", stats = new Dictionary<string,int> { ["STR"] = 50, ["CON"] = 50, ["SIZ"] = 50, ["DEX"] = 5 }, hp = 100, hpMax = 100, damageBonus = "0", skills = new[] { new { name = "闪避", value = 20 } }, weapons = new[] { new { name = "训练棍", skill = "斗殴", value = 20, damage = "1D3" } } });
            await Get(gm.Api, sp + "/combat/options");
            var combat = (await Post(gm.Api, sp + "/combat/start", new { operationId = Guid.NewGuid().ToString(), mode = "manual", members = new[] { new { kind = "investigator", id = c.Text("id"), side = "A" }, new { kind = "npc", id = enemy.Text("id"), side = "B" } } }))["combat"]!;
            async Task Command(string action, string? target = null, string? defense = null) { var body = Json.Object(new { operationId = Guid.NewGuid().ToString(), combatId = combat.Text("combatId"), version = combat.Number("version"), action }); if (target is not null) body["target"] = target; if (defense is not null) body["defense"] = defense; combat = (await Post(gm.Api, sp + "/combat/commands", body))["combat"]!; }
            await Command("attack", "npc:" + enemy.Text("id")); await Command("respond", defense: "dodge"); if (combat["pending"]!.Text("phase") != "luck") throw new Exception("Missing pre-damage confirmation"); await Command("confirm"); if (combat.Text("status") == "active") await Command("end");
            Console.WriteLine("PASS C# custom dice/replay, character and NPC identity, public/private recall, Luck debit/replay, manual combat response/confirmation/end");
            await Post(gm.Api, sp + "/end");
            Console.WriteLine("PASS C# CoC generation/card/review/join/chat/percentile/whisper/end");
            var cocOffline = await Get(player.Api, "/offline/snapshot?module=coc7"); if (cocOffline.Number("schemaVersion") != 1 || cocOffline["resources"]!.AsArray().Any(r => r.Text("path").Contains("whispers"))) throw new Exception("Invalid public offline export");
            await new OfflineSnapshotService(player.Api, player.Session, new SqliteCacheStore(Path.Combine(directory, "offline-integration"))).TrySyncAsync(); Console.WriteLine("PASS C# public offline snapshots for both modules; excluded private conversations");
        }
        finally { await player.Auth.LogoutAsync(); await gm.Auth.LogoutAsync(); }
    }
}

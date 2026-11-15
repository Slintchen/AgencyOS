using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

static class P0Checks
{
    public static async Task Run(string directory, Action<bool, string> check)
    {
        var root = Path.Combine(directory, "p0"); var preferences = new SettingsStore(root); var bus = new StateHub(); var session = new SessionStore(bus, preferences); var user = new User(Guid.NewGuid().ToString(), "p0@test.invalid", "P0", "player"); session.Set(session.Current with { User = user }, "not-written-to-disk");
        var s = session.Current; var protector = new TestProtector(); var vaultPath = Path.Combine(root, "private"); var vault = new RecoveryVault(vaultPath, protector);
        await vault.SaveDraftsAsync(s, Json.Object(new { messages = new Dictionary<string, string> { ["/rooms/test"] = "private-draft-unique-marker" } }));
        var encrypted = File.ReadAllBytes(Directory.GetFiles(vaultPath).Single()); check(!Encoding.UTF8.GetString(encrypted).Contains("private-draft-unique-marker"), "recovery drafts are encrypted at rest");
        var restored = await new RecoveryVault(vaultPath, protector).ReadAsync(s); check(restored["drafts"]!["messages"]!.Text("/rooms/test") == "private-draft-unique-marker", "a fresh client instance restores authored drafts");
        var other = s with { User = user with { Id = Guid.NewGuid().ToString() } }; check((await vault.ReadAsync(other))["drafts"]!.AsObject().Count == 0, "recovery is isolated by account");
        check((await vault.ReadAsync(s with { Module = "coc7" }))["drafts"]!.AsObject().Count == 0, "recovery is isolated by rules module");
        check((await vault.ReadAsync(s with { User = user with { Role = "gm" } }))["drafts"]!.AsObject().Count == 0, "changed role cannot restore a prior role's drafts");
        var body = Json.Object(new { operationId = Guid.NewGuid().ToString(), version = 9, quantity = 1 }); var operation = await vault.BeginAsync(s, HttpMethod.Post, "/coc7/scenarios/x/characters/y/backpack", body, null);
        check(await vault.BeginAsync(s, HttpMethod.Post, "/coc7/scenarios/x/characters/y/backpack", body.Copy(), null) == operation, "write-ahead retry retains the original operation identity");
        try { await vault.BeginAsync(s, HttpMethod.Post, "/coc7/scenarios/x/characters/y/backpack", Json.Object(new { operationId = Guid.NewGuid().ToString(), version = 10, quantity = 20 }), null); throw new Exception("Replacement accepted"); } catch (PendingWriteException) { check(true, "unconfirmed input cannot silently replace a persisted operation"); }
        await vault.ResolveAsync(s, operation); var attempts = 0; var applied = false; string? original = null;
        var transport = new HttpTransport(new HttpClient(new FakeHandler(async req => { attempts++; var json = await req.Content!.ReadAsStringAsync(); original ??= json; if (attempts == 1) { applied = true; throw new HttpRequestException("Simulated acknowledgement loss"); } check(json == original && applied, "explicit retry sends the same body after acknowledgement loss"); return new(HttpStatusCode.OK) { Content = new StringContent("{\"data\":{\"ok\":true}}") }; })), session);
        var disk = new SqliteCacheStore(Path.Combine(root, "cache")); var store = new WorkspaceStore(transport, session, disk, bus, vault);
        try { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/x/characters/y/backpack", body); } catch (HttpRequestException) { }
        var pending = (await new RecoveryVault(vaultPath, protector).ReadAsync(s))["pending"]!.AsArray().OfType<JsonObject>().Single(); check(pending["body"]!.Number("version") == 9 && pending.Text("state") == "pending", "unknown writes survive restart with original version and payload");
        await store.RetryAsync(pending); check((await vault.ReadAsync(s))["pending"]!.AsArray().Count == 0 && attempts == 2, "acknowledged retry clears its durable pending entry");
        var publicId = await vault.BeginAsync(s, HttpMethod.Post, "/rooms/x/rolls", Json.Object(new { purpose = "ability" }), null); var publicPending = (await vault.ReadAsync(s))["pending"]!.AsArray().OfType<JsonObject>().Single();
        try { await store.RetryAsync(publicPending); throw new Exception("Public reroll allowed"); } catch (PendingWriteException) { check(attempts == 2, "public dice never acquire automatic or one-click retry permission"); } await vault.ResolveAsync(s, publicId);
        var conflictTransport = new HttpTransport(new HttpClient(new FakeHandler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.Conflict) { Content = new StringContent("{\"error\":{\"code\":\"STALE\",\"message\":\"Reload\"}}") }))), session);
        try { await new WorkspaceStore(conflictTransport, session, disk, bus, vault).WriteAsync(HttpMethod.Post, "/characters/me/work-life/mark", body); } catch (AgencyApiException) { }
        check((await vault.ReadAsync(s))["pending"]!.AsArray().Single()!.Text("state") == "conflict", "409 preserves a blocked pending entry rather than changing its operation ID");
        await vault.SaveDraftsAsync(s with { Module = "coc7" }, Json.Object(new { text = "other module draft" })); await vault.ClearAccountAsync(s); await vault.SaveDraftsAsync(s, Json.Object(new { text = "late reply" })); check(Directory.GetFiles(vaultPath).Length == 0, "logout removes both modules and revokes late recovery writes");
        var next = s with { CacheSession = Guid.NewGuid().ToString() }; await vault.SaveDraftsAsync(next, Json.Object(new { text = "valid" })); var file = Directory.GetFiles(vaultPath).Single(); File.WriteAllBytes(file, [0, 1, 2, 3]);
        try { await vault.SaveDraftsAsync(next, Json.Object(new { text = "overwrite" })); throw new Exception("Corrupt data overwritten"); } catch (RecoveryException) { check(File.ReadAllBytes(file).SequenceEqual(new byte[] { 0, 1, 2, 3 }), "corrupt recovery stays untouched and requires explicit reset"); }
        var poll = new FakePolling(); var realtime = new FakeRealtime(); var rooms = new RoomSession(poll, realtime, session); var context = new RoomContext("ta", "room");
        await rooms.AcquireAsync("main", context); await rooms.AcquireAsync("surface:stream", context); await rooms.AcquireAsync("surface:stream", context); check(realtime.Joins == 1 && rooms.OwnerCount == 2, "main and detached stream share one subscription with idempotent leases");
        try { await rooms.AcquireAsync("main", new("ta", "other")); throw new Exception("Existing room lease retargeted"); } catch (InvalidOperationException) { check(rooms.OwnerCount == 2 && rooms.Current == context, "rejected retargeting cannot discard an existing room lease"); }
        await rooms.ReleaseAsync("main"); check(realtime.Stops == 0 && rooms.Current == context, "leaving the main room page keeps a detached stream alive");
        try { await rooms.AcquireAsync("new", new("ta", "other")); throw new Exception("Room mixed"); } catch (InvalidOperationException) { check(rooms.Current == context, "another room cannot silently retarget an existing detached stream"); }
        await rooms.ReleaseAsync("surface:stream"); check(realtime.Stops == 1 && rooms.Current is null, "last room view closes the single subscription");
        var firstPage = Json.Object(new { items = new[] { new { id = "b", createdAt = "2026-11-15T00:00:01Z", roll = new { adjustments = new[] { "a" }, effectiveThrees = 1 } } }, cursor = "next" });
        var stalePage = Json.Object(new { items = new[] { new { id = "b", createdAt = "2026-11-15T00:00:01Z", roll = new { adjustments = Array.Empty<string>(), effectiveThrees = 0 } } }, cursor = "next" });
        var merged = MessageTimeline.Merge(firstPage, stalePage, false); check(merged["items"]![0]!["roll"]!.Number("effectiveThrees") == 1, "old message pages cannot overwrite committed QA adjustments");
        var changedRoll = Json.Object(new { items = new[] { new { id = "lucky", createdAt = "2026-11-15T00:00:00Z", updatedAt = "2026-11-15T00:00:03Z", roll = new { value = 40 } } } });
        var staleRoll = Json.Object(new { items = new[] { new { id = "lucky", createdAt = "2026-11-15T00:00:00Z", roll = new { value = 50 } } } });
        check(MessageTimeline.Merge(changedRoll, staleRoll, false)["items"]![0]!["roll"]!.Number("value") == 40, "old pages cannot undo a committed Luck adjustment");
        var recalled = Json.Object(new { items = new[] { new { id = "recalled", createdAt = "2026-11-15T00:00:00Z", updatedAt = "2026-11-15T00:00:03Z", content = "消息已撤回" } } });
        var staleText = Json.Object(new { items = new[] { new { id = "recalled", createdAt = "2026-11-15T00:00:00Z", content = "original" } } });
        check(MessageTimeline.Merge(recalled, staleText, true)["items"]![0]!.Text("content") == "消息已撤回", "older history cannot resurrect recalled text");
        var older = Json.Object(new { items = new[] { new { id = "a", createdAt = "2026-11-15T00:00:00Z" } }, cursor = (string?)null }); merged = MessageTimeline.Merge(merged, older, true); merged = MessageTimeline.Merge(merged, stalePage, false); check(merged["items"]!.AsArray().Count == 2 && merged["items"]![0]!.Text("id") == "a" && merged["cursor"] is null, "history survives live refresh with stable ordering and its oldest cursor");
        var rateCalls = 0; var limited = new HttpTransport(new HttpClient(new FakeHandler(_ => { rateCalls++; return Task.FromResult(new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Headers = { RetryAfter = new(TimeSpan.FromSeconds(3)) }, Content = new StringContent("{\"error\":{\"code\":\"RATE_LIMITED\",\"message\":\"Wait\"}}") }); })), session);
        for (var i = 0; i < 2; i++) try { await limited.SendAsync(HttpMethod.Post, "/rooms/x/messages", new()); } catch (AgencyApiException e) { check(e.Status == 429 && e.RetryAfter > TimeSpan.Zero, "429 exposes a positive retry deadline"); }
        check(rateCalls == 1, "retry countdown prevents early repeated network writes");
        foreach (var scale in new[] { 1d, 1.25, 1.5, 1.75, 2 }) { var placement = WindowGeometry.Fit(1920, 0, 2560, 1400, scale, 20, 30, 520, 680, 420, 640); check(placement.X == 1920 + (int)(20 * scale) && placement.Width == (int)(520 * scale) && placement.Height <= 1400, $"DIP placement at {scale * 100}% preserves display-relative geometry"); }
        var rehomed = WindowGeometry.Fit(0, 0, 1366, 728, 2, 99999, -500, 2500, 2000, 1280, 800); check(rehomed.X >= 0 && rehomed.Y >= 0 && rehomed.X + rehomed.Width <= 1366 && rehomed.Y + rehomed.Height <= 728, "removed display and small work areas clamp the full window into view");
        var invalidBounds = WindowGeometry.Fit(0, 0, 1920, 1080, double.NaN, double.PositiveInfinity, double.NaN, double.NaN, double.PositiveInfinity, 420, 640); check(invalidBounds.Width == 420 && invalidBounds.Height == 640, "invalid saved geometry falls back to safe minimums");
        var gapTail = Json.Object(new { items = new[] { new { id = "a", createdAt = "2026-11-15T00:00:00Z" } }, hasMore = false, _historyLoaded = true }); var afterGap = Json.Object(new { items = new[] { new { id = "z", createdAt = "2026-11-15T00:02:00Z" } }, hasMore = true });
        var gapped = MessageTimeline.Merge(gapTail, afterGap, false); check(gapped["hasMore"]!.GetValue<bool>(), "reconnect with disjoint pages exposes the missing interval for history loading"); gapped = MessageTimeline.Merge(gapped, gapTail, true); check(gapped["hasMore"]?.GetValue<bool>() == false && gapped["items"]!.AsArray().Count == 2, "closing a reconnect gap restores the already-complete history tail");
        var pageCalls = 0; string? requestedBefore = null;
        var historyTransport = new HttpTransport(new HttpClient(new FakeHandler(request => { pageCalls++; if (pageCalls == 3) requestedBefore = request.RequestUri!.Query; var page = pageCalls == 2 ? afterGap : gapTail; return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(new JsonObject { ["data"] = page.Copy() }.ToJsonString()) }); })), session);
        var historyStore = new WorkspaceStore(historyTransport, session, disk, bus); const string historyPath = "/coc7/scenarios/gap/messages";
        await historyStore.ReadAsync(historyPath, true); await historyStore.ReadAsync(historyPath, true); await historyStore.LoadOlderAsync(historyPath);
        check(requestedBefore == "?before=z" && historyStore.Peek(historyPath)!.Value["hasMore"]?.GetValue<bool>() == false, "CoC reconnect loads from the missing interval rather than skipping to the oldest cached message");
    }
    private sealed class TestProtector : ILocalProtector
    {
        private readonly byte[] key = RandomNumberGenerator.GetBytes(32);
        public byte[] Protect(byte[] bytes) { var nonce = RandomNumberGenerator.GetBytes(12); var output = new byte[bytes.Length]; var tag = new byte[16]; using var aes = new AesGcm(key, 16); aes.Encrypt(nonce, bytes, output, tag); return [.. nonce, .. tag, .. output]; }
        public byte[] Unprotect(byte[] bytes) { if (bytes.Length < 28) throw new CryptographicException(); var output = new byte[bytes.Length - 28]; using var aes = new AesGcm(key, 16); aes.Decrypt(bytes.AsSpan(0, 12), bytes.AsSpan(28), bytes.AsSpan(12, 16), output); return output; }
    }
    private sealed class FakePolling : IPollingScheduler { public long CurrentGeneration => 0; public void StartScenarioPolling(string id, string? peer = null) { } public void SetWhisperPeer(string? peer) { } public void SetAppVisibility(bool value) { } public void StopPolling() { } public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
    private sealed class FakeRealtime : IRealtimeClient { public int Joins, Stops; public string State => "Online"; public Task ConnectAsync(CancellationToken ct = default) => Task.CompletedTask; public Task JoinRoomAsync(string id, CancellationToken ct = default) { Joins++; return Task.CompletedTask; } public Task LeaveRoomAsync(string id, CancellationToken ct = default) => Task.CompletedTask; public Task DisconnectAsync(CancellationToken ct = default) { Stops++; return Task.CompletedTask; } public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
}

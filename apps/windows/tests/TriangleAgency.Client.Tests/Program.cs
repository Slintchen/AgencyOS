using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

var directory = Path.Combine(Path.GetTempPath(), "agency-native-test-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(directory);
var count = 0;
void Check(bool value, string message) { if (!value) throw new Exception(message); Console.WriteLine("PASS " + message); count++; }
try
{
    Check(ServerAddress.Normalize(" https://trpg.farstar.live/ ") == "https://trpg.farstar.live", "HTTPS root normalized");
    foreach (var invalid in new[] { "http://example.com", "https://user:secret@example.com", "https://example.com/api/v1", "https://example.com/?token=x", "file:///etc/passwd" }) { try { ServerAddress.Normalize(invalid); throw new Exception("Accepted unsafe origin"); } catch (ArgumentException) { count++; } }
    var settings = new SettingsStore(directory); var hub = new StateHub(); var sessions = new SessionStore(hub, settings); var user = new User(Guid.NewGuid().ToString(), "native@tests.invalid", "Native", "player"); sessions.Set(sessions.Current with { User = user }, "test-token");
    var queue = new TestDispatcher(); var heard = 0; var subscription = hub.Subscribe<SessionChanged>(queue, _ => heard++); hub.Publish(new SessionChanged(sessions.Current)); Check(heard == 0 && queue.Actions.Count == 1, "hub dispatches through UI queue"); queue.Actions.Dequeue()(); Check(heard == 1, "queued subscriber receives event"); subscription.Dispose(); hub.Publish(new SessionChanged(sessions.Current)); Check(queue.Actions.Count == 0, "closed window unsubscribed");
    var registry = new SurfaceRegistry(); Check(registry.Resolve("coc7.character.sheet").T.MaxInstances == 4, "investigator surface limit"); Check(registry.Normalize("ta.character.sheet", "ignored").InstanceKey is null, "single-instance keys normalized"); try { registry.Normalize("coc7.character.sheet", null); throw new Exception("Missing card accepted"); } catch (ArgumentException) { count++; }
    var calls = 0; var handler = new FakeHandler(async req => { Interlocked.Increment(ref calls); await Task.Delay(20); return new(HttpStatusCode.OK) { Content = new StringContent("{\"data\":{\"name\":\"readable\"}}", Encoding.UTF8, "application/json") }; });
    var transport = new HttpTransport(new HttpClient(handler), sessions); var disk = new SqliteCacheStore(directory); var store = new WorkspaceStore(transport, sessions, disk, hub);
    await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => store.ReadAsync("/characters/me"))); Check(calls == 1, "four surfaces share one HTTP request");
    var cached = await disk.ReadAsync(SqliteCacheStore.Key(sessions.Current, "/characters/me")); Check(cached?.Value.Text("name") == "readable", "authorized card snapshot cached");
    Check(!SqliteCacheStore.CanPersist("/coc7/scenarios/x/whispers/y/messages") && !SqliteCacheStore.CanPersist("/archives/x") && !SqliteCacheStore.CanPersist("/media/x"), "private no-store resources excluded");
    var noStoreTransport = new HttpTransport(new HttpClient(new FakeHandler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Headers = { CacheControl = new() { NoStore = true } }, Content = new StringContent("{\"data\":{\"private\":true}}") }))), sessions);
    await new WorkspaceStore(noStoreTransport, sessions, disk, hub).ReadAsync("/dashboard"); Check(await disk.ReadAsync(SqliteCacheStore.Key(sessions.Current, "/dashboard")) is null, "server no-store header respected");
    var unknownCalls = 0; var failure = new HttpTransport(new HttpClient(new FakeHandler(_ => { unknownCalls++; return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Conflict) { Content = new StringContent("{\"error\":{\"code\":\"VERSION_CONFLICT\",\"message\":\"Reload\"}}") }); })), sessions);
    try { await failure.SendAsync(HttpMethod.Post, "/rooms/x/rolls", Json.Object(new { purpose = "ask_the_agency" })); throw new Exception("Conflict swallowed"); } catch (AgencyApiException e) { Check(e.Status == 409 && unknownCalls == 1, "409 preserved; no automatic write retry"); }
    var savedAccount = sessions.Current; await disk.ClearAccountAsync(savedAccount.BaseUrl, user.Id); Check(await disk.ReadAsync(SqliteCacheStore.Key(savedAccount, "/characters/me")) is null, "logout clears account cache");
    var old = sessions.Generation; sessions.SwitchModule("coc7"); Check(sessions.Generation > old && sessions.Current.User == user, "module switch preserves server identity and invalidates in-flight generation");
    await settings.SaveAsync(s => s with { DefaultModule = "coc7", Transparency = true }); Check(new SettingsStore(directory).Current.Transparency, "atomic preference persistence");
    var updatedCard = "{\"data\":{\"id\":\"card-a\",\"version\":2,\"profile\":{\"name\":\"Updated\"},\"stats\":{},\"resources\":{\"hp\":7}}}";
    var updateTransport = new HttpTransport(new HttpClient(new FakeHandler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(updatedCard) }))), sessions);
    var updateStore = new WorkspaceStore(updateTransport, sessions, disk, hub); await updateStore.WriteAsync(HttpMethod.Patch, "/coc7/characters/card-a/resources", new());
    Check(updateStore.Peek("/coc7/characters")?.Value.AsArray()[0]?["resources"].Number("hp") == 7, "write-through card state immediately visible to detached windows");
    var offlineExport = Json.Object(new { data = new { schemaVersion = 1, module = "coc7", account = user, generatedAt = DateTimeOffset.UtcNow, expiresAt = DateTimeOffset.UtcNow.AddHours(1), policy = new { readOnly = true, clearOnLogout = true }, resources = new[] { new { path = "/coc7/characters", value = new[] { new { id = "offline-card", profile = new { name = "Offline Investigator" } } } } } } }).ToJsonString();
    var snapshotTransport = new HttpTransport(new HttpClient(new FakeHandler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(offlineExport) }))), sessions);
    await new OfflineSnapshotService(snapshotTransport, sessions, disk).TrySyncAsync();
    Check((await disk.ReadAsync(SqliteCacheStore.Key(sessions.Current, "/coc7/characters")))?.Value.AsArray().Count == 1, "explicit public export permits persistent CoC snapshot");
    await settings.SaveAsync(s => s with { LastAccountId = user.Id }); var credentials = new MemoryCredentials(); await credentials.SaveTokenAsync(sessions.Current.BaseUrl, user.Id, "remembered-test-token", DateTimeOffset.UtcNow.AddHours(2));
    var networkDown = new HttpTransport(new HttpClient(new FakeHandler(_ => throw new HttpRequestException("offline"))), sessions);
    var offlineAuth = new AuthService(networkDown, sessions, credentials, settings, disk, hub); var restored = await offlineAuth.TryRestoreSessionAsync();
    Check(restored?.Offline == true && restored.User?.Id == user.Id, "remembered valid session restores only unexpired server-issued offline identity");
    var readOnlyStore = new WorkspaceStore(networkDown, sessions, disk, hub); var offlineCard = await readOnlyStore.ReadAsync("/coc7/characters"); Check(offlineCard.Offline && readOnlyStore.IsReadOnly, "network failure reads scoped snapshot as read-only");
    try { await readOnlyStore.WriteAsync(HttpMethod.Post, "/coc7/scenarios/x/rolls", new()); throw new Exception("Offline write allowed"); } catch (InvalidOperationException) { Check(true, "offline mode never submits game writes"); }
    var expiredKey = SqliteCacheStore.Key(sessions.Current, "/missions"); await disk.SaveAsync(sessions.Current, "/missions", new(new JsonArray(), DateTimeOffset.UtcNow), expiresAt: DateTimeOffset.UtcNow.AddSeconds(-1)); Check(await disk.ReadAsync(expiredKey) is null, "expired snapshot is unreadable");
    var lateScope = sessions.Current; await offlineAuth.LogoutAsync(true); await disk.SaveAsync(lateScope, "/coc7/characters", new(new JsonArray(), DateTimeOffset.UtcNow));
    Check(await disk.ReadOfflineIdentityAsync(lateScope.BaseUrl, user.Id) is null && await disk.ReadAsync(SqliteCacheStore.Key(lateScope, "/coc7/characters")) is null, "logout revokes cache writer scope; late replies cannot resurrect private data");
    var legacySession = new SessionStore(hub, settings);
    var legacyTransport = new HttpTransport(new HttpClient(new FakeHandler(req =>
    {
        if (req.RequestUri!.AbsolutePath.EndsWith("/protocol")) return Task.FromResult(new HttpResponseMessage(req.Headers.Authorization is null ? HttpStatusCode.Unauthorized : HttpStatusCode.NotFound) { Content = new StringContent(req.Headers.Authorization is null ? "{\"error\":{\"code\":\"UNAUTHENTICATED\",\"message\":\"Login first\"}}" : "{\"statusCode\":404,\"error\":\"Not Found\"}") });
        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Json.Object(new { data = new { token = "legacy-test-token", user, expiresAt = DateTimeOffset.UtcNow.AddHours(1) } }).ToJsonString()) });
    })), legacySession);
    var legacyAuth = new AuthService(legacyTransport, legacySession, new MemoryCredentials(), settings, disk, hub); await legacyAuth.LoginAsync("test@invalid.test", "test", false);
    Check(legacyAuth.LegacyProtocol && legacySession.Current.IsAuthenticated, "legacy server 401 before login and plain Fastify 404 after login remain compatible");
    if (args.Contains("--workflow")) await Workflow.Run(directory);
    Console.WriteLine($"RESULT {count} native Core assertions passed");
}
finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(directory, true); }

sealed class TestDispatcher : IUiDispatcher { public Queue<Action> Actions { get; } = new(); public bool TryEnqueue(Action action) { Actions.Enqueue(action); return true; } }
sealed class FakeHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> send) : HttpMessageHandler { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct) => send(req); }
sealed class MemoryCredentials : ICredentialStore
{
    private StoredToken? token;
    public Task SaveTokenAsync(string server, string account, string value, DateTimeOffset expiry) { token = new(value, expiry); return Task.CompletedTask; }
    public Task<StoredToken?> GetTokenAsync(string server, string account) => Task.FromResult(token);
    public Task ClearTokenAsync(string server, string account) { token = null; return Task.CompletedTask; }
}

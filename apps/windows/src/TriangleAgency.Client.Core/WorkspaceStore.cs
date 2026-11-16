using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Text.Json;
namespace TriangleAgency.Client.Core;
/// <summary>Windows bind to this store; only this owner fetches resources. Generation guards reject stale account/module replies.</summary>
public sealed class WorkspaceStore(HttpTransport transport, ISessionStore sessions, SqliteCacheStore disk, IStateHub hub, RecoveryVault? recovery = null)
{
    private volatile bool offline;
    public bool IsReadOnly => offline || sessions.Current.Offline;
    private readonly ConcurrentDictionary<string, CacheValue> memory = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates = new();
    public CacheValue? Peek(string resource) => sessions.Current.IsAuthenticated && memory.TryGetValue(SqliteCacheStore.Key(sessions.Current, resource), out var v) && (!v.Offline || v.ExpiresAt > DateTimeOffset.UtcNow) ? v : null;
    public void Clear() { memory.Clear(); offline = false; }
    public void MarkOnline() { foreach (var entry in memory.Where(p => p.Value.Offline)) memory.TryRemove(entry.Key, out _); offline = false; }
    public bool SupportsCocPlay(string capability) => CocPlayControls.Supports(Peek("/protocol")?.Value, capability);
    public async Task LoadCocPlayAsync(string prefix, bool keeper, CancellationToken ct = default)
    {
        if (IsReadOnly) return;
        try { await ReadAsync("/protocol", ct: ct).ConfigureAwait(false); }
        catch (AgencyApiException e) when (e.Status == 404) { return; }
        await ReadCombatAsync(prefix, ct).ConfigureAwait(false);
        if (keeper && SupportsCocPlay("coc7.npc-speech")) await ReadAsync(prefix + "/npcs", true, ct).ConfigureAwait(false);
    }
    public async Task ReadCombatAsync(string prefix, CancellationToken ct = default)
    {
        if (!IsReadOnly && SupportsCocPlay("coc7.combat-v1")) await ReadAsync(prefix + "/combat", true, ct).ConfigureAwait(false);
    }
    public bool ExpireOffline()
    {
        var expired = false; foreach (var entry in memory.Where(p => p.Value.Offline && p.Value.ExpiresAt <= DateTimeOffset.UtcNow)) expired |= memory.TryRemove(entry.Key, out _);
        if (expired) hub.Publish(new CacheExpired(sessions.Current.Module)); return expired;
    }
    public async Task<CacheValue> ReadAsync(string resource, bool force = false, CancellationToken ct = default)
    {
        var snapshot = sessions.Current; var generation = sessions.Generation; var key = SqliteCacheStore.Key(snapshot, resource);
        var gate = gates.GetOrAdd(key, _ => new(1)); await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!force && memory.TryGetValue(key, out var known) && (!known.Offline || known.ExpiresAt > DateTimeOffset.UtcNow) && DateTimeOffset.UtcNow - known.SavedAt < TimeSpan.FromSeconds(2)) return known;
            CacheValue next;
            try { next = snapshot.Offline && !force ? await disk.ReadAsync(key, ct).ConfigureAwait(false) ?? throw new InvalidOperationException("该资源没有仍有效的离线快照。请恢复连接后刷新。") : new(await transport.SendAsync(HttpMethod.Get, resource, ct: ct).ConfigureAwait(false), DateTimeOffset.UtcNow); }
            catch (Exception e) when (e is HttpRequestException || e is OperationCanceledException && !ct.IsCancellationRequested || e is AgencyApiException { Status: >= 500 })
            {
                offline = true;
                var cached = await disk.ReadAsync(key, ct).ConfigureAwait(false);
                if (cached is null) throw;
                next = cached;
            }
            ct.ThrowIfCancellationRequested();
            if (generation != sessions.Generation) throw new OperationCanceledException("会话已切换");
            offline = next.Offline;
            if (snapshot.Offline && !next.Offline)
            {
                var user = (await transport.SendAsync(HttpMethod.Get, "/auth/me", ct: ct).ConfigureAwait(false)).Deserialize(AgencyJsonContext.Default.User)!;
                sessions.Set(snapshot with { User = user, Offline = false }, sessions.Token);
            }
            if (next.Value is JsonObject incoming && incoming["items"] is JsonArray && resource.EndsWith("/messages", StringComparison.Ordinal)) { memory.TryGetValue(key, out var oldPage); next = next with { Value = MessageTimeline.Merge(oldPage?.Value as JsonObject, incoming, false) }; }
            if (resource is "/coc7/characters" or "/gm/characters" && next.Value is JsonArray cardsPage && memory.TryGetValue(key, out var oldCards) && oldCards.Value is JsonArray priorCards)
            {
                var kept = priorCards.OfType<JsonObject>().ToDictionary(c => c.Text("id")); var merged = new JsonArray(); foreach (var card in cardsPage.OfType<JsonObject>()) merged.Add(kept.TryGetValue(card.Text("id"), out var prior) && prior.Number("version") > card.Number("version") ? prior.DeepClone() : card.DeepClone()); next = next with { Value = merged };
            }
            memory[key] = next;
            if (resource.EndsWith("/room") && next.Value["characters"] is JsonArray cards)
                foreach (var card in cards.OfType<JsonObject>()) CommitCard(snapshot, card);
            // Only the public snapshot export may persist task/scenario briefs or CoC resources.
            // TA catalog/card projections are already explicitly allowed; room/message reads remain memory-only.
            if (!next.Offline && (resource is "/catalog" or "/characters/me" or "/gm/characters") && transport.CanCache(resource)) await disk.SaveAsync(snapshot, resource, next, ct).ConfigureAwait(false);
            hub.Publish(new EntityChanged(snapshot.Module, resource, next)); return next;
        }
        finally { gate.Release(); }
    }
    public async Task<JsonNode> WriteAsync(HttpMethod method, string resource, JsonObject body, string? refresh = null, CancellationToken ct = default)
    {
        if (IsReadOnly) throw new InvalidOperationException("离线快照只供查阅。请先恢复连接并刷新，再执行写入操作。");
        var generation = sessions.Generation; var snapshot = sessions.Current;
        var journal = recovery is not null && resource != "/coc7/sheet-preview" && !resource.StartsWith("/coc7/music/account", StringComparison.Ordinal) && !resource.EndsWith("/import-text", StringComparison.Ordinal) ? await recovery.BeginAsync(snapshot, method, resource, body, refresh).ConfigureAwait(false) : null;
        JsonNode result;
        try { result = await transport.SendAsync(method, resource, body, ct: ct).ConfigureAwait(false); }
        catch (AgencyApiException e) { if (journal is not null) await recovery!.ResolveAsync(snapshot, journal, e.Status is 400 or 401 or 403 or 404 or 413 or 415 or 422 or 429 ? null : e.Status == 409 ? "conflict" : "unknown").ConfigureAwait(false); throw; }
        if (journal is not null) await recovery!.ResolveAsync(snapshot, journal).ConfigureAwait(false);
        if (generation != sessions.Generation) throw new OperationCanceledException("会话已切换");
        if (result is JsonObject card && card["id"] is not null) { if (card["profile"] is not null && card["stats"] is not null) CommitCard(sessions.Current, card); else if (card["qualities"] is JsonObject) CommitAgent(sessions.Current, card); }
        if (refresh is not null) await ReadAsync(refresh, true, ct).ConfigureAwait(false);
        return result;
    }
    public async Task RetryAsync(JsonObject pending, CancellationToken ct = default)
    {
        if (pending["retryable"]?.GetValue<bool>() != true || pending.Text("state") == "conflict") throw new PendingWriteException("此请求需要先核对服务器记录，不能直接重发。");
        await WriteAsync(new HttpMethod(pending.Text("method")), pending.Text("path"), pending["body"]!.AsObject().Copy(), pending.Text("refresh") is { Length: > 0 } refresh ? refresh : null, ct).ConfigureAwait(false);
    }
    private readonly ConcurrentDictionary<string, bool> updateUnsupported = new();
    public async Task RefreshKnownMessagesAsync(string path, CancellationToken ct = default)
    {
        var snapshot = sessions.Current; var generation = sessions.Generation; var serverKey = snapshot.BaseUrl + path.Contains("/whispers/");
        if (updateUnsupported.ContainsKey(serverKey) || IsReadOnly) return;
        var key = SqliteCacheStore.Key(snapshot, path); var gate = gates.GetOrAdd(key, _ => new(1)); await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var old = Peek(path)?.Value as JsonObject; if (old?["items"] is not JsonArray items) return;
            var changed = new JsonArray(); var ids = items.OfType<JsonObject>().Select(m => m.Text("id")).ToArray();
            foreach (var batch in ids.Chunk(500)) { var result = await transport.SendAsync(HttpMethod.Post, path + "/updates", Json.Object(new { ids = batch }), ct: ct).ConfigureAwait(false); foreach (var row in result["items"]!.AsArray()) changed.Add(row!.DeepClone()); }
            if (generation != sessions.Generation || ct.IsCancellationRequested || changed.Count == 0) return;
            var incoming = old.Copy(); incoming["items"] = changed; var value = new CacheValue(MessageTimeline.Merge(old, incoming, false), DateTimeOffset.UtcNow); memory[key] = value; hub.Publish(new EntityChanged(snapshot.Module, path, value));
        }
        catch (AgencyApiException e) when (e.Status == 404) { updateUnsupported[serverKey] = true; }
        finally { gate.Release(); }
    }
    public async Task LoadOlderAsync(string path, CancellationToken ct = default)
    {
        var s = sessions.Current; var generation = sessions.Generation; var key = SqliteCacheStore.Key(s, path); var mutex = gates.GetOrAdd(key, _ => new(1)); await mutex.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (IsReadOnly) throw new InvalidOperationException("离线期间不能读取更早的现场记录。");
            var old = Peek(path)?.Value as JsonObject; if (old is null || old["items"] is not JsonArray { Count: > 0 } items) return;
            var cursor = path.StartsWith("/coc7/", StringComparison.Ordinal) ? old["hasMore"]?.GetValue<bool>() == true ? old.Text("_gapBefore", items[0].Text("id")) : "" : old.Text("cursor"); if (cursor.Length == 0) return;
            var page = (await transport.SendAsync(HttpMethod.Get, path + "?before=" + Uri.EscapeDataString(cursor), ct: ct).ConfigureAwait(false)).AsObject();
            if (generation != sessions.Generation) throw new OperationCanceledException(); var value = new CacheValue(MessageTimeline.Merge(old, page, true), DateTimeOffset.UtcNow); memory[key] = value; hub.Publish(new EntityChanged(s.Module, path, value));
        }
        finally { mutex.Release(); }
    }
    private void CommitAgent(SessionSnapshot snapshot, JsonObject card)
    {
        var path = snapshot.User?.Role == "gm" ? "/gm/characters" : "/characters/me"; var key = SqliteCacheStore.Key(snapshot, path);
        CacheValue value;
        if (snapshot.User?.Role == "gm") { var list = memory.TryGetValue(key, out var prior) && prior.Value is JsonArray old ? old.DeepClone().AsArray() : new JsonArray(); var existing = list.OfType<JsonObject>().FirstOrDefault(c => c.Text("id") == card.Text("id")); if (existing is not null && existing.Number("version") > card.Number("version")) return; if (existing is null) list.Add(card.DeepClone()); else list[list.IndexOf(existing)] = card.DeepClone(); value = new(list, DateTimeOffset.UtcNow); }
        else { if (card.Text("ownerId") != snapshot.User?.Id) return; if (Peek(path)?.Value.Number("version") > card.Number("version")) return; value = new(card.DeepClone(), DateTimeOffset.UtcNow); }
        memory[key] = value; hub.Publish(new EntityChanged(snapshot.Module, path, value));
    }
    private void CommitCard(SessionSnapshot snapshot, JsonObject card)
    {
        var key = SqliteCacheStore.Key(snapshot, "/coc7/characters");
        memory.TryGetValue(key, out var prior);
        var value = memory.AddOrUpdate(key,
            _ => new(new JsonArray(card.DeepClone()), DateTimeOffset.UtcNow),
            (_, old) =>
            {
                var list = old.Value.AsArray().DeepClone().AsArray();
                var existing = list.OfType<JsonObject>().FirstOrDefault(c => c.Text("id") == card.Text("id"));
                if (existing is not null && existing.Number("version") > card.Number("version")) return old;
                if (existing is not null && existing.Number("version") == card.Number("version") && existing["editAccess"]?.ToJsonString() == card["editAccess"]?.ToJsonString()) return old;
                if (existing is null) list.Add(card.DeepClone()); else list[list.IndexOf(existing)] = card.DeepClone();
                return new(list, DateTimeOffset.UtcNow);
            });
        if (!ReferenceEquals(prior, value)) hub.Publish(new EntityChanged(snapshot.Module, "/coc7/characters", value));
    }
}
public sealed class CatalogCache(HttpTransport transport, ISessionStore session, SqliteCacheStore disk) : ICatalogCache
{
    private readonly ConcurrentDictionary<string, JsonObject> cache = new();
    public Task<JsonObject> GetTaCatalogAsync(bool forceRefresh = false, CancellationToken ct = default) => Get("/catalog", forceRefresh, ct);
    public Task<JsonObject> GetCoc7CatalogAsync(bool forceRefresh = false, CancellationToken ct = default) => Get("/coc7/catalog", forceRefresh, ct);
    private async Task<JsonObject> Get(string path, bool force, CancellationToken ct)
    {
        var key = session.Current.BaseUrl + path;
        if (!force && !session.Current.Offline && cache.TryGetValue(key, out var value)) return value.Copy();
        JsonObject result;
        try { result = session.Current.Offline ? (await disk.ReadAsync(SqliteCacheStore.Key(session.Current, path), ct).ConfigureAwait(false))?.Value.AsObject() ?? throw new InvalidOperationException("该目录没有有效的离线快照。") : (await transport.SendAsync(HttpMethod.Get, path, ct: ct).ConfigureAwait(false)).AsObject(); }
        catch (Exception e) when (e is HttpRequestException || e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            var saved = await disk.ReadAsync(SqliteCacheStore.Key(session.Current, path), ct).ConfigureAwait(false);
            if (saved?.Value is not JsonObject fallback) throw;
            result = fallback;
        }
        cache[key] = result; return result.Copy();
    }
}

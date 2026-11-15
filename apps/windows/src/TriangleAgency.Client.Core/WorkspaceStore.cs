using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Text.Json;
namespace TriangleAgency.Client.Core;
/// <summary>Windows bind to this store; only this owner fetches resources. Generation guards reject stale account/module replies.</summary>
public sealed class WorkspaceStore(HttpTransport transport, ISessionStore sessions, SqliteCacheStore disk, IStateHub hub)
{
    private volatile bool offline;
    public bool IsReadOnly => offline || sessions.Current.Offline;
    private readonly ConcurrentDictionary<string, CacheValue> memory = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates = new();
    public CacheValue? Peek(string resource) => sessions.Current.IsAuthenticated && memory.TryGetValue(SqliteCacheStore.Key(sessions.Current, resource), out var v) && (!v.Offline || v.ExpiresAt > DateTimeOffset.UtcNow) ? v : null;
    public void Clear() { memory.Clear(); offline = false; }
    public async Task<CacheValue> ReadAsync(string resource, bool force = false, CancellationToken ct = default)
    {
        var snapshot = sessions.Current; var generation = sessions.Generation; var key = SqliteCacheStore.Key(snapshot, resource);
        var gate = gates.GetOrAdd(key, _ => new(1)); await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!force && memory.TryGetValue(key, out var known) && DateTimeOffset.UtcNow - known.SavedAt < TimeSpan.FromSeconds(2)) return known;
            CacheValue next;
            try { next = new(await transport.SendAsync(HttpMethod.Get, resource, ct: ct).ConfigureAwait(false), DateTimeOffset.UtcNow); }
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
        var generation = sessions.Generation;
        var result = await transport.SendAsync(method, resource, body, ct: ct).ConfigureAwait(false);
        if (generation != sessions.Generation) throw new OperationCanceledException("会话已切换");
        if (result is JsonObject card && card["id"] is not null && card["profile"] is not null && card["stats"] is not null) CommitCard(sessions.Current, card);
        if (refresh is not null) await ReadAsync(refresh, true, ct).ConfigureAwait(false);
        return result;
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
        if (!force && cache.TryGetValue(key, out var value)) return value.Copy();
        JsonObject result;
        try { result = (await transport.SendAsync(HttpMethod.Get, path, ct: ct).ConfigureAwait(false)).AsObject(); }
        catch (Exception e) when (e is HttpRequestException || e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            var saved = await disk.ReadAsync(SqliteCacheStore.Key(session.Current, path), ct).ConfigureAwait(false);
            if (saved?.Value is not JsonObject fallback) throw;
            result = fallback;
        }
        cache[key] = result; return result.Copy();
    }
}

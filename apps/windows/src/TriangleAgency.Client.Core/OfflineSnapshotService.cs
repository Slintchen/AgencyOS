using System.Collections.Concurrent;
using System.Text.Json.Nodes;
namespace TriangleAgency.Client.Core;
// Explicit snapshot export is the only permission to persist CoC data. Ordinary no-store responses remain memory-only.
public sealed class OfflineSnapshotService(HttpTransport transport, ISessionStore session, SqliteCacheStore disk)
{
    private readonly ConcurrentDictionary<string, DateTimeOffset> synced = new();
    public async Task TrySyncAsync(CancellationToken ct = default)
    {
        var snapshot = session.Current; var generation = session.Generation;
        if (!snapshot.IsAuthenticated || snapshot.Offline) return;
        var key = SqliteCacheStore.Key(snapshot, "/offline/snapshot");
        if (synced.TryGetValue(key, out var at) && DateTimeOffset.UtcNow - at < TimeSpan.FromMinutes(1)) return;
        try
        {
            var data = await transport.SendAsync(HttpMethod.Get, "/offline/snapshot?module=" + snapshot.Module, ct: ct).ConfigureAwait(false);
            if (generation != session.Generation) return;
            if (data.Number("schemaVersion") != 1 || data.Text("module") != snapshot.Module || data["account"].Text("id") != snapshot.User!.Id || data["policy"]?["readOnly"]?.GetValue<bool>() != true || data["policy"]?["clearOnLogout"]?.GetValue<bool>() != true) throw new InvalidDataException("离线快照身份或格式不匹配。");
            var expiry = DateTimeOffset.Parse(data.Text("expiresAt"));
            if (expiry <= DateTimeOffset.UtcNow || expiry > DateTimeOffset.UtcNow.AddHours(24).AddSeconds(10)) throw new InvalidDataException("离线快照有效期无效。");
            var allowed = snapshot.Module == "coc7" ? new[] { "/coc7/catalog", "/coc7/characters", "/coc7/scenarios" } : snapshot.User.Role == "gm" ? ["/catalog", "/gm/characters", "/missions"] : ["/catalog", "/characters/me", "/missions"];
            foreach (var resource in data["resources"]!.AsArray().OfType<JsonObject>())
            {
                var path = resource.Text("path"); if (!allowed.Contains(path, StringComparer.Ordinal)) throw new InvalidDataException("快照含不允许持久化的资源。");
                if (generation != session.Generation) return;
                if (resource["value"] is { } value) await disk.SaveAsync(snapshot, path, new(value.DeepClone(), DateTimeOffset.Parse(data.Text("generatedAt"))), ct, expiry).ConfigureAwait(false);
            }
            if (generation == session.Generation) await disk.SaveOfflineIdentityAsync(snapshot, expiry, ct).ConfigureAwait(false);
            synced[key] = DateTimeOffset.UtcNow;
        }
        catch (AgencyApiException e) when (e.Status is 404 or 501) { synced[key] = DateTimeOffset.MaxValue; }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException) { }
    }
}

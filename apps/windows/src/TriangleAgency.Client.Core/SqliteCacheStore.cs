using Microsoft.Data.Sqlite;
using System.Text.Json.Nodes;
namespace TriangleAgency.Client.Core;

public sealed class SqliteCacheStore
{
    private readonly string connection;
    private readonly SemaphoreSlim writeGate = new(1);
    private readonly HashSet<string> revokedScopes = new();
    public SqliteCacheStore(string directory)
    {
        Directory.CreateDirectory(directory); connection = new SqliteConnectionStringBuilder { DataSource = Path.Combine(directory, "cache.db"), DefaultTimeout = 5 }.ToString();
        using var db = new SqliteConnection(connection); db.Open();
        using var cmd = db.CreateCommand(); cmd.CommandText = "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS CacheEntries (Key TEXT PRIMARY KEY, BaseUrl TEXT, AccountId TEXT, Json TEXT, SavedAt TEXT, ExpiresAt TEXT); CREATE TABLE IF NOT EXISTS OfflineSessions (BaseUrl TEXT,AccountId TEXT,ProfileJson TEXT,ExpiresAt TEXT,PRIMARY KEY(BaseUrl,AccountId));"; cmd.ExecuteNonQuery();
        cmd.CommandText = "SELECT COUNT(*) FROM pragma_table_info('CacheEntries') WHERE name='ExpiresAt'";
        if (Convert.ToInt32(cmd.ExecuteScalar()) == 0) { cmd.CommandText = "ALTER TABLE CacheEntries ADD COLUMN ExpiresAt TEXT"; cmd.ExecuteNonQuery(); }
        cmd.CommandText = "PRAGMA user_version";
        if (Convert.ToInt32(cmd.ExecuteScalar()) < 2) { cmd.CommandText = "BEGIN; DELETE FROM CacheEntries; DELETE FROM OfflineSessions; PRAGMA user_version=2; COMMIT;"; cmd.ExecuteNonQuery(); }
    }
    public static string Key(SessionSnapshot session, string resource) => $"{session.BaseUrl}|{session.User?.Id ?? throw new InvalidOperationException("请先登录")}|{session.Module}|{resource}";
    public static bool CanPersist(string resource) => resource is "/catalog" or "/characters/me" or "/gm/characters" or "/missions" or "/coc7/catalog" or "/coc7/characters" or "/coc7/scenarios";
    public async Task<CacheValue?> ReadAsync(string key, CancellationToken ct = default)
    {
        await using var db = new SqliteConnection(connection); await db.OpenAsync(ct).ConfigureAwait(false);
        using var cmd = db.CreateCommand(); cmd.CommandText = "SELECT Json,SavedAt,ExpiresAt FROM CacheEntries WHERE Key=$key AND ExpiresAt>$now"; cmd.Parameters.AddWithValue("$key", key); cmd.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        await using var reader = await cmd.ExecuteReaderAsync(ct).ConfigureAwait(false);
        if (!await reader.ReadAsync(ct).ConfigureAwait(false)) return null;
        return new(JsonNode.Parse(reader.GetString(0))!, DateTimeOffset.Parse(reader.GetString(1)), true, DateTimeOffset.Parse(reader.GetString(2)));
    }
    public async Task SaveAsync(SessionSnapshot session, string resource, CacheValue value, CancellationToken ct = default, DateTimeOffset? expiresAt = null)
    {
        if (!CanPersist(resource)) return;
        await ExecuteAsync("INSERT INTO CacheEntries(Key,BaseUrl,AccountId,Json,SavedAt,ExpiresAt) VALUES($key,$base,$account,$json,$at,$expires) ON CONFLICT(Key) DO UPDATE SET Json=$json,SavedAt=$at,ExpiresAt=$expires", new() { ["$key"] = Key(session, resource), ["$base"] = session.BaseUrl, ["$account"] = session.User!.Id, ["$json"] = value.Value.ToJsonString(), ["$at"] = value.SavedAt.ToString("O"), ["$expires"] = (expiresAt ?? DateTimeOffset.UtcNow.AddMinutes(5)).ToString("O") }, ct, session.CacheSession).ConfigureAwait(false);
    }
    public Task ClearAccountAsync(string baseUrl, string account, string? scope = null) => ExecuteAsync("DELETE FROM CacheEntries WHERE BaseUrl=$base AND AccountId=$account; DELETE FROM OfflineSessions WHERE BaseUrl=$base AND AccountId=$account;", new() { ["$base"] = baseUrl, ["$account"] = account }, default, scope, true);
    public Task SaveOfflineIdentityAsync(SessionSnapshot session, DateTimeOffset expiresAt, CancellationToken ct = default) => ExecuteAsync("INSERT INTO OfflineSessions(BaseUrl,AccountId,ProfileJson,ExpiresAt) VALUES($base,$account,$profile,$expires) ON CONFLICT(BaseUrl,AccountId) DO UPDATE SET ProfileJson=$profile,ExpiresAt=$expires", new() { ["$base"] = session.BaseUrl, ["$account"] = session.User!.Id, ["$profile"] = System.Text.Json.JsonSerializer.Serialize(session.User, AgencyJsonContext.Default.User), ["$expires"] = expiresAt.ToString("O") }, ct, session.CacheSession);
    public async Task<User?> ReadOfflineIdentityAsync(string baseUrl, string account, CancellationToken ct = default)
    {
        await using var db = new SqliteConnection(connection); await db.OpenAsync(ct).ConfigureAwait(false);
        using var cmd = db.CreateCommand(); cmd.CommandText = "SELECT ProfileJson FROM OfflineSessions WHERE BaseUrl=$base AND AccountId=$account AND ExpiresAt>$now"; cmd.Parameters.AddWithValue("$base", baseUrl); cmd.Parameters.AddWithValue("$account", account); cmd.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        var json = await cmd.ExecuteScalarAsync(ct).ConfigureAwait(false) as string;
        return json is null ? null : System.Text.Json.JsonSerializer.Deserialize(json, AgencyJsonContext.Default.User);
    }
    private async Task ExecuteAsync(string sql, Dictionary<string, string> args, CancellationToken ct, string? scope = null, bool revoke = false)
    {
        await writeGate.WaitAsync(ct).ConfigureAwait(false);
        try { if (scope is not null) { if (revoke) revokedScopes.Add(scope); else if (revokedScopes.Contains(scope)) return; } await using var db = new SqliteConnection(connection); await db.OpenAsync(ct).ConfigureAwait(false); using var cmd = db.CreateCommand(); cmd.CommandText = sql; foreach (var p in args) cmd.Parameters.AddWithValue(p.Key, p.Value); await cmd.ExecuteNonQueryAsync(ct).ConfigureAwait(false); }
        finally { writeGate.Release(); }
    }
}

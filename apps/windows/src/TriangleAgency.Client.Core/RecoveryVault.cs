using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace TriangleAgency.Client.Core;

public interface ILocalProtector { byte[] Protect(byte[] bytes); byte[] Unprotect(byte[] bytes); }
public sealed class RecoveryException(string message) : Exception(message);
public sealed class PendingWriteException(string message) : Exception(message);

/// <summary>Encrypted user-authored drafts and immutable write-ahead requests. Never stores tokens or response streams.</summary>
public sealed class RecoveryVault(string directory, ILocalProtector protector)
{
    private readonly SemaphoreSlim gate = new(1);
    private readonly HashSet<string> revoked = new();
    private static string Account(SessionSnapshot s) => s.BaseUrl + "|" + s.User!.Id;
    private string FileFor(SessionSnapshot s, string? module = null) => Path.Combine(directory, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Account(s) + "|" + (module ?? s.Module)))) + ".recovery");
    private JsonObject ReadFile(SessionSnapshot s)
    {
        var file = FileFor(s); if (!File.Exists(file)) return new() { ["drafts"] = new JsonObject(), ["pending"] = new JsonArray() };
        byte[]? plain = null;
        try
        {
            if (new FileInfo(file).Length > 4 * 1024 * 1024) throw new RecoveryException("恢复文件过大，请保留文件并手动核对。");
            plain = protector.Unprotect(File.ReadAllBytes(file)); var doc = JsonNode.Parse(plain)!.AsObject();
            if (doc.Number("schema") != 1 || doc.Text("account") != Account(s) || doc.Text("module") != s.Module || doc["drafts"] is not JsonObject || doc["pending"] is not JsonArray) throw new RecoveryException("恢复文件身份或版本不匹配。");
            if (doc.Text("role") != s.User!.Role) return new() { ["drafts"] = new JsonObject(), ["pending"] = new JsonArray() };
            return doc;
        }
        catch (Exception e) when (e is CryptographicException or System.Text.Json.JsonException or IOException or InvalidOperationException) { throw new RecoveryException("恢复文件无法解密或读取。已有文件保持原样，请检查后再清除。"); }
        finally { if (plain is not null) CryptographicOperations.ZeroMemory(plain); }
    }
    private void WriteFile(SessionSnapshot s, JsonObject doc)
    {
        doc["schema"] = 1; doc["account"] = Account(s); doc["module"] = s.Module; doc["role"] = s.User!.Role; doc["savedAt"] = DateTimeOffset.UtcNow.ToString("O");
        var bytes = Encoding.UTF8.GetBytes(doc.ToJsonString());
        try { if (bytes.Length > 2 * 1024 * 1024) throw new RecoveryException("本地草稿超过 2 MB，请先处理恢复中心中的旧输入。"); Directory.CreateDirectory(directory); var file = FileFor(s); File.WriteAllBytes(file + ".tmp", protector.Protect(bytes)); File.Move(file + ".tmp", file, true); }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }
    public async Task<JsonObject> ReadAsync(SessionSnapshot s)
    {
        if (!s.IsAuthenticated) return new(); await gate.WaitAsync().ConfigureAwait(false);
        try { return ReadFile(s).Copy(); } finally { gate.Release(); }
    }
    public async Task SaveDraftsAsync(SessionSnapshot s, JsonObject drafts)
    {
        if (!s.IsAuthenticated) return; await gate.WaitAsync().ConfigureAwait(false);
        try { if (revoked.Contains(s.CacheSession)) return; var doc = ReadFile(s); doc["drafts"] = drafts.DeepClone(); WriteFile(s, doc); } finally { gate.Release(); }
    }
    public async Task<string> BeginAsync(SessionSnapshot s, HttpMethod method, string path, JsonObject body, string? refresh)
    {
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (revoked.Contains(s.CacheSession)) throw new OperationCanceledException("会话已退出");
            var doc = ReadFile(s); var pending = doc["pending"]!.AsArray(); var operationId = body.Text("operationId"); var implicitIdempotency = method == HttpMethod.Post && (path.EndsWith("/acknowledge") || path.EndsWith("/adjust")) || method == HttpMethod.Patch && path.EndsWith("/read");
            var prior = pending.OfType<JsonObject>().FirstOrDefault(p => p.Text("method") == method.Method && p.Text("path") == path);
            if (prior is not null)
            {
                if ((operationId.Length > 0 && prior["body"].Text("operationId") == operationId || implicitIdempotency) && JsonNode.DeepEquals(prior["body"], body)) return prior.Text("id");
                throw new PendingWriteException("此操作有一笔尚未确认的请求。请先到恢复中心核对记录，或按原编号重试。");
            }
            var id = Guid.NewGuid().ToString(); pending.Add(Json.Object(new { id, method = method.Method, path, body, refresh, retryable = operationId.Length > 0 || implicitIdempotency, state = "pending", createdAt = DateTimeOffset.UtcNow.ToString("O") })); WriteFile(s, doc); return id;
        }
        finally { gate.Release(); }
    }
    public async Task ResolveAsync(SessionSnapshot s, string id, string? error = null)
    {
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (revoked.Contains(s.CacheSession)) return; var doc = ReadFile(s); var pending = doc["pending"]!.AsArray(); var entry = pending.OfType<JsonObject>().FirstOrDefault(p => p.Text("id") == id);
            if (entry is null) return; if (error is null) pending.Remove(entry); else entry["state"] = error; WriteFile(s, doc);
        }
        finally { gate.Release(); }
    }
    public async Task ClearAccountAsync(SessionSnapshot s)
    {
        if (!s.IsAuthenticated) return; await gate.WaitAsync().ConfigureAwait(false);
        try { revoked.Add(s.CacheSession); foreach (var module in new[] { "ta", "coc7" }) { var file = FileFor(s, module); if (File.Exists(file)) File.Delete(file); if (File.Exists(file + ".tmp")) File.Delete(file + ".tmp"); } } finally { gate.Release(); }
    }
    public Task ClearIdentityAsync(string server, string account, string scope) => ClearAccountAsync(new SessionSnapshot(server, "ta", new User(account, "", "", "")) { CacheSession = scope });
    public async Task ResetModuleAsync(SessionSnapshot s)
    {
        await gate.WaitAsync().ConfigureAwait(false); try { var file = FileFor(s); if (File.Exists(file)) File.Delete(file); } finally { gate.Release(); }
    }
}

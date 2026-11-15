using Microsoft.UI.Dispatching;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed class LocalProtector : ILocalProtector
{
    private static readonly byte[] entropy = Encoding.UTF8.GetBytes("TriangleAgency.NativeRecovery.v1");
    public byte[] Protect(byte[] bytes) => ProtectedData.Protect(bytes, entropy, DataProtectionScope.CurrentUser);
    public byte[] Unprotect(byte[] bytes) => ProtectedData.Unprotect(bytes, entropy, DataProtectionScope.CurrentUser);
}

public sealed class QueueDispatcher(DispatcherQueue queue) : IUiDispatcher { public bool TryEnqueue(Action action) => queue.TryEnqueue(() => action()); }
public static class StateHubExtensions
{
    public static IDisposable Subscribe<T>(this IStateHub hub, DispatcherQueue queue, Action<T> handler) where T : HubEvent => hub.Subscribe(new QueueDispatcher(queue), handler);
}
public sealed class CredentialStore(string directory) : ICredentialStore
{
    private readonly SemaphoreSlim gate = new(1);
    private static readonly byte[] entropy = Encoding.UTF8.GetBytes("TriangleAgency.NativeClient.v1");
    private string FileFor(string server, string account) => Path.Combine(directory, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(server + "|" + account))) + ".credential");
    public async Task SaveTokenAsync(string baseUrl, string accountId, string token, DateTimeOffset expiresAt)
    {
        await gate.WaitAsync();
        try { Directory.CreateDirectory(directory); var bytes = JsonSerializer.SerializeToUtf8Bytes(new StoredToken(token, expiresAt), AgencyJsonContext.Default.StoredToken); var encrypted = ProtectedData.Protect(bytes, entropy, DataProtectionScope.CurrentUser); await File.WriteAllBytesAsync(FileFor(baseUrl, accountId) + ".tmp", encrypted); File.Move(FileFor(baseUrl, accountId) + ".tmp", FileFor(baseUrl, accountId), true); CryptographicOperations.ZeroMemory(bytes); }
        finally { gate.Release(); }
    }
    public async Task<StoredToken?> GetTokenAsync(string baseUrl, string accountId)
    {
        await gate.WaitAsync();
        try
        {
            var file = FileFor(baseUrl, accountId); if (!File.Exists(file)) return null;
            var bytes = ProtectedData.Unprotect(await File.ReadAllBytesAsync(file), entropy, DataProtectionScope.CurrentUser);
            try { return JsonSerializer.Deserialize(bytes, AgencyJsonContext.Default.StoredToken); } finally { CryptographicOperations.ZeroMemory(bytes); }
        }
        catch (Exception e) when (e is CryptographicException or JsonException or IOException) { return null; }
        finally { gate.Release(); }
    }
    public async Task ClearTokenAsync(string baseUrl, string accountId) { await gate.WaitAsync(); try { var file = FileFor(baseUrl, accountId); if (File.Exists(file)) File.Delete(file); } finally { gate.Release(); } }
}

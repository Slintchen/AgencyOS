using System.Text.Json.Nodes;
namespace TriangleAgency.Client.Core;

public abstract record HubEvent(string Module);
public sealed record SessionChanged(SessionSnapshot Snapshot) : HubEvent(Snapshot.Module);
public sealed record SessionExpiredEvent() : HubEvent("");
public sealed record EntityChanged(string Module, string Resource, CacheValue Value) : HubEvent(Module);
public sealed record PendingAnnouncementsChangedEvent(JsonObject[] Announcements) : HubEvent("");
public sealed record ConnectivityChanged(string Module, string State) : HubEvent(Module);
public sealed record CacheExpired(string Module) : HubEvent(Module);
public sealed record SurfaceStateChanged(string SurfaceId, string? Key, string State) : HubEvent("");
public interface IUiDispatcher { bool TryEnqueue(Action action); }
public interface IStateHub
{
    IDisposable Subscribe<T>(IUiDispatcher dispatcher, Action<T> handler) where T : HubEvent;
    void Publish<T>(T evt) where T : HubEvent;
}
public interface ISessionStore
{
    SessionSnapshot Current { get; }
    string? Token { get; }
    long Generation { get; }
    void Set(SessionSnapshot snapshot, string? token);
    void SwitchModule(string module);
}
public interface IAuthService
{
    bool LegacyProtocol { get; }
    Task<SessionSnapshot> LoginAsync(string email, string password, bool remember, CancellationToken ct = default);
    Task<SessionSnapshot> RegisterAsync(string email, string displayName, string password, bool remember, CancellationToken ct = default);
    Task LogoutAsync(bool isUnauthorizedExpired = false, CancellationToken ct = default);
    Task<SessionSnapshot?> TryRestoreSessionAsync(CancellationToken ct = default);
    Task RevalidateAsync(CancellationToken ct = default);
}
public interface ICredentialStore
{
    Task SaveTokenAsync(string baseUrl, string accountId, string token, DateTimeOffset expiresAt);
    Task<StoredToken?> GetTokenAsync(string baseUrl, string accountId);
    Task ClearTokenAsync(string baseUrl, string accountId);
}
public interface ISettingsStore { AppSettings Current { get; } Task SaveAsync(Func<AppSettings, AppSettings> mutator, CancellationToken ct = default); }
public interface ICatalogCache { Task<JsonObject> GetTaCatalogAsync(bool forceRefresh = false, CancellationToken ct = default); Task<JsonObject> GetCoc7CatalogAsync(bool forceRefresh = false, CancellationToken ct = default); }
public interface ITaApiClient
{
    Task<JsonNode> GetAsync(string resource, CancellationToken ct = default);
    Task<JsonNode> WriteAsync(HttpMethod method, string resource, JsonObject body, CancellationToken ct = default);
}
public interface ICoc7ApiClient : ITaApiClient;
public interface IPollingScheduler : IAsyncDisposable
{
    long CurrentGeneration { get; }
    void StartScenarioPolling(string scenarioId, string? activeWhisperPeerId = null);
    void SetWhisperPeer(string? peerId);
    void SetAppVisibility(bool isForeground);
    void StopPolling();
}
public interface IRealtimeClient : IAsyncDisposable
{
    string State { get; }
    Task ConnectAsync(CancellationToken ct = default);
    Task JoinRoomAsync(string roomId, CancellationToken ct = default);
    Task LeaveRoomAsync(string roomId, CancellationToken ct = default);
    Task DisconnectAsync(CancellationToken ct = default);
}

using System.Text.Json;
namespace TriangleAgency.Client.Core;

public sealed class AuthService(HttpTransport transport, ISessionStore sessions, ICredentialStore credentials, ISettingsStore settings, SqliteCacheStore cache, IStateHub hub, RecoveryVault? recovery = null) : IAuthService
{
    public bool LegacyProtocol { get; private set; }
    private readonly SemaphoreSlim gate = new(1);
    public Task<SessionSnapshot> LoginAsync(string email, string password, bool remember, CancellationToken ct = default) => SignInAsync("/auth/login", Json.Object(new { email, password }), remember, ct);
    public Task<SessionSnapshot> RegisterAsync(string email, string displayName, string password, bool remember, CancellationToken ct = default) => SignInAsync("/auth/register", Json.Object(new { email, displayName, password }), remember, ct);
    private async Task NegotiateAsync(bool authenticated, CancellationToken ct)
    {
        LegacyProtocol = false;
        try
        {
            var protocol = await transport.SendAsync(HttpMethod.Get, "/protocol", authenticated: authenticated, ct: ct, handleUnauthorized: false).ConfigureAwait(false);
            if (protocol.Text("apiVersion") != "v1" || !Version.TryParse(protocol.Text("minimumClientContract"), out var minimum) || minimum > new Version(1, 1, 0)) throw new InvalidOperationException("服务器需要更新版本的客户端，请先升级。");
        }
        catch (AgencyApiException e) when (e.Status == 404 || !authenticated && e.Status == 401) { LegacyProtocol = true; }
    }
    private async Task<SessionSnapshot> SignInAsync(string route, System.Text.Json.Nodes.JsonObject body, bool remember, CancellationToken ct)
    {
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            await NegotiateAsync(false, ct).ConfigureAwait(false);
            var result = (await transport.SendAsync(HttpMethod.Post, route, body, false, ct).ConfigureAwait(false)).Deserialize(AgencyJsonContext.Default.LoginResult)!;
            var snapshot = sessions.Current with { User = result.User, Offline = false, CacheSession = Guid.NewGuid().ToString(), ExpiresAt = result.ExpiresAt };
            sessions.Set(snapshot with { User = null }, result.Token);
            await NegotiateAsync(true, ct).ConfigureAwait(false);
            if (remember) await credentials.SaveTokenAsync(snapshot.BaseUrl, result.User.Id, result.Token, result.ExpiresAt).ConfigureAwait(false);
            else await credentials.ClearTokenAsync(snapshot.BaseUrl, result.User.Id).ConfigureAwait(false);
            await settings.SaveAsync(s => s with { LastAccountId = result.User.Id }, ct).ConfigureAwait(false);
            sessions.Set(snapshot, result.Token); return snapshot;
        }
        catch
        {
            if (sessions.Current.User is null && sessions.Token is not null)
            {
                try { await transport.SendAsync(HttpMethod.Post, "/auth/logout", new(), ct: ct, handleUnauthorized: false).ConfigureAwait(false); } catch (Exception e) when (e is HttpRequestException or AgencyApiException or OperationCanceledException) { }
                sessions.Set(sessions.Current, null);
            }
            throw;
        }
        finally { gate.Release(); }
    }
    public async Task LogoutAsync(bool isUnauthorizedExpired = false, CancellationToken ct = default)
    {
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var old = sessions.Current;
            if (old.User is null) return;
            if (!isUnauthorizedExpired)
            {
                // Do not erase local identity until the caller has been warned if remote revocation fails.
                try { await transport.SendAsync(HttpMethod.Post, "/auth/logout", new(), ct: ct, handleUnauthorized: false).ConfigureAwait(false); } catch (Exception e) when (e is HttpRequestException or AgencyApiException or OperationCanceledException) { }
            }
            sessions.Set(old with { User = null }, null);
            if (recovery is not null) await recovery.ClearAccountAsync(old).ConfigureAwait(false);
            await credentials.ClearTokenAsync(old.BaseUrl, old.User.Id).ConfigureAwait(false);
            await cache.ClearAccountAsync(old.BaseUrl, old.User.Id, old.CacheSession).ConfigureAwait(false);
            if (isUnauthorizedExpired) hub.Publish(new SessionExpiredEvent());
        }
        finally { gate.Release(); }
    }
    public async Task<SessionSnapshot?> TryRestoreSessionAsync(CancellationToken ct = default)
    {
        var account = settings.Current.LastAccountId;
        if (account is null) return null;
        var stored = await credentials.GetTokenAsync(sessions.Current.BaseUrl, account).ConfigureAwait(false);
        if (stored is null) return null;
        if (stored.ExpiresAt <= DateTimeOffset.UtcNow) { await credentials.ClearTokenAsync(sessions.Current.BaseUrl, account).ConfigureAwait(false); await cache.ClearAccountAsync(sessions.Current.BaseUrl, account, sessions.Current.CacheSession).ConfigureAwait(false); if (recovery is not null) await recovery.ClearIdentityAsync(sessions.Current.BaseUrl, account, sessions.Current.CacheSession).ConfigureAwait(false); return null; }
        // Restore a token reference, but never restore a cached role. Only /auth/me sets the identity.
        sessions.Set(sessions.Current with { User = null, ExpiresAt = stored.ExpiresAt }, stored.Token);
        using var restoreDeadline = CancellationTokenSource.CreateLinkedTokenSource(ct); restoreDeadline.CancelAfter(TimeSpan.FromSeconds(2));
        try
        {
            await NegotiateAsync(true, restoreDeadline.Token).ConfigureAwait(false);
            var user = (await transport.SendAsync(HttpMethod.Get, "/auth/me", ct: restoreDeadline.Token).ConfigureAwait(false)).Deserialize(AgencyJsonContext.Default.User)!;
            var snapshot = sessions.Current with { User = user }; sessions.Set(snapshot, stored.Token); return snapshot;
        }
        catch (AgencyApiException e) when (e.Status == 401) { await credentials.ClearTokenAsync(sessions.Current.BaseUrl, account).ConfigureAwait(false); await cache.ClearAccountAsync(sessions.Current.BaseUrl, account, sessions.Current.CacheSession).ConfigureAwait(false); if (recovery is not null) await recovery.ClearIdentityAsync(sessions.Current.BaseUrl, account, sessions.Current.CacheSession).ConfigureAwait(false); sessions.Set(sessions.Current with { User = null }, null); return null; }
        catch (Exception e) when (e is HttpRequestException || e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            var cached = await cache.ReadOfflineIdentityAsync(sessions.Current.BaseUrl, account, ct).ConfigureAwait(false);
            if (cached is null) { sessions.Set(sessions.Current with { User = null }, null); return null; }
            var offline = sessions.Current with { User = cached, Offline = true }; sessions.Set(offline, stored.Token); hub.Publish(new ConnectivityChanged(offline.Module, "Offline")); return offline;
        }
        catch { sessions.Set(sessions.Current with { User = null }, null); throw; }
    }
    public async Task RevalidateAsync(CancellationToken ct = default)
    {
        var snapshot = sessions.Current; var generation = sessions.Generation;
        await NegotiateAsync(true, ct).ConfigureAwait(false); var user = (await transport.SendAsync(HttpMethod.Get, "/auth/me", ct: ct).ConfigureAwait(false)).Deserialize(AgencyJsonContext.Default.User)!;
        if (generation != sessions.Generation) throw new OperationCanceledException();
        if (user.Id != snapshot.User?.Id) throw new InvalidOperationException("服务器身份已变化，请重新登录。");
        sessions.Set(snapshot with { User = user, Offline = false }, sessions.Token);
    }
}

using System.Text.Json.Nodes;
namespace TriangleAgency.Client.Core;

public sealed class PollingScheduler(WorkspaceStore store, ISessionStore session, IStateHub hub) : IPollingScheduler
{
    private CancellationTokenSource? cancel;
    private string? scenario, peer;
    private long generation;
    private volatile bool foreground = true;
    public long CurrentGeneration => Interlocked.Read(ref generation);
    public void StartScenarioPolling(string scenarioId, string? activeWhisperPeerId = null) { scenario = scenarioId; peer = activeWhisperPeerId; Restart(); }
    public void SetWhisperPeer(string? peerId) { peer = peerId; Restart(); }
    public void SetAppVisibility(bool isForeground) => foreground = isForeground;
    public void StopPolling() { Interlocked.Increment(ref generation); cancel?.Cancel(); cancel?.Dispose(); cancel = null; }
    private void Restart()
    {
        StopPolling(); if (scenario is null) return;
        cancel = new(); var gen = CurrentGeneration; var token = cancel.Token; var id = scenario; var who = peer;
        _ = Task.Run(async () =>
        {
            while (!token.IsCancellationRequested && gen == CurrentGeneration && session.Current.IsAuthenticated)
            {
                try
                {
                    var prefix = "/coc7/scenarios/" + Uri.EscapeDataString(id);
                    await store.ReadAsync(prefix + "/messages", true, token).ConfigureAwait(false);
                    await store.RefreshKnownMessagesAsync(prefix + "/messages", token).ConfigureAwait(false);
                    await store.ReadAsync(prefix + "/room", true, token).ConfigureAwait(false);
                    await store.ReadCombatAsync(prefix, token).ConfigureAwait(false);
                    await store.ReadAsync(prefix + "/whispers/peers", true, token).ConfigureAwait(false);
                    if (who is not null) { var thread = prefix + "/whispers/" + Uri.EscapeDataString(who) + "/messages"; await store.ReadAsync(thread, true, token).ConfigureAwait(false); await store.RefreshKnownMessagesAsync(thread, token).ConfigureAwait(false); }
                    if (gen == CurrentGeneration) hub.Publish(new ConnectivityChanged("coc7", "Online"));
                }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { break; }
                catch (AgencyApiException e) when (e.Status is 401 or 403 or 404) { hub.Publish(new ConnectivityChanged("coc7", "Unavailable")); break; }
                catch (Exception e) when (e is HttpRequestException or AgencyApiException or OperationCanceledException) { hub.Publish(new ConnectivityChanged("coc7", "Offline")); }
                try { await Task.Delay(foreground ? TimeSpan.FromSeconds(4.5) : TimeSpan.FromSeconds(15), token).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
            }
        }, token);
    }
    public ValueTask DisposeAsync() { StopPolling(); return ValueTask.CompletedTask; }
}
public sealed class AnnouncementWatcher(HttpTransport transport, ISessionStore session, IStateHub hub) : IDisposable
{
    private CancellationTokenSource? stop;
    public void Start()
    {
        Stop(); stop = new(); var token = stop.Token;
        _ = Task.Run(async () =>
        {
            while (!token.IsCancellationRequested && session.Current.IsAuthenticated && session.Current.User?.Role == "player")
            {
                try
                {
                    var generation = session.Generation;
                    var data = await transport.SendAsync(HttpMethod.Get, "/announcements/pending", ct: token).ConfigureAwait(false);
                    if (generation == session.Generation && !token.IsCancellationRequested) hub.Publish(new PendingAnnouncementsChangedEvent(data["items"]!.AsArray().OfType<JsonObject>().ToArray()));
                }
                catch (Exception e) when (e is HttpRequestException or AgencyApiException or OperationCanceledException) { }
                try { await Task.Delay(TimeSpan.FromSeconds(30), token).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
            }
        }, token);
    }
    public void Stop() { stop?.Cancel(); stop?.Dispose(); stop = null; }
    public void Dispose() => Stop();
}

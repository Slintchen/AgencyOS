using SocketIOClient;
using System.Text.Json.Nodes;
namespace TriangleAgency.Client.Core;

public sealed class RealtimeClient(ISessionStore session, WorkspaceStore store, IStateHub hub) : IRealtimeClient
{
    private SocketIO? socket;
    private CancellationTokenSource? lifetime;
    private Task? connectionLoop;
    private string? room;
    private int refreshing, dirty;
    public string State { get; private set; } = "Offline";
    public Task ConnectAsync(CancellationToken ct = default)
    {
        if (connectionLoop is { IsCompleted: false }) return Task.CompletedTask;
        lifetime = CancellationTokenSource.CreateLinkedTokenSource(ct); var token = lifetime.Token;
        connectionLoop = Task.Run(async () =>
        {
            var attempt = 0;
            while (!token.IsCancellationRequested && session.Current.IsAuthenticated && session.Current.Module == "ta")
            {
                using var client = new SocketIO(new Uri(session.Current.BaseUrl), new SocketIOOptions { Auth = new { token = session.Token }, Reconnection = false, ConnectionTimeout = TimeSpan.FromSeconds(15) });
                socket = client;
                var disconnected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                client.OnDisconnected += (_, _) => disconnected.TrySetResult();
                foreach (var evt in new[] { "message:created", "message:updated", "mission:updated" }) client.On(evt, _ => RefreshAsync(token));
                try
                {
                    await client.ConnectAsync(token).ConfigureAwait(false);
                    if (room is not null) await JoinCurrentAsync(room, client, token).ConfigureAwait(false);
                    State = "Online"; attempt = 0; hub.Publish(new ConnectivityChanged("ta", State));
                    await disconnected.Task.WaitAsync(token).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { break; }
                catch (Exception e) when (e is not OutOfMemoryException) { State = "Offline"; hub.Publish(new ConnectivityChanged("ta", State)); }
                finally { if (socket == client) socket = null; }
                try { await Task.Delay(TimeSpan.FromSeconds(Math.Min(30, Math.Pow(2, Math.Min(attempt++, 5))) * (.8 + Random.Shared.NextDouble() * .4)), token).ConfigureAwait(false); }
                catch (OperationCanceledException) { break; }
            }
        }, token);
        return Task.CompletedTask;
    }
    public async Task JoinRoomAsync(string roomId, CancellationToken ct = default)
    {
        if (room is not null && room != roomId) await LeaveRoomAsync(room, ct).ConfigureAwait(false);
        room = roomId;
        if (socket is { Connected: true } connected) await JoinCurrentAsync(roomId, connected, ct).ConfigureAwait(false);
        else await ConnectAsync(ct).ConfigureAwait(false);
    }
    private async Task JoinCurrentAsync(string roomId, SocketIO client, CancellationToken ct)
    {
        var ack = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
        await client.EmitAsync("room:join", [new { roomId }], message => { ack.TrySetResult(JsonNode.Parse(message.GetValue<System.Text.Json.JsonElement>(0).GetRawText())!); return Task.CompletedTask; }, ct).ConfigureAwait(false);
        var result = await ack.Task.WaitAsync(TimeSpan.FromSeconds(8), ct).ConfigureAwait(false);
        if (result["ok"]?.GetValue<bool>() != true) throw new AgencyApiException(403, new("ROOM_JOIN", "无法进入该外勤室，请检查任务资格。", null));
        await RefreshAsync(ct).ConfigureAwait(false);
    }
    private async Task RefreshAsync(CancellationToken ct)
    {
        Interlocked.Exchange(ref dirty, 1);
        if (Interlocked.CompareExchange(ref refreshing, 1, 0) != 0) return;
        try
        {
            while (Interlocked.Exchange(ref dirty, 0) != 0)
            {
                var id = room; if (id is null || !session.Current.IsAuthenticated) return;
                await store.ReadAsync("/rooms/" + id, true, ct).ConfigureAwait(false);
                await store.ReadAsync("/rooms/" + id + "/messages", true, ct).ConfigureAwait(false);
                if (session.Current.User?.Role == "player") await store.ReadAsync("/characters/me", true, ct).ConfigureAwait(false);
            }
        }
        catch (Exception e) when (e is HttpRequestException or AgencyApiException or OperationCanceledException) { }
        finally { Interlocked.Exchange(ref refreshing, 0); }
    }
    public async Task LeaveRoomAsync(string roomId, CancellationToken ct = default)
    {
        room = null; if (socket is { Connected: true } connected) await connected.EmitAsync("room:leave", [new { roomId }], ct).ConfigureAwait(false);
    }
    public async Task DisconnectAsync(CancellationToken ct = default)
    {
        room = null; lifetime?.Cancel();
        if (socket is { Connected: true } connected) { try { await connected.DisconnectAsync(ct).ConfigureAwait(false); } catch (OperationCanceledException) { } }
        if (connectionLoop is not null) { try { await connectionLoop.ConfigureAwait(false); } catch (OperationCanceledException) { } }
        lifetime?.Dispose(); lifetime = null; State = "Offline";
    }
    public async ValueTask DisposeAsync() => await DisconnectAsync().ConfigureAwait(false);
}

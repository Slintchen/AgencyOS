namespace TriangleAgency.Client.Core;

public sealed record RoomContext(string Module, string Id, string? MissionId = null)
{
    public string Prefix => Module == "ta" ? "/rooms/" + Id : "/coc7/scenarios/" + Id;
}

/// <summary>One room subscription owner. Main navigation and detached surfaces hold independent leases.</summary>
public sealed class RoomSession(IPollingScheduler polling, IRealtimeClient realtime, ISessionStore session)
{
    private readonly SemaphoreSlim gate = new(1);
    private readonly HashSet<string> owners = new();
    public RoomContext? Current { get; private set; }
    public int OwnerCount => owners.Count;
    public async Task AcquireAsync(string owner, RoomContext context)
    {
        await gate.WaitAsync().ConfigureAwait(false);
        var added = false;
        try
        {
            if (context.Module != session.Current.Module || !session.Current.IsAuthenticated) throw new InvalidOperationException("请先登录并切换到对应规则模式。");
            if (Current is not null && Current != context) throw new InvalidOperationException("另一场外勤仍有打开的窗口，请先关闭或收回。");
            var start = Current is null; Current = context; added = owners.Add(owner);
            if (start && !session.Current.Offline) { if (context.Module == "coc7") polling.StartScenarioPolling(context.Id); else await realtime.JoinRoomAsync(context.Id).ConfigureAwait(false); }
        }
        catch { if (added) owners.Remove(owner); if (owners.Count == 0) Current = null; throw; }
        finally { gate.Release(); }
    }
    public async Task ReleaseAsync(string owner)
    {
        await gate.WaitAsync().ConfigureAwait(false);
        try { owners.Remove(owner); if (owners.Count == 0) { Current = null; polling.StopPolling(); await realtime.DisconnectAsync().ConfigureAwait(false); } }
        finally { gate.Release(); }
    }
    public async Task ResetAsync()
    {
        await gate.WaitAsync().ConfigureAwait(false);
        try { owners.Clear(); Current = null; polling.StopPolling(); await realtime.DisconnectAsync().ConfigureAwait(false); }
        finally { gate.Release(); }
    }
}

using System.Collections.Concurrent;
namespace TriangleAgency.Client.Core;

public sealed class StateHub : IStateHub
{
    private readonly ConcurrentDictionary<long, (Type Type, Action<HubEvent> Send)> subscriptions = new();
    private long next;
    public IDisposable Subscribe<T>(IUiDispatcher dispatcher, Action<T> handler) where T : HubEvent
    {
        var id = Interlocked.Increment(ref next);
        subscriptions[id] = (typeof(T), evt => dispatcher.TryEnqueue(() => { if (subscriptions.ContainsKey(id)) handler((T)evt); }));
        return new Subscription(() => subscriptions.TryRemove(id, out _));
    }
    public void Publish<T>(T evt) where T : HubEvent
    {
        foreach (var item in subscriptions.Values) if (item.Type.IsAssignableFrom(evt.GetType())) item.Send(evt);
    }
    private sealed class Subscription(Action dispose) : IDisposable { private int done; public void Dispose() { if (Interlocked.Exchange(ref done, 1) == 0) dispose(); } }
}
public sealed class SessionStore(IStateHub hub, ISettingsStore settings) : ISessionStore
{
    private SessionSnapshot current = new(settings.Current.BaseUrl, settings.Current.DefaultModule);
    private long generation;
    public SessionSnapshot Current => Volatile.Read(ref current);
    public string? Token { get; private set; }
    public long Generation => Interlocked.Read(ref generation);
    public void Set(SessionSnapshot snapshot, string? token)
    {
        Token = token; Volatile.Write(ref current, snapshot); Interlocked.Increment(ref generation); hub.Publish(new SessionChanged(snapshot));
    }
    public void SwitchModule(string module)
    {
        if (module is not ("ta" or "coc7")) throw new ArgumentException("未知模块");
        Set(Current with { Module = module }, Token);
    }
}
public static class ServerAddress
{
    public static string Normalize(string value)
    {
        if (!Uri.TryCreate(value.Trim().TrimEnd('/'), UriKind.Absolute, out var uri) || !string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment) || uri.AbsolutePath != "/" || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
            throw new ArgumentException("请输入 HTTPS 服务器根地址；本机测试可使用 HTTP 回环地址。");
        return uri.GetLeftPart(UriPartial.Authority);
    }
}

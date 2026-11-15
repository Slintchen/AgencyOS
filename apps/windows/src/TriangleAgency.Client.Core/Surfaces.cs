namespace TriangleAgency.Client.Core;

public enum DetachPolicy { SingleInstance, MultiInstance }
public sealed record SurfaceDescriptor(string SurfaceId, string Title, string ViewKey, DetachPolicy Policy, (int MinW, int MinH) MinSize, bool AllowAlwaysOnTop, string[] RequiredRole);
public sealed record SurfaceUiTraits(string SurfaceId, bool ComposerEnabled, string DockSlotName, string FileNoPattern, int MaxInstances = 1);
public sealed record SurfaceHandle(string SurfaceId, string? InstanceKey);
public interface ISurfaceRegistry
{
    void Register(SurfaceDescriptor d, SurfaceUiTraits t);
    (SurfaceDescriptor D, SurfaceUiTraits T) Resolve(string surfaceId);
    bool CanDetach(string surfaceId, string role);
}
public sealed class SurfaceRegistry : ISurfaceRegistry
{
    private readonly Dictionary<string, (SurfaceDescriptor D, SurfaceUiTraits T)> entries = new();
    public SurfaceRegistry()
    {
        Add("coc7.character.sheet", "调查员档案", "coc7.characters", 420, 640, true, multi: true);
        Add("coc7.room.stream", "调查记录", "coc7.room", 480, 600, true);
        Add("coc7.room.whispers", "密语频道", "coc7.room", 380, 520, true, composer: true);
        Add("ta.character.sheet", "特工档案", "ta.character", 480, 680, true);
        Add("ta.room.stream", "外勤通讯", "ta.room", 480, 600, true);
        Add("coc7.scenario.brief", "剧本简报", "coc7.scenarios", 420, 560, true);
        Add("ta.missions.board", "任务看板", "ta.missions", 520, 480, false);
    }
    private void Add(string id, string title, string view, int w, int h, bool top, bool multi = false, bool composer = false) => Register(new(id, title, view, multi ? DetachPolicy.MultiInstance : DetachPolicy.SingleInstance, (w, h), top, []), new(id, composer, id, id.ToUpperInvariant(), multi ? 4 : 1));
    public void Register(SurfaceDescriptor d, SurfaceUiTraits t) => entries.Add(d.SurfaceId, (d, t));
    public (SurfaceDescriptor D, SurfaceUiTraits T) Resolve(string surfaceId) => entries.TryGetValue(surfaceId, out var value) ? value : throw new ArgumentException("不支持分离此面板");
    public bool CanDetach(string surfaceId, string role) { var d = Resolve(surfaceId).D; return d.RequiredRole.Length == 0 || d.RequiredRole.Contains(role); }
    public SurfaceHandle Normalize(string surfaceId, string? key)
    {
        var d = Resolve(surfaceId).D;
        if (d.Policy == DetachPolicy.MultiInstance && string.IsNullOrWhiteSpace(key)) throw new ArgumentException("请选择具体的调查员档案");
        return new(surfaceId, d.Policy == DetachPolicy.SingleInstance ? null : key);
    }
}
public static class Routes
{
    public static readonly IReadOnlyDictionary<string, string> Titles = new Dictionary<string, string>
    {
        ["ta.dashboard"] = "分部工作台",
        ["ta.character"] = "特工档案",
        ["ta.missions"] = "外勤任务",
        ["ta.room"] = "外勤通讯",
        ["ta.archives"] = "档案库",
        ["coc7.scenarios"] = "调查剧本",
        ["coc7.characters"] = "调查员档案室",
        ["coc7.room"] = "现场调查",
        ["coc7.npcs"] = "私有 NPC",
        ["settings"] = "终端设置"
        ,["recovery"] = "恢复中心"
        ,["mail"] = "内部邮件"
        ,["announcements"] = "公告栏"
    };
    public static bool IsAllowed(string route) => Titles.ContainsKey(route);
}

using Microsoft.UI.Xaml.Controls;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private RoomSession rooms = null!;
    private async Task EnterRoomAsync(RoomContext context)
    {
        if (rooms.Current is not null && rooms.Current != context)
        {
            if (!await Confirm("切换外勤现场？", "旧现场的分离窗口将关闭，未发送草稿会保留；随后进入新现场。")) return;
            windows.CloseRoomSurfaces(); await rooms.ResetAsync(); whisperPeer = null;
        }
        if (context.Module == "ta") { selectedMission = context.MissionId; roomId = context.Id; } else selectedScenario = context.Id;
        await rooms.AcquireAsync("main", context); Navigate(context.Module + ".room");
    }
    public async Task PrepareSurfaceAsync(SurfaceHandle handle)
    {
        if (handle.SurfaceId.Contains(".room.", StringComparison.Ordinal))
        {
            var context = rooms.Current ?? (settings.Current.LayoutAccount == session.Current.User?.Id && settings.Current.LayoutServer == session.Current.BaseUrl ? settings.Current.LastRoom : null);
            if (context is null || context.Module != session.Current.Module) throw new InvalidOperationException("请先进入一个有权访问的现场。");
            await store.ReadAsync(context.Prefix + (context.Module == "ta" ? "" : "/room")); await store.ReadAsync(context.Prefix + "/messages");
            if (context.Module == "coc7") { selectedScenario = context.Id; await store.ReadAsync(context.Prefix + "/whispers/peers"); await store.LoadCocPlayAsync(context.Prefix, CocKeeper(context.Prefix)); whisperPeer ??= Items(context.Prefix + "/whispers/peers").FirstOrDefault()?.Text("userId"); }
            await rooms.AcquireAsync("surface:" + handle.SurfaceId, context); return;
        }
        await store.ReadAsync(SurfaceResource(handle));
        if (handle.SurfaceId == "ta.character.sheet" && session.Current.User?.Role == "gm") selectedAgent ??= Items("/gm/characters").FirstOrDefault()?.Text("id");
        if (handle.SurfaceId == "coc7.character.sheet" && !Items("/coc7/characters").Any(c => c.Text("id") == handle.InstanceKey)) throw new InvalidOperationException("无权查看该调查员，或档案已不存在。");
    }
    private bool SurfaceSlot(StackPanel target, string id, string? key = null)
    {
        var handle = windows.Find(id, key); if (handle is null) return false;
        target.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("此面板已在独立窗口中打开", "TaSubtitle"), Ui.Row(Ui.Button("切换到该窗口", () => windows.Focus(handle)), Ui.Button("收回到主窗", () => Guard(() => windows.DockAsync(handle))))))); return true;
    }
}

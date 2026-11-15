using Microsoft.UI.Xaml.Controls;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private void RenderGallery()
    {
        page.Children.Clear(); page.Children.Add(Ui.Text("界面样式预览", "TaTitle"));
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("档案表单", "TaSubtitle"), Ui.Field("姓名", "陈静"), new PasswordBox { Header = "密码示例" }, Ui.Choice("规则模式", [("ta", "三角机构"), ("coc7", "直面深渊")]), new NumberBox { Header = "数值", Value = 3, Minimum = 0, Maximum = 9, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Compact }, new CheckBox { Content = "勾选示例", IsChecked = true }, Ui.Button("常规操作", () => { }), Disabled(Ui.Button("禁用示例", () => { })))));
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("加载状态", "TaSubtitle"), new ProgressBar { IsIndeterminate = !settings.Current.ReduceMotion, Value = 0 }, Ui.Text("正在读取分部档案…", "TaCaption"))));
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("空状态", "TaSubtitle"), Ui.Text("该档案柜暂无归档文件。"))));
        page.Children.Add(new InfoBar { IsOpen = true, Severity = InfoBarSeverity.Error, Title = "读取失败", Message = "网络异常。草稿已保留，可稍后重试。" });
        page.Children.Add(new InfoBar { IsOpen = true, Severity = InfoBarSeverity.Warning, Title = "只读快照", Message = "离线资料仅供查阅，恢复连接后刷新。" });
        page.Children.Add(Ui.Panel(Section("折叠面板", Ui.Text("正文使用实色面板；窗口可采用系统支持的背景材质。"))));
        page.Children.Add(Ui.Button("返回终端设置", () => RenderSettings()));
    }
    private static Button Disabled(Button button) { button.IsEnabled = false; return button; }
}

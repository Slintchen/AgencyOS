using System.Diagnostics;
using System.Runtime.InteropServices;

// A short-lived entry point: the WinUI process keeps its standard native resource layout under app/.
var target = Path.Combine(AppContext.BaseDirectory, "AgencyOS.exe");
try
{
    if (!File.Exists(target) || string.Equals(Path.GetFullPath(target), Environment.ProcessPath, StringComparison.OrdinalIgnoreCase)) throw new FileNotFoundException();
    var start = new ProcessStartInfo(target) { WorkingDirectory = AppContext.BaseDirectory, UseShellExecute = false };
    foreach (var argument in args) start.ArgumentList.Add(argument);
    using var process = Process.Start(start) ?? throw new InvalidOperationException();
    return 0;
}
catch (Exception error) when (error is IOException or System.ComponentModel.Win32Exception or InvalidOperationException or UnauthorizedAccessException)
{
    Native.MessageBoxW(0, "无法启动客户端。请完整解压文件夹，并保留 app 文件夹后重试。\n\nUnable to start AgencyOS. Extract the entire folder and keep the app folder beside this program.", "AgencyOS · 启动失败", 0x10);
    return 1;
}

internal static partial class Native
{
    [LibraryImport("user32.dll", StringMarshalling = StringMarshalling.Utf16)]
    internal static partial int MessageBoxW(nint owner, string text, string caption, uint type);
}

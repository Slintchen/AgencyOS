using System.Diagnostics;
using System.Text.Json;

namespace TriangleAgency.Client.App;

internal static class Diagnostics
{
    private static readonly object sync = new();
    private static readonly Queue<string> entries = new();
    public static void Record(string name, double? value = null)
    {
        lock (sync)
        {
            entries.Enqueue(JsonSerializer.Serialize(new { at = DateTimeOffset.UtcNow, name, value })); while (entries.Count > 200) entries.Dequeue();
            try { Directory.CreateDirectory(Services.DataDirectory); File.WriteAllLines(Path.Combine(Services.DataDirectory, "diagnostics.log"), entries); } catch (IOException) { }
        }
    }
    public static void Ready(string scene) { using var process = Process.GetCurrentProcess(); Record(scene, (DateTime.UtcNow - process.StartTime.ToUniversalTime()).TotalMilliseconds); }
}

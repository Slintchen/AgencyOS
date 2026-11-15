using System.Text.Json;
namespace TriangleAgency.Client.Core;

public sealed class SettingsStore : ISettingsStore
{
    private readonly string path;
    private readonly SemaphoreSlim gate = new(1);
    public AppSettings Current { get; private set; }
    public SettingsStore(string directory)
    {
        Directory.CreateDirectory(directory); path = Path.Combine(directory, "settings.json");
        try { Current = JsonSerializer.Deserialize(File.ReadAllText(path), AgencyJsonContext.Default.AppSettings) ?? new(); Current = Current with { BaseUrl = ServerAddress.Normalize(Current.BaseUrl) }; }
        catch (Exception e) when (e is IOException or JsonException or ArgumentException) { Current = new(); }
    }
    public async Task SaveAsync(Func<AppSettings, AppSettings> mutator, CancellationToken ct = default)
    {
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var next = mutator(Current); next = next with { BaseUrl = ServerAddress.Normalize(next.BaseUrl) };
            if (next.DefaultModule is not ("ta" or "coc7") || next.Theme is not ("Light" or "Dark" or "Default")) throw new ArgumentException("设置值无效");
            await File.WriteAllTextAsync(path + ".tmp", JsonSerializer.Serialize(next, AgencyJsonContext.Default.AppSettings), ct).ConfigureAwait(false);
            File.Move(path + ".tmp", path, true); Current = next;
        }
        finally { gate.Release(); }
    }
}

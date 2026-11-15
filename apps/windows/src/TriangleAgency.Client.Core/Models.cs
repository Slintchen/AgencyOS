using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace TriangleAgency.Client.Core;

public sealed record User(string Id, string Email, string DisplayName, string Role);
public sealed record LoginResult(string Token, User User, DateTimeOffset ExpiresAt);
public sealed record SessionSnapshot(string BaseUrl, string Module, User? User = null, bool Offline = false)
{
    public string CacheSession { get; init; } = Guid.NewGuid().ToString();
    public DateTimeOffset? ExpiresAt { get; init; }
    public bool IsAuthenticated => User is not null;
}
public sealed record ProtocolInfo(string ApiVersion, string ContractVersion, string MinimumClientContract, string[] Capabilities);
public sealed record StoredToken(string Token, DateTimeOffset ExpiresAt);
public sealed record WindowPlacement(string SurfaceId, string? Key, string MonitorKey, double OffsetXDip, double OffsetYDip, double WidthDip, double HeightDip, bool Maximized, bool Topmost, string? PreferredMonitorKey = null, int Schema = 1);
public sealed record AppSettings(string BaseUrl = "https://trpg.farstar.live", string DefaultModule = "ta", string Theme = "Light", bool Transparency = false, bool RememberLayout = true, string? LastAccountId = null, WindowPlacement[]? Layouts = null, bool ReduceMotion = false, SurfaceHandle[]? OpenSurfaces = null, string? BackgroundFile = null, double BackgroundOpacity = 0.18, string? LayoutAccount = null, string? LayoutServer = null, RoomContext? LastRoom = null);
public sealed record CacheValue(JsonNode Value, DateTimeOffset SavedAt, bool Offline = false, DateTimeOffset? ExpiresAt = null);
public sealed record MessagePage(JsonObject[] Items, bool HasMore);
public sealed record ApiErrorDetail(string Path, string Message);
public sealed record ApiError(string Code, string Message, ApiErrorDetail[]? Details);
public sealed class AgencyApiException(int status, ApiError error, TimeSpan? retryAfter = null) : Exception(error.Message)
{
    public int Status { get; } = status;
    public ApiError Error { get; } = error;
    public TimeSpan? RetryAfter { get; } = retryAfter;
}
public static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    public static string Text(this JsonNode? node, string key, string fallback = "") => node?[key]?.ToString() ?? fallback;
    public static int Number(this JsonNode? node, string key, int fallback = 0) => int.TryParse(node?[key]?.ToString(), out var n) ? n : fallback;
    public static JsonObject Copy(this JsonObject node) => (JsonObject)node.DeepClone();
    public static JsonObject Object(object value) => JsonSerializer.SerializeToNode(value, Options)!.AsObject();
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(User))]
[JsonSerializable(typeof(LoginResult))]
[JsonSerializable(typeof(AppSettings))]
[JsonSerializable(typeof(StoredToken))]
[JsonSerializable(typeof(ProtocolInfo))]
[JsonSerializable(typeof(ApiError))]
public partial class AgencyJsonContext : JsonSerializerContext;

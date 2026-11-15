using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TriangleAgency.Client.Core;

public sealed class HttpTransport(HttpClient http, ISessionStore session)
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> cacheDenied = new();
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTimeOffset> limitedUntil = new();
    public bool CanCache(string path) => !cacheDenied.GetValueOrDefault(session.Current.BaseUrl + path);
    public Func<Task>? Unauthorized { get; set; }
    public async Task<JsonNode> SendAsync(HttpMethod method, string path, JsonObject? body = null, bool authenticated = true, CancellationToken ct = default, bool handleUnauthorized = true)
    {
        if (!path.StartsWith('/') || path.StartsWith("//") || path.Contains('\\') || path.Contains("..")) throw new ArgumentException("非法资源地址");
        var snapshot = session.Current;
        var rateKey = snapshot.BaseUrl + "|" + snapshot.User?.Id + "|" + method.Method + "|" + path;
        if (limitedUntil.TryGetValue(rateKey, out var until) && until > DateTimeOffset.UtcNow) throw new AgencyApiException(429, new("RATE_LIMITED", "请等待倒计时结束后再操作。", null), until - DateTimeOffset.UtcNow);
        var token = authenticated ? session.Token : null;
        using var req = new HttpRequestMessage(method, snapshot.BaseUrl + "/api/v1" + path);
        if (token is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (body is not null) req.Content = new StringContent(body.ToJsonString(Json.Options), Encoding.UTF8, "application/json");
        using var response = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        cacheDenied[snapshot.BaseUrl + path] = response.Headers.CacheControl?.NoStore == true;
        var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        JsonNode? root = null;
        try { root = JsonNode.Parse(text); } catch (JsonException) { }
        var envelope = root as JsonObject;
        if (!response.IsSuccessStatusCode)
        {
            if (handleUnauthorized && response.StatusCode == HttpStatusCode.Unauthorized && token is not null && token == session.Token && Unauthorized is not null) await Unauthorized().ConfigureAwait(false);
            var error = envelope?["error"] as JsonObject;
            var code = error.Text("code", "HTTP_ERROR");
            var message = error.Text("message", "服务器未能处理请求，请稍后重试。");
            TimeSpan? retry = response.Headers.RetryAfter?.Delta;
            if (response.Headers.RetryAfter?.Date is { } date) retry = date - DateTimeOffset.UtcNow;
            if (response.StatusCode == HttpStatusCode.TooManyRequests) { retry ??= TimeSpan.FromSeconds(60); if (retry < TimeSpan.FromSeconds(1)) retry = TimeSpan.FromSeconds(1); limitedUntil[rateKey] = DateTimeOffset.UtcNow + retry.Value; }
            var details = error?["details"]?.AsArray().OfType<JsonObject>().Select(d => new ApiErrorDetail(d.Text("path"), d.Text("message"))).ToArray();
            throw new AgencyApiException((int)response.StatusCode, new(code, message, details), retry);
        }
        if (response.StatusCode == HttpStatusCode.NoContent) return new JsonObject();
        return envelope?["data"]?.DeepClone() ?? throw new AgencyApiException(502, new("INVALID_RESPONSE", "服务器返回了无法识别的数据。", null));
    }
}

public sealed class TaApiClient(HttpTransport transport) : ITaApiClient
{
    public Task<JsonNode> GetAsync(string resource, CancellationToken ct = default) => transport.SendAsync(HttpMethod.Get, resource, ct: ct);
    public Task<JsonNode> WriteAsync(HttpMethod method, string resource, JsonObject body, CancellationToken ct = default) => transport.SendAsync(method, resource, body, ct: ct);
}
public sealed class Coc7ApiClient(HttpTransport transport) : ICoc7ApiClient
{
    private static string Path(string resource) => "/coc7" + resource;
    public Task<JsonNode> GetAsync(string resource, CancellationToken ct = default) => transport.SendAsync(HttpMethod.Get, Path(resource), ct: ct);
    public Task<JsonNode> WriteAsync(HttpMethod method, string resource, JsonObject body, CancellationToken ct = default) => transport.SendAsync(method, Path(resource), body, ct: ct);
}

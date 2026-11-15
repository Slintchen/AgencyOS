using System.Text.Json.Nodes;

namespace TriangleAgency.Client.Core;

public static class MessageTimeline
{
    public static JsonObject Merge(JsonObject? old, JsonObject incoming, bool older)
    {
        var oldItems = old?["items"]?.AsArray().OfType<JsonObject>().ToArray() ?? []; var incomingItems = incoming["items"]!.AsArray().OfType<JsonObject>().ToArray();
        var overlap = incomingItems.Any(i => oldItems.Any(o => o.Text("id") == i.Text("id")));
        var values = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var item in old?["items"]?.AsArray().OfType<JsonObject>() ?? []) values[item.Text("id")] = item;
        foreach (var item in incoming["items"]!.AsArray().OfType<JsonObject>())
        {
            if (values.TryGetValue(item.Text("id"), out var prior) && (prior["roll"]?["adjustments"]?.AsArray().Count ?? 0) > (item["roll"]?["adjustments"]?.AsArray().Count ?? 0)) continue;
            if (values.TryGetValue(item.Text("id"), out prior) && DateTimeOffset.TryParse(prior.Text("updatedAt", prior.Text("createdAt")), out var priorAt) && DateTimeOffset.TryParse(item.Text("updatedAt", item.Text("createdAt")), out var itemAt) && priorAt > itemAt) continue;
            values[item.Text("id")] = item;
        }
        var rows = values.Values.OrderBy(v => v.Text("createdAt"), StringComparer.Ordinal).ThenBy(v => v.Text("id"), StringComparer.Ordinal).ToArray();
        var result = incoming.Copy(); result["items"] = new JsonArray(rows.Select(v => (JsonNode?)v.DeepClone()).ToArray());
        if (!older && old is not null && old["_historyLoaded"]?.GetValue<bool>() == true && overlap) { result["cursor"] = old["cursor"]?.DeepClone(); result["hasMore"] = old["hasMore"]?.DeepClone(); result["_historyLoaded"] = true; }
        if (!older && oldItems.Length > 0 && !overlap && incomingItems.Length > 0 && (incoming["hasMore"]?.GetValue<bool>() == true || incoming.Text("cursor").Length > 0))
        {
            result["_gapAt"] = old.Text("_gapAt", oldItems.Max(i => i.Text("createdAt")) ?? ""); result["_tailCursor"] = (old?["_gapAt"] is null ? old?["cursor"] : old?["_tailCursor"])?.DeepClone(); result["_tailHasMore"] = (old?["_gapAt"] is null ? old?["hasMore"] : old?["_tailHasMore"])?.DeepClone(); result["_gapBefore"] = incomingItems[0].Text("id"); result["_historyLoaded"] = true;
        }
        else if (old?["_gapAt"] is not null)
        {
            if (older && incomingItems.Any(i => string.CompareOrdinal(i.Text("createdAt"), old.Text("_gapAt")) <= 0)) { result["cursor"] = old["_tailCursor"]?.DeepClone(); result["hasMore"] = old["_tailHasMore"]?.DeepClone(); }
            else { foreach (var key in new[] { "_gapAt", "_tailCursor", "_tailHasMore", "_gapBefore" }) result[key] = old[key]?.DeepClone(); if (older && incomingItems.Length > 0) result["_gapBefore"] = incomingItems[0].Text("id"); }
        }
        if (older) result["_historyLoaded"] = true;
        return result;
    }
}

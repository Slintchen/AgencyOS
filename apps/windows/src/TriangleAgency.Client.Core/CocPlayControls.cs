using System.Text.Json.Nodes;

namespace TriangleAgency.Client.Core;

/// <summary>Presentation gates only. The public server remains authoritative for permissions and rules.</summary>
public static class CocPlayControls
{
    public static bool Supports(JsonNode? protocol, string capability) => protocol?["capabilities"] is JsonArray values && values.Any(v => v?.ToString() == capability);
    public static bool CanRetract(JsonObject message, string userId, bool keeper, bool privateThread) =>
        message.Text("retractedAt").Length == 0 && (message.Text("kind") == "text" || !privateThread && message.Text("kind") == "image") && (message.Text("userId") == userId || keeper);
    public static int LuckLimit(JsonObject message, IEnumerable<JsonObject> cards, string userId, JsonNode? combat)
    {
        if (message.Text("userId") != userId || message["roll"] is not JsonObject roll || roll.Text("kind") is not ("skill" or "attribute" or "weapon") || roll["luck"] is not null || roll["malfunction"]?.GetValue<bool>() == true || roll.Text("level") is "critical" or "fumble") return 0;
        if (roll.Text("combatId").Length > 0)
        {
            var pending = combat?["pending"];
            if (combat.Text("status") != "active" || combat.Text("combatId") != roll.Text("combatId") || pending.Text("phase") != "luck") return 0;
            var actor = pending.Text(pending.Text("attackMessageId") == message.Text("id") ? "attacker" : pending.Text("defenseMessageId") == message.Text("id") ? "target" : "missing");
            if (actor.Length == 0 || pending?["confirmed"] is JsonArray confirmed && confirmed.Any(v => v?.ToString() == actor)) return 0;
        }
        var card = cards.FirstOrDefault(c => c.Text("id") == roll.Text("characterId") && c.Text("ownerId") == userId);
        return Math.Max(0, Math.Min(99, Math.Min(card?["resources"].Number("luck") ?? 0, roll.Number("value") - 2)));
    }
    public static JsonObject Command(JsonNode combat, string action, JsonObject? fields = null)
    {
        var body = fields?.Copy() ?? new();
        body["operationId"] = Guid.NewGuid().ToString(); body["combatId"] = combat.Text("combatId"); body["version"] = combat.Number("version"); body["action"] = action;
        return body;
    }
}

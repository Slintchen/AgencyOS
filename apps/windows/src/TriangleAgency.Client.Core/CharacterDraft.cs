using System.Text.Json.Nodes;

namespace TriangleAgency.Client.Core;

/// <summary>Editable input, kept separate from authoritative server card projections.</summary>
public sealed class CharacterDraft
{
    public string Id { get; }
    public int Version { get; }
    public JsonObject Profile { get; }
    public JsonObject Stats { get; }
    public bool Dirty { get; private set; }
    public event Action? Edited;
    public CharacterDraft(JsonObject card)
    {
        Id = card.Text("id"); Version = card.Number("version");
        Profile = card["profile"]!.AsObject().Copy(); Stats = card["stats"]!.AsObject().Copy();
    }
    public void Changed() { Dirty = true; Edited?.Invoke(); }
    public JsonObject Export() => new() { ["id"] = Id, ["version"] = Version, ["profile"] = Profile.DeepClone(), ["stats"] = Stats.DeepClone() };
    public static CharacterDraft Restore(JsonObject value) { var draft = new CharacterDraft(value); draft.Dirty = true; return draft; }
    public JsonObject Patch() => new() { ["version"] = Version, ["profile"] = Profile.DeepClone() };
    public JsonObject Preview() => new() { ["cardId"] = Id, ["stats"] = Stats.DeepClone(), ["profile"] = Profile.DeepClone() };
    public JsonObject Skill(string id)
    {
        var skills = Profile["skills"]!.AsArray();
        var existing = skills.OfType<JsonObject>().FirstOrDefault(s => s.Text("id") == id);
        if (existing is not null) return existing;
        var skill = Json.Object(new { id, specialty = "", occupation = 0, personal = 0, growth = 0 }); skills.Add(skill); return skill;
    }
    public bool IsOccupation(string id) => Profile["occupationSkills"]!.AsArray().Any(n => n?.ToString() == id);
    public void SelectOccupationSkill(string id, bool selected)
    {
        var ids = Profile["occupationSkills"]!.AsArray();
        for (var i = ids.Count - 1; i >= 0; i--) if (ids[i]?.ToString() == id) ids.RemoveAt(i);
        if (selected) ids.Add(id); else Skill(id)["occupation"] = 0;
        Changed();
    }
    // UX defaults from public catalog metadata. The server remains the validation authority.
    public void ApplyOccupation(JsonObject occupation)
    {
        var template = occupation["template"]?.AsObject();
        if (template is null) throw new InvalidOperationException("此服务器尚未提供职业技能模板。");
        Profile["occupationId"] = occupation.Text("id");
        Profile["occupationTemplateVersion"] = template.Text("version");
        foreach (var skill in Profile["skills"]!.AsArray().OfType<JsonObject>()) skill["occupation"] = 0;
        var ids = new JsonArray();
        foreach (var requirement in template["fixed"]!.AsArray().OfType<JsonObject>())
        {
            var id = requirement.Text("id"); ids.Add(id); var skill = Skill(id);
            if (requirement["specialty"] is not null) skill["specialty"] = requirement.Text("specialty");
            else if (requirement["specialties"] is JsonArray options && !options.Any(n => n?.ToString() == skill.Text("specialty"))) skill["specialty"] = options.FirstOrDefault()?.ToString() ?? "";
        }
        Profile["occupationSkills"] = ids; Changed();
    }
}

/// <summary>Keep one immutable request ID/body across explicit retries of an idempotent public operation.</summary>
public sealed class ConfirmedOperation
{
    private JsonObject? pending;
    public bool IsPending => pending is not null;
    public JsonObject Prepare(JsonObject input)
    {
        if (pending is not null) return pending.Copy();
        pending = input.Copy(); pending["operationId"] = Guid.NewGuid().ToString(); return pending.Copy();
    }
    public void Acknowledge() => pending = null;
}

using AIClient.Application.DTOs;

namespace AIClient.Application.Services;

/// <summary>Per-request instructions shared by chat, editor completions and agent runs.</summary>
public static class ReasoningPolicy
{
    public const string InvalidOptions = "Reasoning level must be minimal, low, medium, high or max.";

    public static bool TryParse(string? level, out ReasoningLevel reasoning)
    {
        reasoning = level?.Trim().ToLowerInvariant() switch
        {
            null => ReasoningLevel.Medium,
            "minimal" => ReasoningLevel.Minimal,
            "low" => ReasoningLevel.Low,
            "medium" => ReasoningLevel.Medium,
            "high" => ReasoningLevel.High,
            "max" => ReasoningLevel.Max,
            _ => (ReasoningLevel)(-1),
        };
        return IsValid(reasoning);
    }

    public static bool IsValid(ReasoningLevel level) => Enum.IsDefined(level);

    public static string Compose(string? basePrompt, ReasoningLevel level)
    {
        var depth = level switch
        {
            ReasoningLevel.Minimal => "Answer straightforward requests directly. Perform a brief sanity check and avoid unnecessary exploration.",
            ReasoningLevel.Low => "Check the main assumptions and obvious failure cases before answering. Keep the solution practical and focused.",
            ReasoningLevel.Medium => "Clarify the objective internally, examine relevant constraints and verify that the proposed solution addresses the request concretely.",
            ReasoningLevel.High => "Think carefully before acting. Compare plausible approaches, test assumptions and check edge cases, consistency and verification steps. Prefer precise, supported details.",
            ReasoningLevel.Max => "Devote additional effort to the task before acting. Examine competing approaches, dependencies, edge cases and failure modes; cross-check important conclusions and verify the concrete result against the original objective. Match the effort to the task and avoid speculative filler.",
            _ => throw new ArgumentOutOfRangeException(nameof(level)),
        };
        var evidence = level >= ReasoningLevel.Medium
            ? "When current facts or external verification matter, use retrieval tools actually available in this request. Ground claims in evidence actually retrieved or provided and cite real source URLs when appropriate. If retrieval is unavailable or fails, disclose the limitation when it affects the answer. Do not claim to have searched or verified facts without evidence, and do not invent citations."
            : "Use the supplied context for straightforward requests; verify important uncertain facts through available tools when needed. Do not claim evidence or online verification that was not obtained.";
        var policy = $"Reasoning depth: {level.ToString().ToLowerInvariant()}.\n{depth}\nKeep internal reasoning private; present useful conclusions, evidence, assumptions and a concise explanation of the result.\n{evidence}";
        return string.IsNullOrWhiteSpace(basePrompt) ? policy : $"{basePrompt.Trim()}\n\n{policy}";
    }
}

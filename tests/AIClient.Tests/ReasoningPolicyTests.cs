using AIClient.Application.DTOs;
using AIClient.Application.Services;

namespace AIClient.Tests;

public sealed class ReasoningPolicyTests
{
    [Theory]
    [InlineData(null, ReasoningLevel.Medium)]
    [InlineData("minimal", ReasoningLevel.Minimal)]
    [InlineData("low", ReasoningLevel.Low)]
    [InlineData("medium", ReasoningLevel.Medium)]
    [InlineData("high", ReasoningLevel.High)]
    [InlineData("max", ReasoningLevel.Max)]
    public void The_wire_contract_parses_only_named_levels(string? level, ReasoningLevel expectedLevel)
    {
        Assert.True(ReasoningPolicy.TryParse(level, out var parsedLevel));
        Assert.Equal(expectedLevel, parsedLevel);
    }

    [Theory]
    [InlineData("1")]
    [InlineData("ultra")]
    [InlineData("")]
    public void Invalid_values_are_rejected(string level) =>
        Assert.False(ReasoningPolicy.TryParse(level, out _));

    [Fact]
    public void Reasoning_levels_have_distinct_policies_and_preserve_the_custom_prompt()
    {
        var policies = Enum.GetValues<ReasoningLevel>()
            .Select(level => ReasoningPolicy.Compose("Answer in Russian.", level)).ToArray();
        Assert.Equal(5, policies.Distinct().Count());
        Assert.All(policies, policy => Assert.StartsWith("Answer in Russian.", policy));
        Assert.Contains("edge cases", policies[^1], StringComparison.OrdinalIgnoreCase);
        Assert.All(policies, policy => Assert.Contains("private", policy, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Higher_levels_require_real_evidence_without_claiming_that_a_prompt_grants_internet_access()
    {
        var available = ReasoningPolicy.Compose(null, ReasoningLevel.High);
        Assert.Contains("URLs", available);
        Assert.Contains("actually retrieved", available);
        Assert.Contains("unavailable", available);
        Assert.Contains("Do not claim", available);
    }
}

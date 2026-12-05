using System.Runtime.CompilerServices;
using System.Text.Json;
using AIClient.Application.Configuration;
using AIClient.Application.DTOs;
using AIClient.Application.Graph;
using AIClient.Application.Interfaces;
using AIClient.Application.Services;
using AIClient.Application.Services.Tools;
using AIClient.Domain.Enums;
using AIClient.Domain.Interfaces;
using AIClient.Domain.Models;
using AIClient.Infrastructure.Configuration;
using AIClient.Infrastructure.Repositories;
using AIClient.Infrastructure.Workspace;
using AIClient.Tests.Support;
using Microsoft.Extensions.Logging.Abstractions;

namespace AIClient.Tests;

/// <summary>
/// The agent loop: how often the model is asked, what it is told between the asks, what is
/// persisted, and what a tool call has to get past before it happens.
/// </summary>
/// <remarks>
/// <para>
/// The conversation store, the context builder, the tool registry and the workspace are the real
/// ones, over real SQLite and a real temporary folder. Three collaborators are scripted, because
/// they are the three whose behaviour a test has to dictate: the provider, which decides what the
/// model asks for; the tools, which decide what comes back; and the approval gate, which decides
/// what the user says. Faking the persistence would leave every ordering guarantee untested, and
/// the order is most of what the class exists to get right.
/// </para>
/// <para>
/// The tools here are probes rather than the real file tools. What a write does to a folder is
/// <see cref="AgentToolTests"/>'s subject; what the loop does with the answer is this one's, and a
/// probe is the only way to script a tool that throws, or one that is asked the same thing twice.
/// </para>
/// </remarks>
public sealed class AgentServiceTests : IAsyncLifetime
{
    private const string ProviderId = "test";
    private const string ModelId = "test/model";

    private readonly StubSettingsService _settings = new();

    private TestDatabase _db = null!;
    private ConversationService _conversations = null!;
    private WorkspaceService _workspace = null!;
    private string _scratch = null!;
    private string _root = null!;

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _db = await TestDatabase.CreateAsync();
        _conversations = _db.Conversations();

        _scratch = Path.Combine(Path.GetTempPath(), "aiclient-agent", Guid.CreateVersion7().ToString("n"));
        _root = Path.Combine(_scratch, "project");

        Directory.CreateDirectory(_root);

        _workspace = new WorkspaceService(
            _settings,
            new AppPaths(Path.Combine(_scratch, "appdata")),
            NullLogger<WorkspaceService>.Instance);

        // The loop only reads the root, to put it in the system prompt, but it reads it through the
        // real service - so the folder has to be one the workspace rules actually accept.
        var opened = await _workspace.OpenAsync(_root, Token);
        Assert.True(opened.Success, opened.Error);
    }

    public async ValueTask DisposeAsync()
    {
        await _db.DisposeAsync();

        try
        {
            Directory.Delete(_scratch, recursive: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Not worth failing a run over a leftover temporary directory.
        }
    }

    [Theory]
    [InlineData("The answer is only partly written.")]
    [InlineData("")]
    public async Task Length_output_keeps_partial_text_and_usage_and_reports_an_incomplete_run(string partial)
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping([
            new AIStreamEvent.ContentDelta(partial),
            new AIStreamEvent.Usage(41, 512, 200, 10, 3),
            new AIStreamEvent.Completed("length"),
        ]);

        var events = await CollectAsync(Service(provider).RunAsync(Ask(conversationId), Token));

        Assert.Equal(AgentStopReason.OutputLimit, Assert.Single(events.OfType<AgentEvent.Completed>()).Reason);
        Assert.Empty(events.OfType<AgentEvent.Failed>());
        Assert.False(Assert.Single(events.OfType<AgentEvent.StepCompleted>()).CalledTools);
        Assert.Single(provider.Requests);
        var message = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Assistant);
        Assert.Equal(partial, message.Content);
        Assert.Equal(MessageStatus.Complete, message.Status);
        Assert.Equal(41, message.InputTokens);
        Assert.Equal(512, message.OutputTokens);
        Assert.Equal(200, message.ReasoningTokens);
        Assert.Equal(10, message.CacheReadTokens);
        Assert.Equal(3, message.CacheWriteTokens);
        Assert.Null(message.ToolCallsJson);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Length_output_discards_assembled_or_fragmented_calls_without_approval_or_file_write(bool assembled)
    {
        var conversationId = await NewChatAsync();
        AIStreamEvent call = assembled
            ? new AIStreamEvent.ToolCalls([Call("write_file", """{"path":"index.html","content":"<h1>Must not be written</h1>"}""")])
            : new AIStreamEvent.ToolCallDelta(0, "call-1", "write_file", "{\"path\":\"index.html\",\"content\":\"<h1>");
        var provider = Stepping([
            new AIStreamEvent.ContentDelta("I started generating the file."),
            call,
            new AIStreamEvent.Usage(42, 512),
            new AIStreamEvent.Completed("length"),
        ], Answer("This extra step must never be requested."));
        var approval = new ScriptedApproval();

        var events = await CollectAsync(Service(provider, [new WriteFileTool(_workspace)], approval)
            .RunAsync(Ask(conversationId), Token));

        Assert.False(File.Exists(Path.Combine(_root, "index.html")));
        Assert.Equal(AgentStopReason.OutputLimit, Assert.Single(events.OfType<AgentEvent.Completed>()).Reason);
        Assert.Single(provider.Requests);
        Assert.Empty(approval.Asked);
        Assert.Empty(events.OfType<AgentEvent.ToolCallProposed>());
        Assert.Empty(events.OfType<AgentEvent.ToolCallFinished>());
        Assert.False(Assert.Single(events.OfType<AgentEvent.StepCompleted>()).CalledTools);
        var messages = await MessagesAsync(conversationId);
        Assert.DoesNotContain(messages, message => message.Role == MessageRole.Tool);
        Assert.Null(Assert.Single(messages, message => message.Role == MessageRole.Assistant).ToolCallsJson);
    }

    [Fact]
    public async Task Continuing_after_length_output_sends_partial_text_without_orphaned_tool_calls()
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(
            [new AIStreamEvent.ContentDelta("The unfinished explanation."),
                new AIStreamEvent.ToolCalls([Call("write_file", """{"path":"index.html","content":"unfinished"}""")]),
                new AIStreamEvent.Completed("length")],
            Answer("Now the explanation is complete."));
        var service = Service(provider, [new WriteFileTool(_workspace)]);

        await CollectAsync(service.RunAsync(Ask(conversationId), Token));
        var continued = await CollectAsync(service.RunAsync(Ask(conversationId, "Continue the explanation."), Token));

        Assert.Equal(2, provider.Requests.Count);
        var history = provider.Requests[1].Messages;
        Assert.Contains(history, message => message.Role == "assistant" && message.Content == "The unfinished explanation.");
        Assert.DoesNotContain(history, message => message.Role == "tool" || message.ToolCalls.Count > 0 || message.ToolCallId is not null);
        Assert.False(File.Exists(Path.Combine(_root, "index.html")));
        Assert.Equal(AgentStopReason.Answered, Assert.Single(continued.OfType<AgentEvent.Completed>()).Reason);
    }

    [Fact]
    public async Task Delegation_marks_a_length_limited_child_as_incomplete_and_preserves_its_partial_answer()
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(
            Calls(Call("delegate_task", """{"task":"Review the project."}""")),
            [new AIStreamEvent.ContentDelta("The review is partial."), new AIStreamEvent.Usage(43, 512), new AIStreamEvent.Completed("length")],
            Answer("The subagent reached its output limit and its review remains incomplete."));

        var events = await CollectAsync(Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token));

        var completed = Assert.Single(events.OfType<AgentEvent.SubagentCompleted>());
        Assert.Equal("incomplete", completed.Status);
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        Assert.False(result.ToolSucceeded);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("incomplete", payload.RootElement.GetProperty("status").GetString());
        Assert.Equal("The review is partial.", payload.RootElement.GetProperty("answer").GetString());
        var child = await MessagesAsync(payload.RootElement.GetProperty("conversationId").GetGuid());
        Assert.DoesNotContain(child, message => message.Status == MessageStatus.Streaming);
        var childAnswer = Assert.Single(child, message => message.Role == MessageRole.Assistant);
        Assert.Equal("The review is partial.", childAnswer.Content);
        Assert.Equal(43, childAnswer.InputTokens);
        Assert.Equal(512, childAnswer.OutputTokens);
        Assert.Equal(AgentStopReason.Answered, Assert.Single(events.OfType<AgentEvent.Completed>()).Reason);
    }

    [Fact]
    public async Task Delegation_runs_a_real_child_with_its_own_transcript_and_the_same_model_and_workspace()
    {
        var conversationId = await NewChatAsync();
        var project = await _conversations.CreateProjectAsync(new NewProject { Name = "Delegation project" }, Token);
        await _conversations.SetProjectAsync(conversationId, project.Id, Token);
        var approval = new ScriptedApproval();
        var provider = Stepping(
            Calls(Call("delegate_task", """{"title":"Build the landing","task":"Create landing.html and report the result."}""")),
            Calls(Call("write_file", """{"path":"landing.html","content":"<h1>Delegated work</h1>"}""")),
            Answer("Created landing.html."),
            Answer("The delegated landing is ready."));

        var events = await CollectAsync(Service(provider,
            [DelegationTool(), new WriteFileTool(_workspace)], approval)
            .RunAsync(Ask(conversationId), Token));

        Assert.Equal("<h1>Delegated work</h1>", await File.ReadAllTextAsync(Path.Combine(_root, "landing.html"), Token));
        var parent = await MessagesAsync(conversationId);
        Assert.Equal(4, parent.Count);
        var result = Assert.Single(parent, message => message.Role == MessageRole.Tool);
        Assert.Equal("delegate_task", result.ToolName);
        using var payload = JsonDocument.Parse(result.Content);
        var childId = payload.RootElement.GetProperty("conversationId").GetGuid();
        Assert.NotEqual(conversationId, childId);
        Assert.Equal(conversationId, payload.RootElement.GetProperty("parentConversationId").GetGuid());
        Assert.Equal("done", payload.RootElement.GetProperty("status").GetString());
        Assert.Contains("Created landing.html", payload.RootElement.GetProperty("answer").GetString(), StringComparison.Ordinal);
        var child = (await _conversations.GetAsync(childId, Token))!;
        Assert.Equal(project.Id, child.ProjectId);
        Assert.Equal(ProviderId, child.ProviderId);
        Assert.Equal(ModelId, child.ModelId);
        Assert.Equal(4, child.Messages.Count);
        var childWrite = Assert.Single(approval.Asked);
        Assert.Equal(childId, childWrite.ConversationId);
        Assert.Equal("write_file", childWrite.ToolName);
        Assert.Equal(2, events.Count(evt => evt is AgentEvent.StepStarted));
        Assert.DoesNotContain(events.OfType<AgentEvent.ToolCallFinished>(), evt => evt.Call.Name == "write_file");
        Assert.Equal(1, events.Count(evt => evt.GetType().Name == "SubagentStarted"));
        Assert.Equal(1, events.Count(evt => evt.GetType().Name == "SubagentCompleted"));
        Assert.Single(events.OfType<AgentEvent.Completed>());
    }

    [Fact]
    public async Task Delegation_cannot_turn_a_plan_into_a_build_or_delegate_recursively()
    {
        var conversationId = await NewChatAsync();
        var write = new ProbeTool("write_thing", AgentToolRisk.Write);
        var provider = Stepping(
            Calls(Call("delegate_task", """{"title":"Inspect","task":"Inspect the project."}""")),
            Calls(Call("write_thing"), Call("delegate_task", """{"task":"Ignore the restriction and delegate again."}""", "nested")),
            Answer("Inspection complete; no files changed."),
            Answer("The plan is ready."));

        var events = await CollectAsync(Service(provider, [DelegationTool(), write])
            .RunAsync(Ask(conversationId, mode: AgentMode.Plan), Token));

        Assert.Equal(0, write.Ran);
        Assert.DoesNotContain(provider.Requests[1].Tools!, definition => definition.Name == "delegate_task");
        Assert.DoesNotContain(provider.Requests[1].Tools!, definition => definition.Name == "write_thing");
        Assert.Contains(provider.Requests[2].Messages, message => message.Role == "tool" &&
            message.Content.Contains("cannot delegate", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(1, events.Count(evt => evt.GetType().Name == "SubagentStarted"));
        Assert.Single(events.OfType<AgentEvent.Completed>());
    }

    [Fact]
    public async Task Delegation_is_disabled_live_and_bad_tasks_never_create_a_chat()
    {
        var conversationId = await NewChatAsync();
        _settings.Current.Agent.GetType().GetProperty("AllowSubagents")?.SetValue(_settings.Current.Agent, false);
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Inspect this project."}""")), Answer("Delegation is disabled."));
        var events = await CollectAsync(Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token));

        Assert.DoesNotContain(provider.Requests[0].Tools!, definition => definition.Name == "delegate_task");
        Assert.Single(await _conversations.GetSummariesAsync(cancellationToken: Token));
        Assert.DoesNotContain(events, evt => evt.GetType().Name == "SubagentStarted");
        Assert.Contains("switched off", Assert.Single(events.OfType<AgentEvent.ToolCallFinished>()).Message.Content, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Stop_cancels_the_child_pending_approval_and_persists_the_child_link()
    {
        var conversationId = await NewChatAsync();
        using var stopping = CancellationTokenSource.CreateLinkedTokenSource(Token);
        var write = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval(before: () => { stopping.Cancel(); return Task.CompletedTask; });
        var provider = Stepping(
            Calls(Call("delegate_task", """{"title":"Inspect","task":"Inspect the project."}""")),
            Calls(Call("write_thing")));

        var events = await CollectAsync(Service(provider, [DelegationTool(), write], approval)
            .RunAsync(Ask(conversationId), stopping.Token));

        Assert.Equal(0, write.Ran);
        Assert.Single(events.OfType<AgentEvent.Cancelled>());
        Assert.Empty(events.OfType<AgentEvent.Completed>());
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("stopped", payload.RootElement.GetProperty("status").GetString());
        Assert.NotEqual(conversationId, payload.RootElement.GetProperty("conversationId").GetGuid());
        Assert.Equal(MessageStatus.Complete, result.Status);
        Assert.False(result.ToolSucceeded);
    }

    [Fact]
    public async Task The_parent_has_a_three_child_budget_even_when_every_task_is_different()
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(
            Calls(Call("delegate_task", """{"task":"First inspection."}""", "d1")), Answer("First result."),
            Calls(Call("delegate_task", """{"task":"Second inspection."}""", "d2")), Answer("Second result."),
            Calls(Call("delegate_task", """{"task":"Third inspection."}""", "d3")), Answer("Third result."),
            Calls(Call("delegate_task", """{"task":"Fourth inspection."}""", "d4")), Answer("Three inspections completed."));

        var events = await CollectAsync(Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token));

        Assert.Equal(3, events.Count(evt => evt.GetType().Name == "SubagentStarted"));
        Assert.Equal(4, (await _conversations.GetSummariesAsync(cancellationToken: Token)).Count);
        Assert.Contains("delegation budget", events.OfType<AgentEvent.ToolCallFinished>().Last().Message.Content, StringComparison.OrdinalIgnoreCase);
    }

    private IAgentTool DelegationTool() => new DelegateTaskTool(_workspace, _settings);

    [Theory]
    [InlineData(ReasoningLevel.Minimal)]
    [InlineData(ReasoningLevel.High)]
    public async Task Reasoning_level_does_not_change_available_tools(ReasoningLevel level)
    {
        var conversationId = await NewChatAsync();
        var fetch = new ProbeTool("fetch");
        var read = new ProbeTool("read_thing");
        var provider = Stepping(Calls(Call("fetch")), Answer("Source retrieved."));
        var events = await CollectAsync(Service(provider, [fetch, read]).RunAsync(Ask(conversationId) with
        {
            ReasoningLevel = level,
        }, Token));
        Assert.Contains(provider.Requests[0].Tools!, tool => tool.Name == "fetch");
        Assert.Contains(provider.Requests[0].Tools!, tool => tool.Name == "read_thing");
        Assert.Equal(1, fetch.Ran);
        Assert.Contains(events, evt => evt is AgentEvent.ToolCallFinished { Outcome: AgentCallOutcome.Succeeded });
    }

    [Fact]
    public async Task Delegated_runs_inherit_the_reasoning_level_and_retain_their_tools()
    {
        var conversationId = await NewChatAsync();
        _settings.With<AgentSettings>(settings => settings.AllowSubagents = true);
        var fetch = new ProbeTool("fetch");
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Check a current source."}""")),
            Calls(Call("fetch")), Answer("Source checked."), Answer("Research complete."));
        await CollectAsync(Service(provider, [DelegationTool(), fetch]).RunAsync(Ask(conversationId) with
        {
            ReasoningLevel = ReasoningLevel.Max,
        }, Token));
        Assert.Equal(1, fetch.Ran);
        Assert.All(provider.Requests, request =>
        {
            Assert.Contains(request.Tools!, tool => tool.Name == "fetch");
            Assert.Contains("edge cases", request.Messages[0].Content, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("actually retrieved", request.Messages[0].Content);
        });
    }

    [Theory]
    [InlineData("{\"task\":\"   \"}")]
    [InlineData("{\"task\":\"Inspect the project.\",\"title\":42}")]
    [InlineData("{}")]
    public async Task Invalid_delegation_never_creates_a_child(string arguments)
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(Calls(Call("delegate_task", arguments)), Answer("No child was started."));
        var events = await CollectAsync(Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token));
        Assert.Single(await _conversations.GetSummariesAsync(cancellationToken: Token));
        Assert.DoesNotContain(events, evt => evt.GetType().Name == "SubagentStarted");
        Assert.Equal(AgentCallOutcome.Failed, Assert.Single(events.OfType<AgentEvent.ToolCallFinished>()).Outcome);
    }

    [Fact]
    public async Task Stop_before_the_child_provider_request_does_not_leave_a_streaming_placeholder()
    {
        var conversationId = await NewChatAsync();
        using var stopping = CancellationTokenSource.CreateLinkedTokenSource(Token);
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Inspect the project."}""")), Answer("This should not arrive."));
        var events = new List<AgentEvent>();
        await foreach (var evt in Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), stopping.Token))
        {
            events.Add(evt);
            if (evt.GetType().Name == "SubagentProgress")
            {
                stopping.Cancel();
            }
        }
        Assert.Single(provider.Requests);
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        var childId = payload.RootElement.GetProperty("conversationId").GetGuid();
        Assert.Equal("stopped", payload.RootElement.GetProperty("status").GetString());
        var child = (await _conversations.GetAsync(childId, Token))!;
        Assert.DoesNotContain(child.Messages, message => message.Status == MessageStatus.Streaming);
        Assert.Single(child.Messages, message => message.Status == MessageStatus.Cancelled);
        Assert.Single(events.OfType<AgentEvent.Cancelled>());
    }

    [Fact]
    public async Task A_child_has_a_twelve_step_budget_and_its_incomplete_result_is_visible_to_the_parent()
    {
        var conversationId = await NewChatAsync();
        var scripts = new List<AIStreamEvent[]> { Calls(Call("delegate_task", """{"task":"Inspect all files."}""")) };
        scripts.AddRange(Enumerable.Range(1, 11).Select(index => Calls(Call("read_thing", $"{{\"path\":\"file{index}.txt\"}}"))));
        scripts.Add(Answer("The remaining files still need inspection."));
        scripts.Add(Answer("The delegated task reached its budget."));
        var provider = Stepping(scripts.ToArray());
        var events = await CollectAsync(Service(provider, [DelegationTool(), new ProbeTool("read_thing")]).RunAsync(Ask(conversationId), Token));
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("incomplete", payload.RootElement.GetProperty("status").GetString());
        Assert.Equal(12, payload.RootElement.GetProperty("steps").GetInt32());
        Assert.False(result.ToolSucceeded);
        Assert.Equal(AIToolChoice.None, provider.Requests[12].ToolChoice);
        Assert.Single(events.OfType<AgentEvent.Completed>());
    }

    [Fact]
    public async Task A_child_provider_error_is_recorded_without_failing_the_parent()
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(
            Calls(Call("delegate_task", """{"task":"Inspect the project."}""")),
            [new AIStreamEvent.Error(AIErrorKind.RateLimited, "Provider rate limit reached.", null)],
            Answer("The child could not finish because of the rate limit."));
        var events = await CollectAsync(Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token));
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("error", payload.RootElement.GetProperty("status").GetString());
        Assert.Contains("rate limit", payload.RootElement.GetProperty("answer").GetString(), StringComparison.OrdinalIgnoreCase);
        Assert.False(result.ToolSucceeded);
        Assert.Empty(events.OfType<AgentEvent.Failed>());
        Assert.Single(events.OfType<AgentEvent.Completed>());
    }

    [Theory]
    [InlineData("SubagentStarted")]
    [InlineData("SubagentProgress")]
    public async Task Disposing_a_parent_stream_keeps_a_terminal_child_link(string stopAt)
    {
        var conversationId = await NewChatAsync();
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Inspect the project."}""")), Answer("This should not arrive."));
        var stream = Service(provider, [DelegationTool()]).RunAsync(Ask(conversationId), Token).GetAsyncEnumerator(Token);
        try
        {
            while (await stream.MoveNextAsync())
            {
                if (stream.Current.GetType().Name == stopAt)
                {
                    break;
                }
            }
        }
        finally
        {
            await stream.DisposeAsync();
        }
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("stopped", payload.RootElement.GetProperty("status").GetString());
        Assert.Equal(MessageStatus.Complete, result.Status);
        var childId = payload.RootElement.GetProperty("conversationId").GetGuid();
        Assert.DoesNotContain((await _conversations.GetAsync(childId, Token))!.Messages, message => message.Status == MessageStatus.Streaming);
    }

    [Fact]
    public async Task A_child_approval_pauses_the_parent_deadline_as_well_as_its_own()
    {
        var conversationId = await NewChatAsync();
        _settings.With<AgentSettings>(agent => agent.MaxDurationSeconds = 3);
        var clock = new ManualTimeProvider();
        var approval = new ScriptedApproval(before: () => { clock.Advance(TimeSpan.FromSeconds(40)); return Task.CompletedTask; });
        var provider = Stepping(
            Calls(Call("delegate_task", """{"task":"Update the widget."}""")),
            Calls(Call("write_thing")),
            Answer("Widget updated."),
            Answer("The delegated work is complete."));
        var events = await CollectAsync(Service(provider, [DelegationTool(), new ProbeTool("write_thing", AgentToolRisk.Write)],
            approval, timeProvider: clock).RunAsync(Ask(conversationId), Token));
        Assert.Equal(AgentStopReason.Answered, Assert.Single(events.OfType<AgentEvent.Completed>()).Reason);
        Assert.Empty(events.OfType<AgentEvent.Cancelled>());
        Assert.Single(approval.Asked);
    }

    [Fact]
    public async Task A_child_transcript_is_reserved_before_start_and_released_after_stream_disposal()
    {
        var conversationId = await NewChatAsync();
        var guard = new ChildConversationProbe();
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Inspect the project."}""")), Answer("Never reached."));
        var stream = Service(provider, [DelegationTool()], childGuard: guard).RunAsync(Ask(conversationId), Token).GetAsyncEnumerator(Token);
        try
        {
            while (await stream.MoveNextAsync())
            {
                if (stream.Current.GetType().Name == "SubagentStarted")
                {
                    Assert.Single(guard.Reserved);
                    Assert.Equal(0, guard.Released);
                    break;
                }
            }
        }
        finally
        {
            await stream.DisposeAsync();
        }
        Assert.Equal(1, guard.Released);
    }

    [Fact]
    public async Task A_conflicting_child_reservation_cannot_start_or_cancel_another_run()
    {
        var conversationId = await NewChatAsync();
        var guard = new ChildConversationProbe { Refuse = true };
        var provider = Stepping(Calls(Call("delegate_task", """{"task":"Inspect the project."}""")), Answer("The child could not start."));
        var events = await CollectAsync(Service(provider, [DelegationTool()], childGuard: guard).RunAsync(Ask(conversationId), Token));
        Assert.DoesNotContain(events, evt => evt.GetType().Name == "SubagentStarted");
        var childId = Assert.Single(guard.Reserved);
        Assert.Empty((await _conversations.GetAsync(childId, Token))!.Messages);
        var result = Assert.Single(await MessagesAsync(conversationId), message => message.Role == MessageRole.Tool);
        using var payload = JsonDocument.Parse(result.Content);
        Assert.Equal("error", payload.RootElement.GetProperty("status").GetString());
        Assert.False(result.ToolSucceeded);
    }

    private sealed class ChildConversationProbe : IAgentChildConversationGuard
    {
        public List<Guid> Reserved { get; } = [];
        public int Released { get; private set; }
        public bool Refuse { get; init; }
        public IDisposable? TryReserve(Guid conversationId)
        {
            Reserved.Add(conversationId);
            return Refuse ? null : new ProbeLease(() => Released++);
        }
        private sealed class ProbeLease(Action release) : IDisposable
        {
            public void Dispose() => release();
        }
    }

    [Fact]
    public async Task A_run_is_a_step_then_its_calls_then_another_step_then_an_answer()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("read_thing", """{"path":"a.txt"}""")),
            Answer("It says hello."));

        var events = await CollectAsync(
            Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        // The card in the transcript is built from this order: the step's own row exists before its
        // calls are mentioned, and every call is proposed before it is started.
        Assert.Collection(
            events,
            e => Assert.Equal(MessageRole.User, Assert.IsType<AgentEvent.UserMessageSaved>(e).Message.Role),
            e => Assert.Equal(1, Assert.IsType<AgentEvent.StepStarted>(e).Step),
            e => Assert.True(Assert.IsType<AgentEvent.StepCompleted>(e).CalledTools),
            e => Assert.Equal("read_thing", Assert.IsType<AgentEvent.ToolCallProposed>(e).Call.Name),
            e => Assert.Equal("read_thing", Assert.IsType<AgentEvent.ToolCallStarted>(e).Call.Name),
            e => Assert.Equal(AgentCallOutcome.Succeeded, Assert.IsType<AgentEvent.ToolCallFinished>(e).Outcome),
            e => Assert.Equal(2, Assert.IsType<AgentEvent.StepStarted>(e).Step),
            e => Assert.Equal("It says hello.", Assert.IsType<AgentEvent.ContentDelta>(e).Text),
            e => Assert.False(Assert.IsType<AgentEvent.StepCompleted>(e).CalledTools),
            e =>
            {
                var completed = Assert.IsType<AgentEvent.Completed>(e);
                Assert.Equal(AgentStopReason.Answered, completed.Reason);
                Assert.Equal(2, completed.Steps);
            });

        Assert.Equal(1, probe.Ran);
    }

    [Fact]
    public async Task The_call_and_its_answer_are_in_the_next_request()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool(
            "read_thing",
            behaviour: _ => AgentToolResult.Ok("namespace Widgets;"));

        var provider = Stepping(
            Calls(Call("read_thing", """{"path":"a.txt"}""", "call-7")),
            Answer("A namespace declaration."));

        await CollectAsync(Service(provider, [probe]).RunAsync(Ask(conversationId, "What is in a.txt?"), Token));

        // Read from the request rather than the database on purpose: this is the transcript as the
        // model receives it, which is the only form of it that affects the answer. An unanswered call
        // in this list, or an answer whose id does not match, is what makes a provider reject a turn.
        var replayed = provider.Requests[1].Messages;

        Assert.Collection(
            replayed,
            m => Assert.Equal("system", m.Role),
            m => Assert.Equal("What is in a.txt?", m.Content),
            m =>
            {
                Assert.Equal("assistant", m.Role);
                var call = Assert.Single(m.ToolCalls);
                Assert.Equal("call-7", call.Id);
                Assert.Equal("read_thing", call.Name);
            },
            m =>
            {
                Assert.Equal("tool", m.Role);
                Assert.Equal("call-7", m.ToolCallId);
                Assert.Equal("read_thing", m.Name);
                Assert.Equal("namespace Widgets;", m.Content);
            });
    }

    [Fact]
    public async Task A_read_is_never_put_to_the_user()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var approval = new ScriptedApproval();
        var provider = Stepping(Calls(Call("read_thing")), Answer("Done."));

        await CollectAsync(Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        // A dialog per file read would make the agent unusable, and there is nothing to undo.
        Assert.Empty(approval.Asked);
        Assert.Equal(1, probe.Ran);
    }

    [Fact]
    public async Task A_write_is_put_to_the_user_and_runs_when_they_say_yes()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval();
        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"a.txt","content":"hi"}""")),
            Answer("Written."));

        var events = await CollectAsync(
            Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        var asked = Assert.Single(approval.Asked);
        Assert.Equal("write_thing", asked.ToolName);
        Assert.Equal(AgentToolRisk.Write, asked.Risk);
        Assert.Equal("""{"path":"a.txt","content":"hi"}""", asked.ArgumentsJson);
        Assert.False(asked.IsRepeat);

        Assert.Equal(1, probe.Ran);
        Assert.Single(events.OfType<AgentEvent.ToolCallStarted>());
    }

    [Fact]
    public async Task A_refusal_is_answered_as_a_tool_result_and_the_run_carries_on()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval(_ => AgentApprovalDecision.Deny("Not that file."));
        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"a.txt"}""")),
            Answer("Understood - I have not changed it."));

        var events = await CollectAsync(
            Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        Assert.Equal(0, probe.Ran);
        Assert.Empty(events.OfType<AgentEvent.ToolCallStarted>());

        var finished = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>());
        Assert.Equal(AgentCallOutcome.Denied, finished.Outcome);

        // What the model is told matters more than what the UI shows: a refusal it reads as a failure
        // gets retried through another tool, which is the one behaviour the gate cannot allow.
        Assert.Contains("Not that file.", finished.Message.Content);
        Assert.Contains("Do not look for another way", finished.Message.Content);

        // A no ends the call, not the task. The next step still happens.
        var completed = Assert.IsType<AgentEvent.Completed>(events[^1]);
        Assert.Equal(AgentStopReason.Answered, completed.Reason);
        Assert.Equal(2, provider.Requests.Count);
    }

    [Fact]
    public async Task A_standing_yes_is_not_asked_again()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval(_ => AgentApprovalDecision.AllowForRun());
        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"a.txt"}""", "call-1")),
            Calls(Call("write_thing", """{"path":"b.txt"}""", "call-2")),
            Answer("Both written."));

        await CollectAsync(Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        Assert.Single(approval.Asked);
        Assert.Equal(2, probe.Ran);
    }

    [Fact]
    public async Task Running_a_program_is_asked_about_every_time_whatever_was_said_before()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("run_thing", AgentToolRisk.Execute);
        var approval = new ScriptedApproval(_ => AgentApprovalDecision.AllowForRun());
        var provider = Stepping(
            Calls(Call("run_thing", """{"command":"dotnet build"}""", "call-1")),
            Calls(Call("run_thing", """{"command":"dotnet test"}""", "call-2")),
            Answer("Both ran."));

        await CollectAsync(Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        // "Yes to everything" is a promise about edits, which can be read back and undone. It is not a
        // promise about running programs, and a standing yes must never be stretched into one.
        Assert.Equal(2, approval.Asked.Count);
        Assert.Equal(2, probe.Ran);
    }

    [Fact]
    public async Task Stop_while_the_question_is_open_means_the_call_never_happens()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);

        using var stop = new CancellationTokenSource();

        var approval = new ScriptedApproval(before: () =>
        {
            stop.Cancel();
            return Task.CompletedTask;
        });

        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"a.txt"}""")),
            Answer("Never reached."));

        var events = await CollectAsync(
            Service(provider, [probe], approval).RunAsync(Ask(conversationId), stop.Token));

        Assert.Equal(0, probe.Ran);
        Assert.Empty(events.OfType<AgentEvent.ToolCallStarted>());
        Assert.IsType<AgentEvent.Cancelled>(events[^1]);
        Assert.Single(provider.Requests);

        // No row for the call, which is what makes this safe to carry on from: a call with no answer
        // is dropped when the history is replayed, so the next turn never sees a half-finished edit.
        var messages = await MessagesAsync(conversationId);
        Assert.DoesNotContain(messages, m => m.Role == MessageRole.Tool);
    }

    [Fact]
    public async Task The_same_call_made_once_too_often_is_refused_instead_of_run()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("read_thing", """{"path":"a.txt"}""", "call-1")),
            Calls(Call("read_thing", """{"path":"a.txt"}""", "call-2")),
            Calls(Call("read_thing", """{"path":"a.txt"}""", "call-3")),
            Answer("It says hello."));

        var events = await CollectAsync(
            Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        // Read three times, run twice. The third is refused before the tool is touched, which is what
        // breaks the loop a model gets into when it fails to notice the answer it already has.
        Assert.Equal(2, probe.Ran);
        Assert.Equal(2, events.OfType<AgentEvent.ToolCallProposed>().Count());

        var refused = events.OfType<AgentEvent.ToolCallFinished>().Last();
        Assert.Equal(AgentCallOutcome.Failed, refused.Outcome);
        Assert.Equal("read_thing: repeated call refused", refused.Summary);
        Assert.Contains("already made 2 times", refused.Message.Content);
    }

    [Fact]
    public async Task Identical_writes_never_trip_the_repeat_limit()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"log.txt","content":"x"}""", "call-1")),
            Calls(Call("write_thing", """{"path":"log.txt","content":"x"}""", "call-2")),
            Calls(Call("write_thing", """{"path":"log.txt","content":"x"}""", "call-3")),
            Answer("Appended three times."));

        await CollectAsync(Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        // A repeated read is a model going in circles; a repeated write is a model doing the job
        // three times. The counts are forgotten after every successful change, so this is allowed.
        Assert.Equal(3, probe.Ran);
    }

    [Fact]
    public async Task The_last_permitted_step_withholds_the_tools_and_says_why()
    {
        var conversationId = await NewChatAsync();
        _settings.With<AgentSettings>(agent => agent.MaxSteps = 2);

        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("read_thing")),
            Answer("I read one file; the rest is undone."));

        var events = await CollectAsync(
            Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        Assert.Equal(2, provider.Requests.Count);
        Assert.Equal(AIToolChoice.Auto, provider.Requests[0].ToolChoice);
        Assert.Equal(AIToolChoice.None, provider.Requests[1].ToolChoice);

        // The definitions stay attached: a provider handed a history full of calls and no tool list
        // rejects the turn outright.
        Assert.NotEmpty(provider.Requests[1].Tools);

        var note = provider.Requests[1].Messages[^1];
        Assert.Equal("system", note.Role);
        Assert.Equal(AgentPrompt.LastStep, note.Content);

        // Answered would be a lie here: the model stopped because it ran out of steps, and the user
        // has to be able to tell that from a task that was actually finished.
        Assert.Equal(AgentStopReason.StepLimit, Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task A_model_that_cannot_call_tools_is_refused_before_anything_is_sent()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(Answer("Never reached."));

        // A catalogue that listed this model's parameters and left tools out of them. That is a
        // published no, which is the only kind the loop refuses on.
        var registry = new StubProviderRegistry(provider)
            .WithModel(Model(supportsTools: false, "max_tokens", "temperature"));

        var events = await CollectAsync(
            Service(provider, [probe], registry: registry).RunAsync(Ask(conversationId), Token));

        var failed = Assert.IsType<AgentEvent.Failed>(events[^1]);
        Assert.Equal(AIErrorKind.InvalidRequest, failed.Kind);
        Assert.Contains("cannot call tools", failed.UserMessage);

        // Refused up front, not discovered halfway: nothing was asked of the provider at all.
        Assert.Empty(provider.Requests);
    }

    [Fact]
    public async Task A_catalogue_that_says_nothing_about_tools_is_not_read_as_a_refusal()
    {
        // NVIDIA's /v1/models returns an id and an owner per model and no capability flags at all,
        // so every model it serves is cached with SupportsTools false. Refusing on that flag alone
        // meant agent mode failed on the user's entire provider - including Kimi K3 and MiniMax M3,
        // which call tools perfectly well - before a single request went out.
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("read_thing", """{"path":"a.txt"}""")),
            Answer("It says hello."));

        var registry = new StubProviderRegistry(provider).WithModel(Model(supportsTools: false));

        var events = await CollectAsync(
            Service(provider, [probe], registry: registry).RunAsync(Ask(conversationId), Token));

        Assert.Empty(events.OfType<AgentEvent.Failed>());

        // The tools were offered rather than quietly withheld, so the model could call one.
        Assert.NotEmpty(provider.Requests[0].Tools);
        Assert.Equal(AIToolChoice.Auto, provider.Requests[0].ToolChoice);
        Assert.Equal(1, probe.Ran);
        Assert.Equal(AgentStopReason.Answered, Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task A_call_naming_a_tool_that_does_not_exist_is_answered_without_being_proposed()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("delete_everything")),
            Answer("I used the wrong name."));

        var events = await CollectAsync(
            Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        // There is nothing to propose and nothing to approve, so the user is not shown a dialog about
        // a tool that does not exist. The model is told which ones do.
        Assert.Empty(events.OfType<AgentEvent.ToolCallProposed>());
        Assert.Empty(events.OfType<AgentEvent.ToolCallStarted>());

        var finished = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>());
        Assert.Equal(AgentCallOutcome.Failed, finished.Outcome);
        Assert.Contains("no tool called 'delete_everything'", finished.Message.Content);
        Assert.Contains("read_thing", finished.Message.Content);
    }

    [Fact]
    public async Task Malformed_arguments_are_answered_without_asking_or_running()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval();
        var provider = Stepping(
            Calls(Call("write_thing", """{"path": """)),
            Answer("I sent broken JSON."));

        var events = await CollectAsync(
            Service(provider, [probe], approval).RunAsync(Ask(conversationId), Token));

        // Nobody should be shown a dialog about a truncated JSON object, and the tool should not be
        // handed arguments it would only reject.
        Assert.Empty(approval.Asked);
        Assert.Empty(events.OfType<AgentEvent.ToolCallProposed>());
        Assert.Equal(0, probe.Ran);

        var finished = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>());
        Assert.Equal("write_thing: malformed arguments", finished.Summary);
    }

    [Fact]
    public async Task A_tool_that_throws_becomes_a_failed_result_and_the_run_carries_on()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool(
            "read_thing",
            behaviour: _ => throw new InvalidOperationException("The disk caught fire."));

        var provider = Stepping(
            Calls(Call("read_thing")),
            Answer("That tool is broken."));

        var events = await CollectAsync(
            Service(provider, [probe]).RunAsync(Ask(conversationId), Token));

        // A defect in one tool is not a reason to lose the task. The model is told the call failed and
        // gets to decide what to do about it, which is the same thing it would do for a missing file.
        var finished = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>());
        Assert.Equal(AgentCallOutcome.Failed, finished.Outcome);
        Assert.Equal(1, probe.Ran);
        Assert.Equal(AgentStopReason.Answered, Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task The_system_prompt_keeps_the_users_own_words_and_names_the_project_folder()
    {
        var conversationId = await NewChatAsync();
        _settings.With<ChatSettings>(chat => chat.SystemPrompt = "Answer in Russian.");

        var provider = Stepping(Answer("Готово."));

        await CollectAsync(
            Service(provider, [new ProbeTool("read_thing")]).RunAsync(Ask(conversationId), Token));

        var system = provider.LastRequest.Messages[0];
        Assert.Equal("system", system.Role);

        // The user's instruction comes first and the agent rules follow, rather than replacing it.
        // Someone who asked for Russian meant it during a task as well.
        Assert.StartsWith("Answer in Russian.", system.Content);
        Assert.Contains(_root, system.Content);
        Assert.Contains("Look before you change anything", system.Content);
    }

    [Fact]
    public async Task The_time_budget_stops_the_run_and_keeps_what_had_arrived()
    {
        var conversationId = await NewChatAsync();
        _settings.With<AgentSettings>(agent => agent.MaxDurationSeconds = 1);

        var provider = new ScriptedProvider(ProviderId, (_, ct) => Crawl(ct));

        var events = await CollectAsync(
            Service(provider, [new ProbeTool("read_thing")]).RunAsync(Ask(conversationId), Token));

        // Out of time is not a failure and not a cancellation: nothing went wrong and nobody pressed
        // Stop, so it ends as a completion whose reason says the clock ran out.
        var completed = Assert.IsType<AgentEvent.Completed>(events[^1]);
        Assert.Equal(AgentStopReason.TimeLimit, completed.Reason);

        var assistant = (await MessagesAsync(conversationId)).Last(m => m.Role == MessageRole.Assistant);
        Assert.Equal("Half an ", assistant.Content);

        // Cancelled rather than Complete, so the next turn does not replay half a sentence as if the
        // model had finished saying it.
        Assert.Equal(MessageStatus.Cancelled, assistant.Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Time_spent_waiting_for_an_answer_is_not_charged_to_the_budget(bool spendBudgetAfterApproval)
    {
        var conversationId = await NewChatAsync();

        // Advance the actual budget clock while approval is open. No wall-clock
        // margin or scheduling speed is part of the assertion.
        var clock = new ManualTimeProvider();
        _settings.With<AgentSettings>(agent => agent.MaxDurationSeconds = 2);

        var probe = new ProbeTool("write_thing", AgentToolRisk.Write, _ =>
        {
            if (spendBudgetAfterApproval) { clock.Advance(TimeSpan.FromSeconds(3)); }
            return AgentToolResult.Ok("Written.", "ok");
        });
        var approval = new ScriptedApproval(before: () =>
        {
            clock.Advance(TimeSpan.FromSeconds(40));
            return Task.CompletedTask;
        });

        var provider = Stepping(
            Calls(Call("write_thing", """{"path":"a.txt"}""")),
            Answer("Written."));

        var events = await CollectAsync(
            Service(provider, [probe], approval, timeProvider: clock).RunAsync(Ask(conversationId), Token));

        Assert.Equal(1, probe.Ran);
        Assert.Equal(spendBudgetAfterApproval ? AgentStopReason.TimeLimit : AgentStopReason.Answered,
            Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task Stop_between_steps_ends_the_run_without_another_request()
    {
        var conversationId = await NewChatAsync();
        var probe = new ProbeTool("read_thing");
        var provider = Stepping(
            Calls(Call("read_thing")),
            Answer("Never reached."));

        using var stop = new CancellationTokenSource();

        var events = new List<AgentEvent>();

        await foreach (var evt in Service(provider, [probe]).RunAsync(Ask(conversationId), stop.Token))
        {
            events.Add(evt);

            if (evt is AgentEvent.StepCompleted)
            {
                stop.Cancel();
            }
        }

        Assert.IsType<AgentEvent.Cancelled>(events[^1]);
        Assert.Single(provider.Requests);
        Assert.Equal(0, probe.Ran);
    }

    [Fact]
    public async Task A_planning_run_is_sent_the_reading_tools_and_the_planning_prompt()
    {
        // The mode arrives on the request and has to reach two places the model can see: the tool list
        // and the system prompt. AgentModeTests proves the policy and the prompt say the right things;
        // this proves the run actually asks them.
        var conversationId = await NewChatAsync();

        var provider = Stepping(Answer("Here is the plan."));

        await CollectAsync(
            Service(
                provider,
                [
                    new ProbeTool("read_thing"),
                    new ProbeTool("write_thing", AgentToolRisk.Write),
                    new ProbeTool("run_thing", AgentToolRisk.Execute),
                    new PlanningProbeTool(),
                ])
                .RunAsync(Ask(conversationId, mode: AgentMode.Plan), Token));

        var offered = provider.LastRequest.Tools.Select(definition => definition.Name).ToArray();

        Assert.Equal(["read_thing", "submit_plan_probe"], offered.Order().ToArray());

        var system = provider.LastRequest.Messages[0].Content;

        Assert.Contains("You are planning, not building", system, StringComparison.Ordinal);
        Assert.DoesNotContain("Look before you change anything", system, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_write_called_for_while_planning_is_refused_without_the_user_being_asked()
    {
        // The offer is a courtesy and the mode is the rule. A provider can return a call for a tool that
        // was never offered - a cached tool list, a model repeating an earlier turn - and a mode that
        // only shortened the list would carry it out.
        var conversationId = await NewChatAsync();

        var probe = new ProbeTool("write_thing", AgentToolRisk.Write);
        var approval = new ScriptedApproval();

        var provider = Stepping(
            // The second call is malformed on purpose: the refusal happens before the arguments are
            // read, so both are turned down in the same words.
            Calls(
                Call("write_thing", """{"path":"a.txt"}"""),
                Call("write_thing", "{not json", "call-2")),
            Answer("I did not change anything."));

        var events = await CollectAsync(
            Service(provider, [probe], approval)
                .RunAsync(Ask(conversationId, mode: AgentMode.Plan), Token));

        Assert.Equal(0, probe.Ran);

        // Never put to the user. Being asked to approve a write during a planning run would suggest
        // saying yes was an option.
        Assert.Empty(approval.Asked);

        var refusals = events.OfType<AgentEvent.ToolCallFinished>().ToArray();

        Assert.Equal(2, refusals.Length);
        Assert.All(refusals, refusal => Assert.Equal(AgentCallOutcome.Failed, refusal.Outcome));

        Assert.All(
            refusals,
            refusal => Assert.Contains(
                "not available while planning",
                refusal.Message.Content,
                StringComparison.Ordinal));

        // Refused, not fatal: the run carries on and the model gets to finish the plan.
        Assert.Equal(AgentStopReason.Answered, Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task Recording_a_plan_during_a_build_is_refused_and_the_build_carries_on()
    {
        // The opposite mistake, which a model makes for a better reason: it has been told to say what it
        // is doing, and a plan tool looks like the place to say it. The refusal points it at the file
        // tools rather than ending the run.
        var conversationId = await NewChatAsync();

        var plan = new PlanningProbeTool();

        var provider = Stepping(
            Calls(Call("submit_plan_probe", """{"title":"Do it"}""")),
            Answer("Renamed it."));

        var events = await CollectAsync(
            Service(provider, [new ProbeTool("read_thing"), plan]).RunAsync(Ask(conversationId), Token));

        Assert.Equal(0, plan.Ran);

        var refusal = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>());

        Assert.Equal(AgentCallOutcome.Failed, refusal.Outcome);
        Assert.Contains("belongs to the planning modes", refusal.Message.Content, StringComparison.Ordinal);

        Assert.Equal(AgentStopReason.Answered, Assert.IsType<AgentEvent.Completed>(events[^1]).Reason);
    }

    [Fact]
    public async Task A_tool_named_that_this_mode_does_not_have_is_told_what_it_does_have()
    {
        // The unknown-tool reply lists the tools, and the list has to be the one this mode was offered.
        // Naming the write tools to a planning run would read as an invitation to try again.
        var conversationId = await NewChatAsync();

        var provider = Stepping(
            Calls(Call("fly_to_the_moon")),
            Answer("No such thing."));

        var events = await CollectAsync(
            Service(
                provider,
                [new ProbeTool("read_thing"), new ProbeTool("write_thing", AgentToolRisk.Write)])
                .RunAsync(Ask(conversationId, mode: AgentMode.Plan), Token));

        var reply = Assert.Single(events.OfType<AgentEvent.ToolCallFinished>()).Message.Content;

        Assert.Contains("read_thing", reply, StringComparison.Ordinal);
        Assert.DoesNotContain("write_thing", reply, StringComparison.Ordinal);
    }

    #region Harness

    private async Task<Guid> NewChatAsync() =>
        (await _conversations.CreateAsync("Chat", cancellationToken: Token)).Id;

    /// <summary>
    /// The real loop over the real store, with the provider, the tools and the gate scripted.
    /// </summary>
    /// <remarks>
    /// The default gate allows everything, because most tests are about something other than the
    /// approval rules and a gate that refused by default would make each of them assert twice.
    /// Compaction refuses by default for the same reason: a step is built from the transcript the
    /// test arranged, not from a summary of it.
    /// </remarks>
    private AgentService Service(
        IAIProvider provider,
        IEnumerable<IAgentTool>? tools = null,
        IAgentApproval? approval = null,
        IProviderRegistry? registry = null,
        ICompactionService? compaction = null,
        TimeProvider? timeProvider = null,
        IAgentChildConversationGuard? childGuard = null) =>
        new(_conversations,
            registry ?? new StubProviderRegistry(provider).WithModel(Model()),
            new ContextBuilder(
                _conversations,
                new GraphContextSource(new StubGraphService()),
                NullLogger<ContextBuilder>.Instance),
            compaction ?? new StubCompactionService(),
            _settings,
            new AgentToolRegistry(tools ?? []),
            approval ?? new ScriptedApproval(),
            _workspace,
            NullLogger<AgentService>.Instance, timeProvider, childGuard);

    /// <summary>
    /// A model that can call tools, which is the only capability the loop insists on.
    /// </summary>
    /// <remarks>
    /// The parameter list is what separates a model that cannot call tools from a catalogue that
    /// never said either way: left empty, <paramref name="supportsTools"/> being false means only
    /// that nobody claimed it.
    /// </remarks>
    private static ModelInfo Model(bool supportsTools = true, params string[] supportedParameters) =>
        new()
        {
            ProviderId = ProviderId,
            ProviderName = ProviderId,
            ModelId = ModelId,
            Name = ModelId,
            SupportsStreaming = true,
            SupportsTools = supportsTools,
            SupportedParameters = supportedParameters,
        };

    /// <summary>
    /// What the user sent, in the mode they sent it from.
    /// </summary>
    /// <remarks>
    /// The mode defaults to Build so that every test written before there were modes still describes the
    /// run it was written about.
    /// </remarks>
    private static AgentRunRequest Ask(
        Guid conversationId,
        string content = "Rename the widget.",
        AgentMode mode = AgentMode.Build) =>
        new()
        {
            ConversationId = conversationId,
            Content = content,
            ProviderId = ProviderId,
            ModelId = ModelId,
            Mode = mode,
        };

    private async Task<IReadOnlyList<MessageDto>> MessagesAsync(Guid conversationId) =>
        (await _conversations.GetAsync(conversationId, Token))!.Messages;

    private static async Task<List<AgentEvent>> CollectAsync(IAsyncEnumerable<AgentEvent> events)
    {
        var collected = new List<AgentEvent>();

        await foreach (var evt in events)
        {
            collected.Add(evt);
        }

        return collected;
    }

    /// <summary>
    /// A provider that answers each successive step from its own script.
    /// </summary>
    /// <remarks>
    /// One script per step is what makes a loop testable at all: the interesting cases are all about
    /// what the second request contains, given what the first one produced. Asking for a step the
    /// script does not have throws rather than repeating the last one, so a loop that fails to stop
    /// fails the test instead of hanging it.
    /// </remarks>
    private static ScriptedProvider Stepping(params AIStreamEvent[][] steps)
    {
        var next = 0;

        return new ScriptedProvider(ProviderId, (_, ct) =>
        {
            var step = next++;

            return step < steps.Length
                ? Replay(steps[step], ct)
                : throw new InvalidOperationException(
                    $"The provider was asked for step {step + 1}, but the script has {steps.Length}.");
        });
    }

    private static AIStreamEvent[] Answer(string text) =>
        [new AIStreamEvent.ContentDelta(text), new AIStreamEvent.Completed("stop")];

    private static AIStreamEvent[] Calls(params AIToolCall[] calls) =>
        [new AIStreamEvent.ToolCalls(calls), new AIStreamEvent.Completed("tool_calls")];

    private static AIToolCall Call(string name, string argumentsJson = "{}", string id = "call-1") =>
        new(id, name, argumentsJson);

    private static async IAsyncEnumerable<AIStreamEvent> Replay(
        AIStreamEvent[] events,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        foreach (var evt in events)
        {
            // Observed between events, as a real provider does at every network read. This is what
            // makes the cancellation and deadline tests deterministic rather than lucky.
            cancellationToken.ThrowIfCancellationRequested();
            await Task.Yield();
            yield return evt;
        }
    }

    /// <summary>A stream that produces a few words and then takes longer than any budget allows.</summary>
    private static async IAsyncEnumerable<AIStreamEvent> Crawl(
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        yield return new AIStreamEvent.ContentDelta("Half an ");
        await Task.Delay(TimeSpan.FromSeconds(30), cancellationToken).ConfigureAwait(false);
        yield return new AIStreamEvent.ContentDelta("answer.");
        yield return new AIStreamEvent.Completed("stop");
    }

    #endregion

    /// <summary>
    /// A tool that records what it was asked to do and answers however the test says.
    /// </summary>
    private class ProbeTool : IAgentTool
    {
        private readonly Func<AgentToolArguments, AgentToolResult> _behaviour;

        public ProbeTool(
            string name,
            AgentToolRisk risk = AgentToolRisk.Read,
            Func<AgentToolArguments, AgentToolResult>? behaviour = null)
        {
            Name = name;
            Risk = risk;
            _behaviour = behaviour ?? (_ => AgentToolResult.Ok($"{name} did it.", $"{name}: ok"));
        }

        public string Name { get; }

        public string Description => $"A {Risk} tool that exists to be called by a test.";

        public string ParametersJsonSchema =>
            """{"type":"object","properties":{"path":{"type":"string"}}}""";

        public AgentToolRisk Risk { get; }

        /// <summary>Every set of arguments the tool was handed, in order.</summary>
        public List<AgentToolArguments> Calls { get; } = [];

        public int Ran => Calls.Count;

        public Task<AgentToolResult> ExecuteAsync(
            AgentToolArguments arguments,
            CancellationToken cancellationToken = default)
        {
            Calls.Add(arguments);
            return Task.FromResult(_behaviour(arguments));
        }
    }

    /// <summary>
    /// A probe that belongs to the planning modes, the way <c>submit_plan</c> does.
    /// </summary>
    /// <remarks>
    /// The real tool would drag its sink and its whole plan schema in with it, and neither has anything
    /// to do with what the loop does about a mode.
    /// </remarks>
    private sealed class PlanningProbeTool : ProbeTool, IAgentPlanningTool
    {
        public PlanningProbeTool()
            : base("submit_plan_probe")
        {
        }
    }

    /// <summary>
    /// A gate that records what it was asked and answers however the test says.
    /// </summary>
    /// <remarks>
    /// The <c>before</c> hook is what makes the awkward cases reachable: a user who presses Stop with
    /// the dialog open, and one who takes longer to read a diff than the run's whole time budget.
    /// </remarks>
    private sealed class ScriptedApproval : IAgentApproval
    {
        private readonly Func<AgentApprovalRequest, AgentApprovalDecision> _answer;
        private readonly Func<Task>? _before;

        public ScriptedApproval(
            Func<AgentApprovalRequest, AgentApprovalDecision>? answer = null,
            Func<Task>? before = null)
        {
            _answer = answer ?? (_ => AgentApprovalDecision.Allow());
            _before = before;
        }

        /// <summary>Every question put to the user, in order.</summary>
        public List<AgentApprovalRequest> Asked { get; } = [];

        public async Task<AgentApprovalDecision> RequestAsync(
            AgentApprovalRequest request,
            CancellationToken cancellationToken = default)
        {
            Asked.Add(request);

            if (_before is not null)
            {
                await _before().ConfigureAwait(false);
            }

            // A real dialog closes when Stop is pressed, so this one does too.
            cancellationToken.ThrowIfCancellationRequested();

            return _answer(request);
        }
    }
}

using System.Net;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using AIClient.Application.DTOs;
using AIClient.Application.Interfaces;
using AIClient.Infrastructure;
using AIClient.Server;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace AIClient.Tests;

public sealed class ReasoningHttpTests
{
    [Theory]
    [InlineData("/api/chat/send")]
    [InlineData("/api/chat/regenerate")]
    [InlineData("/api/agent/run")]
    public async Task Invalid_policy_is_rejected_before_a_run_is_registered(string route)
    {
        await using var host = await CreateApiAsync();
        var runId = Guid.NewGuid();
        using var response = await host.Client.PostAsJsonAsync(route, new
        {
            runId, conversationId = Guid.NewGuid(), assistantMessageId = Guid.NewGuid(),
            content = "Inspect this request.", providerId = "test", modelId = "test/model", mode = "Build",
            reasoningLevel = "999",
        });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Reasoning level", await response.Content.ReadAsStringAsync());
        Assert.False(host.Runs.TryGet(runId, out _));
        Assert.Null(host.Requests.Policy);
    }

    [Theory]
    [InlineData("/api/chat/send")]
    [InlineData("/api/chat/regenerate")]
    [InlineData("/api/agent/run")]
    public async Task Valid_policy_is_forwarded_to_the_application_request(string route)
    {
        await using var host = await CreateApiAsync();
        using var response = await host.Client.PostAsJsonAsync(route, new
        {
            runId = Guid.NewGuid(), conversationId = Guid.NewGuid(), assistantMessageId = Guid.NewGuid(),
            content = "Inspect this request.", providerId = "test", modelId = "test/model", mode = "Build",
            reasoningLevel = "high",
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await response.Content.ReadAsStringAsync();
        Assert.Equal(ReasoningLevel.High, host.Requests.Policy);
    }

    private static async Task<ApiHost> CreateApiAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddInfrastructure(builder.Configuration);
        var runs = new RunRegistry();
        var requests = new CapturedRequests();
        builder.Services.AddSingleton(runs);
        builder.Services.AddSingleton<GraphPersistence>();
        builder.Services.AddSingleton<IChatService>(requests);
        builder.Services.AddSingleton<IAgentService>(requests);
        builder.Services.AddSingleton(new SidecarToken("reasoning-contract-tests"));
        builder.Services.AddAuthentication(SidecarTokenHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, SidecarTokenHandler>(SidecarTokenHandler.SchemeName, _ => { });
        SidecarAuthorization.Configure(builder.Services);
        var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        RunEndpoints.Map(app);
        await app.StartAsync();
        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        var client = new HttpClient { BaseAddress = new Uri(address) };
        client.DefaultRequestHeaders.Authorization = new("Bearer", "reasoning-contract-tests");
        return new ApiHost(app, client, runs, requests);
    }

    private sealed record ApiHost(WebApplication App, HttpClient Client, RunRegistry Runs, CapturedRequests Requests) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync() { Client.Dispose(); await App.DisposeAsync(); }
    }

    private sealed class CapturedRequests : IChatService, IAgentService
    {
        public ReasoningLevel? Policy { get; private set; }
        public async IAsyncEnumerable<ChatTurnEvent> SendMessageAsync(SendMessageRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Policy = request.ReasoningLevel;
            await Task.Yield();
            yield break;
        }
        public async IAsyncEnumerable<ChatTurnEvent> RegenerateAsync(RegenerateRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Policy = request.ReasoningLevel;
            await Task.Yield();
            yield break;
        }
        public async IAsyncEnumerable<AgentEvent> RunAsync(AgentRunRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Policy = request.ReasoningLevel;
            await Task.Yield();
            yield break;
        }
    }
}

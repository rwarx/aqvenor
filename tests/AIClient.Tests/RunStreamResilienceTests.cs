using System.Reflection;
using AIClient.Server;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace AIClient.Tests;

public sealed class RunStreamResilienceTests
{
    [Fact]
    public async Task A_closed_response_does_not_throw_while_reporting_a_run_failure()
    {
        using var services = new ServiceCollection().AddLogging().BuildServiceProvider();
        var context = new DefaultHttpContext { RequestServices = services };
        context.Response.Body = new ClosedResponse();
        var method = typeof(RunEndpoints).GetMethod("StreamAsync", BindingFlags.Static | BindingFlags.NonPublic)!;
        Func<Func<object, Task>, Task> produce = _ => Task.FromException(new InvalidOperationException("Provider failed."));
        var task = Assert.IsAssignableFrom<Task>(method.Invoke(null, [context.Response, produce, CancellationToken.None]));
        await task;
    }

    private sealed class ClosedResponse : Stream
    {
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => 0;
        public override long Position { get => 0; set => throw new NotSupportedException(); }
        public override void Flush() => throw new IOException("The response is closed.");
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new IOException("The response is closed.");
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default) =>
            ValueTask.FromException(new IOException("The response is closed."));
    }
}

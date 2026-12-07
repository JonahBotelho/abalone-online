namespace Abalone.Api.DevPassAndPlay;

public sealed class DevGameException(int statusCode, string code, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
    public string Code { get; } = code;
}

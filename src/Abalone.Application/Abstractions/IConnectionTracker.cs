namespace Abalone.Application.Abstractions;

public interface IConnectionTracker
{
    void AddConnection(Guid playerId, string connectionId);

    /// <summary>Returns true when the removed connection was the player's last connection.</summary>
    bool RemoveConnection(string connectionId, out Guid playerId, out IReadOnlyCollection<string> roomCodes);

    void JoinRoom(string connectionId, string roomCode);
    void LeaveRoom(string connectionId, string roomCode);
    bool IsPlayerConnected(Guid playerId);
}

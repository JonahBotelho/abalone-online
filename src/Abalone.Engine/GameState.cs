using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Engine;

public sealed class GameState
{
    private readonly Dictionary<string, int> repetitions = new(StringComparer.Ordinal);

    public GameState(BoardState board, GameRulesOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(board);
        if (options?.MoveLimit is < 0)
            throw new ArgumentOutOfRangeException(nameof(options), "The move limit cannot be negative.");

        Board = board;
        Options = options ?? new GameRulesOptions();
        repetitions.Add(board.GetPositionKey(), 1);
        Outcome = GameRules.Evaluate(board, Options, 1);
    }

    public BoardState Board { get; private set; }
    public GameRulesOptions Options { get; }
    public GameOutcome Outcome { get; private set; }

    public ApplyResult ApplyMove(string notation)
    {
        EnsureInProgress();
        var result = MoveApplier.ApplyNotation(Board, notation);
        var key = result.Board.GetPositionKey();
        var occurrences = repetitions.GetValueOrDefault(key) + 1;

        Board = result.Board;
        repetitions[key] = occurrences;
        Outcome = GameRules.Evaluate(Board, Options, occurrences);
        return result;
    }

    public BoardState PassTurn()
    {
        EnsureInProgress();
        var next = Board.PassTurn();
        var key = next.GetPositionKey();
        var occurrences = repetitions.GetValueOrDefault(key) + 1;

        Board = next;
        repetitions[key] = occurrences;
        Outcome = GameRules.Evaluate(Board, Options, occurrences);
        return next;
    }

    public GameOutcome Resign(PlayerColor player)
    {
        EnsureInProgress();
        return Outcome = GameRules.Win(player.Opponent(), GameEndReason.Resignation);
    }

    public GameOutcome AgreeDraw()
    {
        EnsureInProgress();
        return Outcome = new GameOutcome(GameStatus.Draw, GameEndReason.DrawAgreed);
    }

    public GameOutcome ApplyTimeout(PlayerColor player)
    {
        EnsureInProgress();
        return Outcome = GameRules.Win(player.Opponent(), GameEndReason.Timeout);
    }

    public GameOutcome ApplyAbandonment(PlayerColor? player = null)
    {
        EnsureInProgress();
        return Outcome = player.HasValue
            ? GameRules.Win(player.Value.Opponent(), GameEndReason.Abandoned)
            : new GameOutcome(GameStatus.Draw, GameEndReason.Abandoned);
    }

    private void EnsureInProgress()
    {
        if (Outcome.Status != GameStatus.InProgress)
            throw new InvalidOperationException("The game has already ended.");
    }
}

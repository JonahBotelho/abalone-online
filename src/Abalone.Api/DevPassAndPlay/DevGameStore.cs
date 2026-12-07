using System.Collections.Concurrent;
using System.Text.Json;
using Abalone.Api.Contracts;
using Abalone.Engine;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Api.DevPassAndPlay;

public sealed class DevGameStore(TimeProvider timeProvider)
{
    private readonly ConcurrentDictionary<Guid, DevMatch> games = new();

    public OpeningPreviewDto GetOpeningPreview(string boardType)
    {
        var type = ParseBoardType(boardType);
        return new OpeningPreviewDto(ToToken(type), ToBoardDto(Openings.CreateBoard(type)));
    }

    public GameSnapshotDto CreateGame(CreateDevGameRequest req)
    {
        var type = ParseBoardType(req.BoardType);
        if (req.TimePerPlayerSeconds is <= 0)
            throw BadRequest("invalid_time_per_player", "Time per player must be positive or null.");
        if (req.IncrementSeconds is < 0)
            throw BadRequest("invalid_increment", "Increment cannot be negative.");
        if (req.MoveLimit is <= 0)
            throw BadRequest("invalid_move_limit", "Move limit must be positive or null.");
        if (req.MoveTimeSeconds is <= 0)
            throw BadRequest("invalid_move_time", "Move time must be positive or null.");

        var rules = new GameRulesOptions(req.MoveLimit, req.EnableThreefoldRepetition);
        var match = new DevMatch(new GameState(Openings.CreateBoard(type), rules), type,
            req.TimePerPlayerSeconds, req.IncrementSeconds ?? 0, req.MoveTimeSeconds, timeProvider.GetUtcNow());
        var snapshot = ToSnapshot(match);
        if (!games.TryAdd(match.Id, match))
            throw new InvalidOperationException("The generated game ID already exists.");
        return snapshot;
    }

    public Task<GameSnapshotDto> GetGameAsync(Guid gameId, CancellationToken ct) =>
        WithMatchAsync(gameId, ct, (match, now) =>
        {
            TrySettleClockExpiry(match, now);
            return ToSnapshot(match);
        });

    public Task<GameSnapshotDto> SubmitMoveAsync(Guid gameId, SubmitMoveRequest req, CancellationToken ct) =>
        WithMatchAsync(gameId, ct, (match, now) =>
        {
            if (TrySettleClockExpiry(match, now))
                return ToSnapshot(match);

            var elapsedSeconds = match.ElapsedSeconds(now);
            EnsureInProgress(match);
            if (req.ExpectedTurnNumber != match.Game.Board.TurnNumber)
                throw new DevGameException(StatusCodes.Status409Conflict, "turn_mismatch",
                    "The expected turn number does not match the current turn.");

            var movingPlayer = match.Game.Board.SideToMove;
            ApplyResult result;
            try
            {
                result = match.Game.ApplyMove(req.Notation);
            }
            catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
            {
                throw BadRequest("illegal_move", "The notation does not identify a legal move on this board.");
            }

            var increment = match.Game.Outcome.Status == GameStatus.InProgress ? match.IncrementSeconds : 0;
            match.SettleClock(movingPlayer, elapsedSeconds, increment);
            match.Moves.Add(new MoveRecordDto(result.Board.TurnNumber, ToToken(movingPlayer),
                result.Move.Notation, ToToken(result.Move.Kind), Math.Round(elapsedSeconds, 3)));
            match.TurnStartedAtUtc = now;
            return ToSnapshot(match);
        });

    public Task<GameSnapshotDto> ResignAsync(Guid gameId, string? player, CancellationToken ct) =>
        FinishGameAsync(gameId, ct, game => game.Resign(player is null
            ? game.Board.SideToMove
            : ParsePlayer(player)));

    public Task<GameSnapshotDto> AgreeDrawAsync(Guid gameId, CancellationToken ct) =>
        FinishGameAsync(gameId, ct, game => game.AgreeDraw());

    private Task<GameSnapshotDto> FinishGameAsync(Guid gameId, CancellationToken ct, Action<GameState> finish) =>
        WithMatchAsync(gameId, ct, (match, now) =>
        {
            TrySettleClockExpiry(match, now);
            EnsureInProgress(match);
            var elapsedSeconds = match.ElapsedSeconds(now);
            finish(match.Game);
            match.SettleClock(match.Game.Board.SideToMove, elapsedSeconds);
            return ToSnapshot(match);
        });

    private async Task<GameSnapshotDto> WithMatchAsync(Guid gameId, CancellationToken ct,
        Func<DevMatch, DateTimeOffset, GameSnapshotDto> operation)
    {
        if (!games.TryGetValue(gameId, out var match))
            throw new DevGameException(StatusCodes.Status404NotFound, "game_not_found", "The game was not found.");

        await match.Gate.WaitAsync(ct);
        try
        {
            return operation(match, timeProvider.GetUtcNow());
        }
        finally
        {
            match.Gate.Release();
        }
    }

    private static bool TrySettleClockExpiry(DevMatch match, DateTimeOffset now)
    {
        if (match.Game.Outcome.Status != GameStatus.InProgress)
            return false;

        var elapsedSeconds = match.ElapsedSeconds(now);
        var player = match.Game.Board.SideToMove;
        if (match.RemainingSeconds(player) is double remaining && elapsedSeconds >= remaining)
        {
            match.Game.ApplyTimeout(player);
            match.SettleClock(player, elapsedSeconds);
            return true;
        }

        if (match.MoveTimeSeconds is int moveLimit && elapsedSeconds >= moveLimit)
        {
            match.Game.PassTurn();
            match.SettleClock(player, elapsedSeconds);
            match.Moves.Add(new MoveRecordDto(match.Game.Board.TurnNumber, ToToken(player),
                "PASS", "pass", Math.Round(elapsedSeconds, 3)));
            match.TurnStartedAtUtc = now;
            return true;
        }

        return false;
    }

    private static void EnsureInProgress(DevMatch match)
    {
        if (match.Game.Outcome.Status != GameStatus.InProgress)
            throw new DevGameException(StatusCodes.Status409Conflict, "game_ended", "The game has already ended.");
    }

    private static BoardType ParseBoardType(string? boardType) => boardType?.ToLowerInvariant() switch
    {
        "standard" => BoardType.Standard,
        "belgian_daisy" or "belgiandaisy" => BoardType.BelgianDaisy,
        "german_daisy" or "germandaisy" => BoardType.GermanDaisy,
        _ => throw BadRequest("invalid_board_type", "Board type must be standard, belgian_daisy, or german_daisy.")
    };

    private static PlayerColor ParsePlayer(string player) => player.ToLowerInvariant() switch
    {
        "black" => PlayerColor.Black,
        "white" => PlayerColor.White,
        _ => throw BadRequest("invalid_player", "Player must be black or white.")
    };

    private static DevGameException BadRequest(string code, string message) =>
        new(StatusCodes.Status400BadRequest, code, message);

    private static GameSnapshotDto ToSnapshot(DevMatch match)
    {
        var game = match.Game;
        var inProgress = game.Outcome.Status == GameStatus.InProgress;
        LegalMoveDto[] legalMoves = inProgress
            ? MoveGenerator.GenerateLegalMoves(game.Board).Select(ToLegalMoveDto).ToArray()
            : [];
        var winner = game.Outcome.Status switch
        {
            GameStatus.BlackWon => ToToken(PlayerColor.Black),
            GameStatus.WhiteWon => ToToken(PlayerColor.White),
            _ => null
        };
        var activeTurnStartedAtUtc = inProgress && (match.TimePerPlayerSeconds.HasValue || match.MoveTimeSeconds.HasValue)
            ? (DateTimeOffset?)match.TurnStartedAtUtc
            : null;

        return new GameSnapshotDto(match.Id, ToToken(match.BoardType), ToBoardDto(game.Board), legalMoves,
            match.Moves.ToArray(), new GameStatusDto(ToToken(game.Outcome.Status), ToToken(game.Outcome.Reason), winner),
            new ClockStateDto(match.TimePerPlayerSeconds, match.IncrementSeconds,
                match.BlackRemainingSeconds, match.WhiteRemainingSeconds, activeTurnStartedAtUtc, match.MoveTimeSeconds),
            new RulesDto(game.Options.MoveLimit, game.Options.EnableThreefoldRepetition));
    }

    private static BoardDto ToBoardDto(BoardState board) => new(
        board.GetMarbles().ToDictionary(entry => entry.Key.ToNotation(), entry => ToToken(entry.Value)),
        ToToken(board.SideToMove), board.BlackCaptured, board.WhiteCaptured, board.TurnNumber);

    private static LegalMoveDto ToLegalMoveDto(Move move) => new(
        move.Notation, move.Marbles.Select(cell => cell.ToNotation()).ToArray(), move.Direction.ToToken(),
        move.Targets.Select(cell => cell.ToNotation()).ToArray(), ToToken(move.Kind),
        move.PushedMarbles.Select(cell => cell.ToNotation()).ToArray(), move.EjectedMarble?.ToNotation());

    private static string ToToken<TEnum>(TEnum value) where TEnum : struct, Enum =>
        JsonNamingPolicy.SnakeCaseLower.ConvertName(value.ToString());

    private sealed class DevMatch(GameState game, BoardType boardType, int? timePerPlayerSeconds,
        int incrementSeconds, int? moveTimeSeconds, DateTimeOffset turnStartedAtUtc)
    {
        public Guid Id { get; } = Guid.NewGuid();
        public SemaphoreSlim Gate { get; } = new(1, 1);
        public GameState Game { get; } = game;
        public BoardType BoardType { get; } = boardType;
        public List<MoveRecordDto> Moves { get; } = [];
        public int? TimePerPlayerSeconds { get; } = timePerPlayerSeconds;
        public int IncrementSeconds { get; } = incrementSeconds;
        public int? MoveTimeSeconds { get; } = moveTimeSeconds;
        // Remaining time is stored at turn boundaries so reads never charge a turn twice.
        public double? BlackRemainingSeconds { get; private set; } = timePerPlayerSeconds;
        public double? WhiteRemainingSeconds { get; private set; } = timePerPlayerSeconds;
        public DateTimeOffset TurnStartedAtUtc { get; set; } = turnStartedAtUtc;

        public double ElapsedSeconds(DateTimeOffset now) => Math.Max(0, (now - TurnStartedAtUtc).TotalSeconds);

        public double? RemainingSeconds(PlayerColor player) =>
            player == PlayerColor.Black ? BlackRemainingSeconds : WhiteRemainingSeconds;

        public void SettleClock(PlayerColor player, double elapsedSeconds, int incrementSeconds = 0)
        {
            if (RemainingSeconds(player) is not double remaining)
                return;

            var updated = Math.Max(0, remaining - elapsedSeconds) + incrementSeconds;
            if (player == PlayerColor.Black)
                BlackRemainingSeconds = updated;
            else
                WhiteRemainingSeconds = updated;
        }
    }
}

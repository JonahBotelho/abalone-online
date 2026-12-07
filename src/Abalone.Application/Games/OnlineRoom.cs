using System.Text.Json;
using Abalone.Application.Contracts;
using Abalone.Engine;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Application.Games;

internal enum RoomPhase { Waiting, Playing, Finished, Cancelled }

internal sealed class OnlineRoom(string code, Guid hostPlayerId, BoardType boardType, CreateRoomRequest request)
{
    private readonly List<MoveRecordDto> moves = [];
    private readonly Queue<RoomEventDto> events = new();
    private double? blackRemainingSeconds = request.TimePerPlayerSeconds;
    private double? whiteRemainingSeconds = request.TimePerPlayerSeconds;

    public string Code { get; } = code;
    public Guid HostPlayerId { get; } = hostPlayerId;
    public SemaphoreSlim Gate { get; } = new(1, 1);
    public Guid GameId { get; private set; } = Guid.NewGuid();
    public RoomPhase Phase { get; set; }
    public GameState Game { get; private set; } = new(Openings.CreateBoard(boardType), new(request.MoveLimit));
    public RoomSeatDto? BlackSeat { get; private set; }
    public RoomSeatDto? WhiteSeat { get; private set; }
    public DrawOfferDto? PendingDrawOffer { get; set; }
    public HashSet<Guid> RematchReadyPlayerIds { get; } = [];
    public DateTimeOffset TurnStartedAtUtc { get; set; }
    public DateTimeOffset LastUpdatedAtUtc { get; set; }
    public volatile RoomSummaryDto? Summary;

    public int IncrementSeconds => request.IncrementSeconds ?? 0;
    public int? MoveTimeSeconds => request.MoveTimeSeconds;
    public bool IsPlaying => Phase == RoomPhase.Playing && Game.Outcome.Status == GameStatus.InProgress;

    public RoomSeatDto? FindSeat(Guid playerId)
    {
        if (BlackSeat?.PlayerId == playerId)
            return BlackSeat;

        return WhiteSeat?.PlayerId == playerId ? WhiteSeat : null;
    }

    public void SetSeat(RoomSeatDto seat)
    {
        if (seat.Color == "black")
            BlackSeat = seat;
        else
            WhiteSeat = seat;
    }

    public void RecordTurn(PlayerColor player, string notation, string kind, double elapsedSeconds, DateTimeOffset now)
    {
        moves.Add(new MoveRecordDto(Game.Board.TurnNumber, ToToken(player), notation, kind,
            Math.Round(elapsedSeconds, 3)));
        PendingDrawOffer = null;
        TurnStartedAtUtc = now;
        if (Game.Outcome.Status != GameStatus.InProgress)
            Finish();
    }

    public void Finish()
    {
        Phase = RoomPhase.Finished;
        PendingDrawOffer = null;
    }

    public void StartRematch(DateTimeOffset now)
    {
        (BlackSeat, WhiteSeat) = (WhiteSeat! with { Color = "black" }, BlackSeat! with { Color = "white" });
        GameId = Guid.NewGuid();
        Game = new GameState(Openings.CreateBoard(boardType), Game.Options);
        blackRemainingSeconds = request.TimePerPlayerSeconds;
        whiteRemainingSeconds = request.TimePerPlayerSeconds;
        moves.Clear();
        PendingDrawOffer = null;
        RematchReadyPlayerIds.Clear();
        Phase = RoomPhase.Playing;
        TurnStartedAtUtc = now;
    }

    public void AddEvent(string message, DateTimeOffset now, int maxEvents)
    {
        events.Enqueue(new RoomEventDto(Guid.NewGuid().ToString("N"), message, now));
        if (events.Count > maxEvents)
            events.Dequeue();
    }

    public double ElapsedSeconds(DateTimeOffset now) => Math.Max(0, (now - TurnStartedAtUtc).TotalSeconds);

    public double? RemainingSeconds(PlayerColor player) =>
        player == PlayerColor.Black ? blackRemainingSeconds : whiteRemainingSeconds;

    // Store remaining time at turn boundaries so snapshots never charge a turn twice.
    public void ChargeClock(PlayerColor player, double elapsedSeconds, int increment = 0)
    {
        if (RemainingSeconds(player) is not double remaining)
            return;

        var updated = Math.Max(0, remaining - elapsedSeconds) + increment;
        if (player == PlayerColor.Black)
            blackRemainingSeconds = updated;
        else
            whiteRemainingSeconds = updated;
    }

    public void RefreshSummary() =>
        Summary = new RoomSummaryDto(Code, ToToken(Phase), ToToken(boardType),
            Phase == RoomPhase.Waiting && (BlackSeat is null || WhiteSeat is null),
            FindSeat(HostPlayerId)?.DisplayName);

    public OnlineRoomSnapshot ToSnapshot()
    {
        var board = Game.Board;
        var boardDto = new BoardDto(
            board.GetMarbles().ToDictionary(entry => entry.Key.ToNotation(), entry => ToToken(entry.Value)),
            ToToken(board.SideToMove), board.BlackCaptured, board.WhiteCaptured, board.TurnNumber);
        LegalMoveDto[] legalMoves = IsPlaying
            ? MoveGenerator.GenerateLegalMoves(board).Select(ToLegalMoveDto).ToArray()
            : [];
        var winner = Game.Outcome.Status switch
        {
            GameStatus.BlackWon => "black",
            GameStatus.WhiteWon => "white",
            _ => null
        };
        var activeTurnStartedAtUtc = IsPlaying && (request.TimePerPlayerSeconds.HasValue || MoveTimeSeconds.HasValue)
            ? (DateTimeOffset?)TurnStartedAtUtc
            : null;

        return new OnlineRoomSnapshot(Code, GameId, ToToken(Phase), ToToken(boardType), BlackSeat, WhiteSeat,
            boardDto, legalMoves, moves.ToArray(),
            new GameStatusDto(ToToken(Game.Outcome.Status), ToToken(Game.Outcome.Reason), winner),
            new ClockStateDto(request.TimePerPlayerSeconds, IncrementSeconds, blackRemainingSeconds,
                whiteRemainingSeconds, activeTurnStartedAtUtc, MoveTimeSeconds),
            new RulesDto(Game.Options.MoveLimit, Game.Options.EnableThreefoldRepetition), PendingDrawOffer,
            RematchReadyPlayerIds.ToArray(), events.ToArray());
    }

    private static LegalMoveDto ToLegalMoveDto(Move move) => new(
        move.Notation, move.Marbles.Select(cell => cell.ToNotation()).ToArray(), move.Direction.ToToken(),
        move.Targets.Select(cell => cell.ToNotation()).ToArray(), ToToken(move.Kind),
        move.PushedMarbles.Select(cell => cell.ToNotation()).ToArray(), move.EjectedMarble?.ToNotation());

    public static string ToToken<TEnum>(TEnum value) where TEnum : struct, Enum =>
        JsonNamingPolicy.SnakeCaseLower.ConvertName(value.ToString());
}

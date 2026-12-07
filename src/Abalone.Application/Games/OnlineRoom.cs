using System.Text.Json;
using Abalone.Application.Contracts;
using Abalone.Engine;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Application.Games;

internal enum RoomPhase { Waiting, Matching, Playing, Finished, Cancelled }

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
    public DateTimeOffset? RecoveryExpiresAtUtc { get; private set; }
    private double? pausedTurnElapsedSeconds;
    public DateTimeOffset LastCheckpointAtUtc { get; set; }
    public StoredRoom? Committed { get; set; }
    public bool NeedsReload { get; set; }
    public volatile RoomSummaryDto? Summary;
    public volatile QueueStatus? Assignment;
    public MatchMode Mode { get; private set; }
    public MatchReservation? Reservation { get; private set; }
    public DateTimeOffset? ReadyExpiresAtUtc { get; private set; }
    public bool ExpiryHandled { get; set; }

    public int IncrementSeconds => request.IncrementSeconds ?? 0;
    public int? MoveTimeSeconds => request.MoveTimeSeconds;
    public bool IsPlaying => Phase == RoomPhase.Playing && Game.Outcome.Status == GameStatus.InProgress;

    public void Reserve(MatchReservation reservation, DateTimeOffset deadline, bool firstIsBlack)
    {
        GameId = reservation.GameId;
        Mode = reservation.First.Mode;
        Reservation = reservation;
        ReadyExpiresAtUtc = deadline;
        Phase = RoomPhase.Matching;
        var black = firstIsBlack ? reservation.First : reservation.Second;
        var white = firstIsBlack ? reservation.Second : reservation.First;
        BlackSeat = new(black.PlayerId, black.Name, "black", false, null, null);
        WhiteSeat = new(white.PlayerId, white.Name, "white", false, null, null);
    }

    public bool ConfirmReady(RoomSeatDto seat, DateTimeOffset now)
    {
        if (seat.IsConnected)
            return false;
        SetSeat(seat with { IsConnected = true, DisconnectedAtUtc = null, GraceExpiresAtUtc = null });
        if (BlackSeat?.IsConnected == true && WhiteSeat?.IsConnected == true)
        {
            Phase = RoomPhase.Playing;
            TurnStartedAtUtc = now;
            ReadyExpiresAtUtc = null;
            Reservation = null;
        }
        return true;
    }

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
        RecoveryExpiresAtUtc = null;
        pausedTurnElapsedSeconds = null;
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

    public double ElapsedSeconds(DateTimeOffset now) =>
        pausedTurnElapsedSeconds ?? Math.Max(0, (now - TurnStartedAtUtc).TotalSeconds);

    public StoredRoom Capture(DateTimeOffset now) => new(
        Code, GameId, HostPlayerId, boardType, request, ToToken(Phase), BlackSeat, WhiteSeat,
        PendingDrawOffer, RematchReadyPlayerIds.ToArray(), events.ToArray(), moves.ToArray(), Game.Outcome,
        blackRemainingSeconds, whiteRemainingSeconds, TurnStartedAtUtc, LastUpdatedAtUtc,
        IsPlaying ? ElapsedSeconds(now) : 0, RecoveryExpiresAtUtc, Mode, Reservation, ReadyExpiresAtUtc);

    public void Restore(StoredRoom state)
    {
        GameId = state.GameId;
        Phase = Enum.Parse<RoomPhase>(state.Phase, ignoreCase: true);
        Mode = state.Mode;
        Reservation = state.Reservation;
        ReadyExpiresAtUtc = state.ReadyExpiresAtUtc;
        BlackSeat = state.BlackSeat;
        WhiteSeat = state.WhiteSeat;
        PendingDrawOffer = state.PendingDrawOffer;
        RematchReadyPlayerIds.Clear();
        RematchReadyPlayerIds.UnionWith(state.RematchReadyPlayerIds);
        events.Clear();
        foreach (var entry in state.Events)
            events.Enqueue(entry);

        moves.Clear();
        moves.AddRange(state.Moves);
        Game = new GameState(Openings.CreateBoard(boardType), new(request.MoveLimit));
        foreach (var move in moves)
            ApplyRecordedTurn(Game, move);
        if (Game.Outcome.Status == GameStatus.InProgress && state.Outcome.Status != GameStatus.InProgress)
        {
            var loser = state.Outcome.Status == GameStatus.BlackWon ? PlayerColor.White : PlayerColor.Black;
            switch (state.Outcome.Reason)
            {
                case GameEndReason.Resignation: Game.Resign(loser); break;
                case GameEndReason.Timeout: Game.ApplyTimeout(loser); break;
                case GameEndReason.DrawAgreed: Game.AgreeDraw(); break;
                case GameEndReason.Abandoned:
                    Game.ApplyAbandonment(state.Outcome.Status == GameStatus.Draw ? null : loser);
                    break;
            }
        }
        if (Game.Outcome != state.Outcome)
            throw new InvalidOperationException($"Could not restore the saved outcome of game {GameId}.");

        blackRemainingSeconds = state.BlackRemainingSeconds;
        whiteRemainingSeconds = state.WhiteRemainingSeconds;
        TurnStartedAtUtc = state.TurnStartedAtUtc;
        LastUpdatedAtUtc = state.LastUpdatedAtUtc;
        RecoveryExpiresAtUtc = state.RecoveryExpiresAtUtc;
        pausedTurnElapsedSeconds = RecoveryExpiresAtUtc.HasValue ? state.TurnElapsedSeconds : null;
        RefreshSummary();
    }

    public void BeginRecovery(DateTimeOffset now, TimeSpan grace, double savedElapsed)
    {
        var deadline = now + grace;
        if (BlackSeat is not null)
            BlackSeat = BlackSeat with { IsConnected = false, DisconnectedAtUtc = now, GraceExpiresAtUtc = deadline };
        if (WhiteSeat is not null)
            WhiteSeat = WhiteSeat with { IsConnected = false, DisconnectedAtUtc = now, GraceExpiresAtUtc = deadline };
        if (IsPlaying)
        {
            pausedTurnElapsedSeconds = savedElapsed;
            RecoveryExpiresAtUtc = deadline;
        }
    }

    public void ResumeAfterRecovery(DateTimeOffset now)
    {
        if (RecoveryExpiresAtUtc is null || BlackSeat?.IsConnected != true || WhiteSeat?.IsConnected != true)
            return;

        TurnStartedAtUtc = now - TimeSpan.FromSeconds(ElapsedSeconds(now));
        RecoveryExpiresAtUtc = null;
        pausedTurnElapsedSeconds = null;
    }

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

    public void RefreshSummary()
    {
        Summary = new RoomSummaryDto(Code, ToToken(Phase), ToToken(boardType),
            Phase == RoomPhase.Waiting && Mode == MatchMode.Private && (BlackSeat is null || WhiteSeat is null),
            FindSeat(HostPlayerId)?.DisplayName);
        Assignment = Mode != MatchMode.Private && Phase is RoomPhase.Matching or RoomPhase.Playing
            ? new QueueStatus("assigned", ToToken(Mode), RoomCode: Code, GameId: GameId)
            : null;
    }

    public OnlineRoomSnapshot ToSnapshot()
    {
        var board = Game.Board;
        LegalMoveDto[] legalMoves = IsPlaying && RecoveryExpiresAtUtc is null
            ? MoveGenerator.GenerateLegalMoves(board).Select(ToLegalMoveDto).ToArray()
            : [];
        var activeTurnStartedAtUtc = IsPlaying && RecoveryExpiresAtUtc is null &&
            (request.TimePerPlayerSeconds.HasValue || MoveTimeSeconds.HasValue)
            ? (DateTimeOffset?)TurnStartedAtUtc
            : null;

        return new OnlineRoomSnapshot(Code, GameId, ToToken(Phase), ToToken(boardType), BlackSeat, WhiteSeat,
            ToBoardDto(board), legalMoves, moves.ToArray(), ToStatusDto(Game.Outcome),
            new ClockStateDto(request.TimePerPlayerSeconds, IncrementSeconds, blackRemainingSeconds,
                whiteRemainingSeconds, activeTurnStartedAtUtc, MoveTimeSeconds, pausedTurnElapsedSeconds),
            new RulesDto(Game.Options.MoveLimit, Game.Options.EnableThreefoldRepetition), PendingDrawOffer,
            RematchReadyPlayerIds.ToArray(), events.ToArray(), RecoveryExpiresAtUtc, ToToken(Mode), ReadyExpiresAtUtc);
    }

    internal static BoardDto ToBoardDto(BoardState board) => new(
        board.GetMarbles().ToDictionary(entry => entry.Key.ToNotation(), entry => ToToken(entry.Value)),
        ToToken(board.SideToMove), board.BlackCaptured, board.WhiteCaptured, board.TurnNumber);

    internal static GameStatusDto ToStatusDto(GameOutcome outcome) => new(
        ToToken(outcome.Status), ToToken(outcome.Reason), outcome.Status switch
        {
            GameStatus.BlackWon => "black",
            GameStatus.WhiteWon => "white",
            _ => null
        });

    internal static void ApplyRecordedTurn(GameState game, MoveRecordDto move)
    {
        if (move.Kind == "pass")
            game.PassTurn();
        else
            game.ApplyMove(move.Notation);
    }

    private static LegalMoveDto ToLegalMoveDto(Move move) => new(
        move.Notation, move.Marbles.Select(cell => cell.ToNotation()).ToArray(), move.Direction.ToToken(),
        move.Targets.Select(cell => cell.ToNotation()).ToArray(), ToToken(move.Kind),
        move.PushedMarbles.Select(cell => cell.ToNotation()).ToArray(), move.EjectedMarble?.ToNotation());

    public static string ToToken<TEnum>(TEnum value) where TEnum : struct, Enum =>
        JsonNamingPolicy.SnakeCaseLower.ConvertName(value.ToString());
}

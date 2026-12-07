import { useState } from 'react';
import { Check, Copy, Link2, Radio, Users, XCircle } from 'lucide-react';
import { HexBoard } from '../components/board/HexBoard';
import { getPlayerColorInRoom } from '../session/OnlineSession';
import type {
  BoardType,
  ConnectionState,
  OnlineRoomSnapshot,
  PlayerColor,
  RoomSeatDto,
} from '../types/game';

interface RoomLobbyPageProps {
  room: OnlineRoomSnapshot;
  playerId: string;
  connectionState: ConnectionState;
  busy: boolean;
  error: string | null;
  onCancelRoom: () => void;
  onLeaveRoom: () => void;
}

function boardTypeLabel(boardType: BoardType): string {
  switch (boardType) {
    case 'belgian_daisy':
      return 'Belgian Daisy';
    case 'german_daisy':
      return 'German Daisy';
    default:
      return 'Standard';
  }
}

function formatTimeControl(room: OnlineRoomSnapshot): string {
  if (room.clocks.timePerPlayerSeconds === null) {
    return 'Unlimited';
  }
  return `${Math.round(room.clocks.timePerPlayerSeconds / 60)}m + ${room.clocks.incrementSeconds}s`;
}

function formatMoveTime(room: OnlineRoomSnapshot): string {
  if (room.clocks.moveTimeSeconds == null) {
    return 'Unlimited';
  }
  return room.clocks.moveTimeSeconds === 60 ? '1m' : `${room.clocks.moveTimeSeconds}s`;
}

function formatEventTime(timestampUtc: string): string {
  const date = new Date(timestampUtc);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  return Promise.resolve(false);
}

export function RoomLobbyPage({
  room,
  playerId,
  connectionState,
  busy,
  error,
  onCancelRoom,
  onLeaveRoom,
}: RoomLobbyPageProps) {
  const [copiedTarget, setCopiedTarget] = useState<'code' | 'link' | null>(null);
  const myColor = getPlayerColorInRoom(room, playerId);
  const inviteUrl = `${window.location.origin}/room/${room.roomCode}`;

  function triggerCopy(target: 'code' | 'link', value: string) {
    void copyText(value).then((ok) => {
      if (!ok) return;
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((current) => (current === target ? null : current));
      }, 2000);
    });
  }

  function renderSeat(color: PlayerColor, seat: RoomSeatDto | null) {
    const isMe = seat !== null && seat.playerId.toLowerCase() === playerId.toLowerCase();
    const colorLabel = color === 'black' ? 'Black' : 'White';
    return (
      <div className={`lobby-seat${seat ? ' occupied' : ' open'}`} data-lobby-seat={color}>
        <div className="lobby-seat-left">
          <span className={`move-dot ${color}`} style={{ width: 18, height: 18 }} />
          <div>
            <div className="lobby-seat-name">
              {seat ? seat.displayName : 'Open Seat'}
              {isMe && <span className="lobby-you-tag">You</span>}
            </div>
            <div className="lobby-seat-sub">
              {seat ? `${colorLabel} · Host` : `${colorLabel} · Waiting for opponent`}
            </div>
          </div>
        </div>
        <div className={`lobby-seat-status${seat ? (seat.isConnected ? ' connected' : ' reconnecting') : ''}`}>
          <span className="status-dot" aria-hidden="true" />
          <span>{seat ? (seat.isConnected ? 'Ready' : 'Reconnecting') : 'Waiting'}</span>
        </div>
      </div>
    );
  }

  const connectionLabel =
    connectionState === 'connected'
      ? 'SignalR Live'
      : connectionState === 'reconnecting'
        ? 'Reconnecting...'
        : 'Connecting...';

  return (
    <>
      <main className="center-stage">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="board-wrapper lobby-board-dim" aria-hidden="true">
          <HexBoard
            board={room.board}
            flipped={myColor === 'white'}
            interactive={false}
            preview
          />
        </div>

        <div className="lobby-overlay">
          <section className="lobby-card" aria-labelledby="lobby-title">
            <div className="lobby-pill-row">
              <span className="lobby-live-pill">
                <span className="thinking-dot" aria-hidden="true" />
                Waiting for Opponent
              </span>
            </div>

            <div className="lobby-heading">
              <h1 id="lobby-title">Private Room Ready</h1>
              <p>Share the room code or invite link below. The match starts automatically when your opponent joins.</p>
            </div>

            <div className="lobby-code-box">
              <div className="lobby-code-label">Room Code</div>
              <div className="lobby-code-value" data-testid="lobby-room-code">
                {room.roomCode}
              </div>
              <div className="lobby-copy-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => triggerCopy('code', room.roomCode)}
                >
                  {copiedTarget === 'code' ? <Check size={15} /> : <Copy size={15} />}
                  {copiedTarget === 'code' ? 'Code Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => triggerCopy('link', inviteUrl)}
                >
                  {copiedTarget === 'link' ? <Check size={15} /> : <Link2 size={15} />}
                  {copiedTarget === 'link' ? 'Link Copied' : 'Copy Invite Link'}
                </button>
              </div>
            </div>

            <div className="lobby-seats" aria-label="Room seats">
              <div className="lobby-seats-header">
                <Users size={14} />
                <span>Players (1 / 2)</span>
              </div>
              {renderSeat('black', room.blackSeat)}
              {renderSeat('white', room.whiteSeat)}
            </div>
          </section>
        </div>
      </main>

      <aside className="right-sidebar" aria-label="Room details">
        <div className="sidebar-header">
          <h2>Room Details</h2>
          <span
            className={`pill-badge${connectionState === 'connected' ? ' live-badge' : ''}`}
            data-connection-state={connectionState}
          >
            <Radio size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
            {connectionLabel}
          </span>
        </div>

        <div className="match-info-panel">
          <div className="info-grid">
            <div className="info-tile">
              <div className="info-k">Room Code</div>
              <div className="info-v">{room.roomCode}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Your Color</div>
              <div className="info-v">{myColor === 'white' ? 'White' : 'Black'}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Board Type</div>
              <div className="info-v">{boardTypeLabel(room.boardType)}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Time Control</div>
              <div className="info-v">{formatTimeControl(room)}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Move Time</div>
              <div className="info-v">{formatMoveTime(room)}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Move Limit</div>
              <div className="info-v">
                {room.rules.moveLimit === null ? 'None' : room.rules.moveLimit}
              </div>
            </div>
          </div>

          <div className="room-events-card">
            <div className="room-events-header">Room Activity</div>
            {room.events.length === 0 ? (
              <div className="room-events-empty">Waiting for player activity...</div>
            ) : (
              <ul className="room-events-list">
                {room.events.slice(-6).reverse().map((ev) => (
                  <li key={ev.id} className="room-event-item">
                    <span>{ev.message}</span>
                    <time>{formatEventTime(ev.timestampUtc)}</time>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          {myColor ? (
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={onCancelRoom}
            >
              <XCircle size={15} />
              {busy ? 'Cancelling...' : 'Cancel Room'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={onLeaveRoom}
            >
              Back to Setup
            </button>
          )}
        </div>
      </aside>
    </>
  );
}

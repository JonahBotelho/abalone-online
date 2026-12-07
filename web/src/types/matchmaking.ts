export type QueueMode = 'ranked' | 'unranked';

export type QueueStatus =
  | { state: 'idle' }
  | { state: 'queued'; mode: QueueMode; joinedAtUtc: string }
  | { state: 'assigned'; mode: QueueMode; roomCode: string; gameId: string };

export interface RankedPlayer {
  username: string;
  rating: number;
  wins: number;
  draws: number;
  losses: number;
}

export interface LeaderboardPage {
  players: RankedPlayer[];
  offset: number;
  nextOffset: number | null;
}

export interface RankedProfile {
  player: RankedPlayer;
  ratingHistory: Array<{ before: number; after: number; atUtc: string }>;
}

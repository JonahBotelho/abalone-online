import { useEffect, useState } from 'react';
import { resolveApiBaseUrl } from '../realtime/signalrClient';
import type { LeaderboardPage, RankedProfile } from '../types/matchmaking';

const PAGE_SIZE = 20;

export function RankingsPage() {
  const [offset, setOffset] = useState(0);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPage | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [profile, setProfile] = useState<RankedProfile | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    if (username) setProfile(null);
    else setLeaderboard(null);
    const path = username ? `/players/${encodeURIComponent(username)}` : `?offset=${offset}&limit=${PAGE_SIZE}`;
    fetch(`${resolveApiBaseUrl()}/api/rankings${path}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Rankings could not be loaded.');
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (username) setProfile(data as RankedProfile);
        else setLeaderboard(data as LeaderboardPage);
      })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [username, offset, attempt]);

  return (
    <main className="history-view rankings-view" aria-labelledby="rankings-title">
      {username && <button type="button" className="btn-secondary rankings-back" onClick={() => setUsername(null)}>Back to Rankings</button>}
      <h1 id="rankings-title">{username ?? 'Rankings'}</h1>
      {error ? <>
        <p className="error-banner" role="alert">{error}</p>
        <button type="button" className="btn-secondary" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </> : username ? profile ? (
        <>
          <dl className="ranking-stats">
            <div><dt>Elo</dt><dd>{profile.player.rating}</dd></div>
            <div><dt>Wins</dt><dd>{profile.player.wins}</dd></div>
            <div><dt>Draws</dt><dd>{profile.player.draws}</dd></div>
            <div><dt>Losses</dt><dd>{profile.player.losses}</dd></div>
          </dl>
          <h2>Recent rating changes</h2>
          {profile.ratingHistory.length === 0 ? <p>No rated matches yet.</p> : (
            <ul className="ranking-history">
              {profile.ratingHistory.map((entry, index) => (
                <li key={`${entry.atUtc}-${index}`}>
                  <time dateTime={entry.atUtc}>{new Date(entry.atUtc).toLocaleString()}</time>
                  <span>{entry.before} → {entry.after}</span>
                  <strong>{entry.after - entry.before > 0 ? '+' : ''}{entry.after - entry.before}</strong>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : <p role="status">Loading profile…</p> : leaderboard ? leaderboard.players.length > 0 ? (
        <>
          <div className="rankings-table-wrap">
            <table className="rankings-table">
              <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Elo</th>
                <th scope="col">Wins</th><th scope="col">Draws</th><th scope="col">Losses</th></tr></thead>
              <tbody>{leaderboard.players.map((player, index) => (
                <tr key={player.username}>
                  <td>{leaderboard.offset + index + 1}</td>
                  <th scope="row"><button type="button" onClick={() => setUsername(player.username)}>{player.username}</button></th>
                  <td>{player.rating}</td><td>{player.wins}</td><td>{player.draws}</td><td>{player.losses}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {(offset > 0 || leaderboard.nextOffset !== null) && <nav className="history-controls" aria-label="Rankings pages">
            <button type="button" className="btn-secondary" disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous page</button>
            <button type="button" className="btn-secondary" disabled={leaderboard.nextOffset === null}
              onClick={() => { if (leaderboard.nextOffset !== null) setOffset(leaderboard.nextOffset); }}>Next page</button>
          </nav>}
        </>
      ) : <p>Players appear here after their first rated match.</p> : <p role="status">Loading rankings…</p>}
    </main>
  );
}

import {
  CircleHelp,
  Film,
  Moon,
  Play,
  Sun,
  Trophy,
  UserRound,
} from 'lucide-react';

export type NavSection = 'play' | 'leaderboard' | 'history' | 'howToPlay';

interface LeftRailProps {
  expanded: boolean;
  onToggleExpand: () => void;
  activeSection: NavSection;
  onNavigateHome: () => void;
  onNavigateHistory: () => void;
  accountSignedIn: boolean;
  onAccount: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function LeftRail({
  expanded,
  onToggleExpand,
  activeSection,
  onNavigateHome,
  onNavigateHistory,
  accountSignedIn,
  onAccount,
  theme,
  onToggleTheme,
}: LeftRailProps) {
  const isDark = theme === 'dark';

  return (
    <aside className={`left-rail${expanded ? ' expanded' : ''}`} aria-label="Primary navigation">
      <button
        type="button"
        className="rail-brand"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
      >
        <span className="rail-logo" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 40 40" fill="none">
            <polygon
              points="20,3 35,11.5 35,28.5 20,37 5,28.5 5,11.5"
              stroke="var(--accent)"
              strokeWidth="2.2"
              fill={isDark ? '#0f1c26' : '#e0f2fe'}
            />
            <polygon
              points="20,10 29,15 29,25 20,30 11,25 11,15"
              fill={isDark ? '#e8f7fb' : '#0f172a'}
            />
            <polygon
              points="20,10 29,15 20,20 11,15"
              fill={isDark ? '#ffffff' : '#334155'}
            />
            <polygon
              points="20,20 29,15 29,25 20,30"
              fill={isDark ? '#7ce9f8' : '#0284c7'}
            />
          </svg>
        </span>
        {expanded && <span className="rail-brand-text">Abalone Online</span>}
      </button>

      <nav className="rail-nav">
        <button
          type="button"
          className={`rail-item${activeSection === 'play' ? ' active' : ''}`}
          onClick={onNavigateHome}
          title="Play"
        >
          <Play size={20} strokeWidth={1.9} />
          {expanded && <span className="rail-item-label">Play</span>}
        </button>

        <button
          type="button"
          className={`rail-item${activeSection === 'leaderboard' ? ' active' : ''}`}
          disabled
          title="Rankings (Stage 5)"
        >
          <Trophy size={20} strokeWidth={1.8} />
          {expanded && (
            <>
              <span className="rail-item-label">Rankings</span>
              <span className="rail-stage-tag">S5</span>
            </>
          )}
        </button>

        <button
          type="button"
          className={`rail-item${activeSection === 'history' ? ' active' : ''}`}
          onClick={onNavigateHistory}
          aria-label="History"
          title="Match History and Replays"
        >
          <Film size={20} strokeWidth={1.8} />
          {expanded && <span className="rail-item-label">History</span>}
        </button>

        <button
          type="button"
          className={`rail-item${activeSection === 'howToPlay' ? ' active' : ''}`}
          disabled
          title="How to Play (Coming Soon)"
        >
          <CircleHelp size={20} strokeWidth={1.8} />
          {expanded && (
            <>
              <span className="rail-item-label">How to Play</span>
              <span className="rail-stage-tag">Soon</span>
            </>
          )}
        </button>
      </nav>

      <div className="rail-spacer" />

      <button type="button" className="rail-item" onClick={onAccount}
        aria-label={accountSignedIn ? 'Account' : 'Sign in'} title={accountSignedIn ? 'Account' : 'Sign in'}>
        <UserRound size={20} strokeWidth={1.8} />
        {expanded && <span className="rail-item-label">{accountSignedIn ? 'Account' : 'Sign in'}</span>}
      </button>

      <button
        type="button"
        className="rail-item"
        onClick={onToggleTheme}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {isDark ? <Sun size={20} strokeWidth={1.8} /> : <Moon size={20} strokeWidth={1.8} />}
        {expanded && (
          <span className="rail-item-label">{isDark ? 'Light Mode' : 'Dark Mode'}</span>
        )}
      </button>
    </aside>
  );
}

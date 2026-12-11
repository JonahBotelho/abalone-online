import { getSecondaryFooterAction } from '../../../web/src/components/game/MoveSidebar';

describe('getSecondaryFooterAction', () => {
  const base = {
    isOver: false,
    busy: false,
    connectionState: 'connected' as const,
    confirmDraw: false,
    pendingDrawOfferedByMe: false,
    pendingDrawOfferedByOpponent: false,
  };

  it('returns Restart instead of Offer Draw when playing against AI bots', () => {
    expect(getSecondaryFooterAction({ ...base, mode: 'local_ai' })).toEqual({
      kind: 'restart',
      label: 'Restart',
      disabled: false,
    });
  });

  it('keeps Restart enabled after game over in AI mode and disables it when busy', () => {
    expect(getSecondaryFooterAction({ ...base, mode: 'local_ai', isOver: true })).toEqual({
      kind: 'restart',
      label: 'Restart',
      disabled: false,
    });

    expect(getSecondaryFooterAction({ ...base, mode: 'local_ai', busy: true })).toEqual({
      kind: 'restart',
      label: 'Restart',
      disabled: true,
    });
  });

  it('keeps Offer Draw for online and pass-and-play modes', () => {
    expect(getSecondaryFooterAction({ ...base, mode: 'online' })).toEqual({
      kind: 'draw',
      label: 'Offer Draw',
      disabled: false,
    });

    expect(getSecondaryFooterAction({ ...base, mode: 'local_pass_and_play' })).toEqual({
      kind: 'draw',
      label: 'Offer Draw',
      disabled: false,
    });

    expect(getSecondaryFooterAction({ ...base, mode: 'local_pass_and_play', confirmDraw: true })).toEqual({
      kind: 'draw',
      label: 'Confirm Draw?',
      disabled: false,
    });
  });
});

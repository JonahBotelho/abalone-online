import { useId, useMemo, useState } from 'react';
import {
  ALL_CELLS,
  cellToSvg,
  directionToAngleDeg,
  getOuterHexPoints,
} from '../../board/hexMath';
import {
  getDestinationOptions,
  getDirectionAnchors,
  getMovesForSelection,
  getSelectableMarbles,
  resolveClickOnCell,
} from '../../board/selection';
import type { BoardDto, LegalMoveDto, MoveKind } from '../../types/game';

interface HexBoardProps {
  board: BoardDto;
  legalMoves?: readonly LegalMoveDto[];
  selectedMarbles?: readonly string[];
  flipped?: boolean;
  interactive?: boolean;
  preview?: boolean;
  lastMove?: LegalMoveDto | null;
  onMarbleClick?: (coord: string) => void;
  onMoveSelect?: (move: LegalMoveDto) => void;
  onClearSelection?: () => void;
}

const CELL_SPACING = 52;
const PIT_RADIUS = 20.5;
const MARBLE_RADIUS = 19.2;
const OUTER_HEX_RADIUS = 272;
const INNER_BEVEL_RADIUS = 257;

function moveAccent(kind: MoveKind): string {
  switch (kind) {
    case 'ejection':
      return 'var(--board-dest-ejection)';
    case 'sumito':
      return 'var(--board-dest-sumito)';
    default:
      return 'var(--board-dest-normal)';
  }
}

export function HexBoard({
  board,
  legalMoves = [],
  selectedMarbles = [],
  flipped = false,
  interactive = true,
  preview = false,
  lastMove = null,
  onMarbleClick,
  onMoveSelect,
  onClearSelection,
}: HexBoardProps) {
  const uid = useId().replace(/:/g, '');
  const [hoveredMove, setHoveredMove] = useState<LegalMoveDto | null>(null);

  const outerPoints = useMemo(
    () =>
      getOuterHexPoints(OUTER_HEX_RADIUS)
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(' '),
    [],
  );

  const innerPoints = useMemo(
    () =>
      getOuterHexPoints(INNER_BEVEL_RADIUS)
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(' '),
    [],
  );

  const selectableMarbles = useMemo(
    () => (interactive ? getSelectableMarbles(legalMoves, selectedMarbles) : new Set<string>()),
    [interactive, legalMoves, selectedMarbles],
  );

  const movesForSelection = useMemo(
    () => (interactive ? getMovesForSelection(legalMoves, selectedMarbles) : []),
    [interactive, legalMoves, selectedMarbles],
  );

  const destinationMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getDestinationOptions>[number]>();
    for (const option of getDestinationOptions(movesForSelection)) {
      map.set(option.coord, option);
    }
    return map;
  }, [movesForSelection]);

  const directionAnchors = useMemo(
    () => getDirectionAnchors(movesForSelection),
    [movesForSelection],
  );

  const selectedSet = useMemo(() => new Set(selectedMarbles), [selectedMarbles]);
  const lastMoveTargetSet = useMemo(
    () => new Set(lastMove ? lastMove.targets : []),
    [lastMove],
  );
  const lastMoveOriginSet = useMemo(() => {
    if (!lastMove) return new Set<string>();
    const targets = new Set(lastMove.targets);
    return new Set(lastMove.marbles.filter((coord) => !targets.has(coord)));
  }, [lastMove]);

  const lastMoveArrows = useMemo(() => {
    if (!lastMove || lastMove.marbles.length === 0 || lastMove.targets.length === 0) {
      return [];
    }
    const arrows: { key: string; from: string; to: string; color: string }[] = [];
    if (lastMove.kind === 'broadside' || lastMove.marbles.length === 1) {
      for (let i = 0; i < lastMove.marbles.length; i++) {
        arrows.push({
          key: `last-${i}-${lastMove.marbles[i]}-${lastMove.targets[i]}`,
          from: lastMove.marbles[i],
          to: lastMove.targets[i],
          color: 'var(--board-last-move)',
        });
      }
    } else {
      arrows.push({
        key: `last-inline-${lastMove.marbles[0]}-${lastMove.targets[lastMove.targets.length - 1]}`,
        from: lastMove.marbles[0],
        to: lastMove.targets[lastMove.targets.length - 1],
        color:
          lastMove.kind === 'ejection'
            ? 'var(--board-dest-ejection)'
            : 'var(--board-last-move)',
      });
    }
    return arrows;
  }, [lastMove]);

  // Ordered endpoints for drawing a unified cyan capsule around 2–3 collinear selected marbles
  const capsuleLine = useMemo(() => {
    if (selectedMarbles.length < 2) {
      return null;
    }
    const pts = selectedMarbles.map((coord) => cellToSvg(coord, CELL_SPACING, flipped));
    let bestA = pts[0];
    let bestB = pts[1];
    let bestDistSq = -1;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x;
        const dy = pts[i].y - pts[j].y;
        const d2 = dx * dx + dy * dy;
        if (d2 > bestDistSq) {
          bestDistSq = d2;
          bestA = pts[i];
          bestB = pts[j];
        }
      }
    }
    return { x1: bestA.x, y1: bestA.y, x2: bestB.x, y2: bestB.y };
  }, [selectedMarbles, flipped]);

  const activePreviewMove =
    hoveredMove && movesForSelection.includes(hoveredMove) ? hoveredMove : null;

  const previewTargetSet = useMemo(
    () => new Set(activePreviewMove ? activePreviewMove.targets : []),
    [activePreviewMove],
  );

  const previewPushedSet = useMemo(
    () => new Set(activePreviewMove ? activePreviewMove.pushedMarbles : []),
    [activePreviewMove],
  );

  function handleCellClick(coord: string) {
    if (!interactive) {
      return;
    }

    const resolvedMove = resolveClickOnCell(movesForSelection, coord);
    if (resolvedMove && onMoveSelect) {
      setHoveredMove(null);
      onMoveSelect(resolvedMove);
      return;
    }

    const marbleColor = board.marbles[coord];
    if (marbleColor === board.sideToMove && onMarbleClick) {
      setHoveredMove(null);
      onMarbleClick(coord);
      return;
    }

    if (onClearSelection) {
      setHoveredMove(null);
      onClearSelection();
    }
  }

  return (
    <svg
      className={`hex-board-svg${preview ? ' preview-size' : ''}`}
      viewBox="-310 -286 620 572"
      role="img"
      aria-label="Abalone hexagonal board"
      onClick={(e) => {
        if (e.target === e.currentTarget && interactive && onClearSelection) {
          setHoveredMove(null);
          onClearSelection();
        }
      }}
    >
      <defs>
        <linearGradient id={`${uid}-board`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" style={{ stopColor: 'var(--board-grad-start)' }} />
          <stop offset="50%" style={{ stopColor: 'var(--board-grad-mid)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--board-grad-end)' }} />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" style={{ stopColor: 'var(--board-rim-start)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--board-rim-end)' }} />
        </linearGradient>
        <radialGradient id={`${uid}-pit`} cx="50%" cy="62%" r="58%">
          <stop offset="0%" style={{ stopColor: 'var(--pit-grad-start)' }} />
          <stop offset="70%" style={{ stopColor: 'var(--pit-grad-mid)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--pit-grad-end)' }} />
        </radialGradient>
        <radialGradient id={`${uid}-black`} cx="34%" cy="28%" r="68%">
          <stop offset="0%" style={{ stopColor: 'var(--marble-black-0)' }} />
          <stop offset="22%" style={{ stopColor: 'var(--marble-black-1)' }} />
          <stop offset="68%" style={{ stopColor: 'var(--marble-black-2)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--marble-black-3)' }} />
        </radialGradient>
        <radialGradient id={`${uid}-white`} cx="34%" cy="28%" r="68%">
          <stop offset="0%" style={{ stopColor: 'var(--marble-white-0)' }} />
          <stop offset="48%" style={{ stopColor: 'var(--marble-white-1)' }} />
          <stop offset="82%" style={{ stopColor: 'var(--marble-white-2)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--marble-white-3)' }} />
        </radialGradient>
        <filter id={`${uid}-board-shadow`} x="-18%" y="-18%" width="136%" height="136%">
          <feDropShadow
            dx="0"
            dy="14"
            stdDeviation="16"
            style={{ floodColor: 'var(--board-shadow-color)' }}
            floodOpacity="1"
          />
        </filter>
        <filter id={`${uid}-wood-grain`} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.012 0.14"
            numOctaves={3}
            seed={7}
            result="noise"
          />
          <feColorMatrix
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.08 0"
            in="noise"
            result="grain"
          />
          <feComposite in="grain" in2="SourceGraphic" operator="atop" />
        </filter>
      </defs>

      {/* Outer hexagonal board frame */}
      <polygon
        points={outerPoints}
        fill={`url(#${uid}-board)`}
        stroke={`url(#${uid}-rim)`}
        strokeWidth="4.4"
        strokeLinejoin="round"
        filter={`url(#${uid}-board-shadow)`}
      />
      <polygon
        points={outerPoints}
        fill={`url(#${uid}-board)`}
        filter={`url(#${uid}-wood-grain)`}
        opacity="0.85"
        pointerEvents="none"
      />
      <polygon
        points={innerPoints}
        fill="none"
        stroke="var(--board-inner-stroke)"
        strokeWidth="1.4"
      />

      {/* Unified capsule behind 2–3 collinear selected marbles */}
      {interactive && capsuleLine && (
        <line
          x1={capsuleLine.x1}
          y1={capsuleLine.y1}
          x2={capsuleLine.x2}
          y2={capsuleLine.y2}
          stroke="var(--board-capsule-fill)"
          strokeWidth={MARBLE_RADIUS * 2 + 12}
          strokeLinecap="round"
          pointerEvents="none"
        />
      )}

      {/* 61 board pits and marbles */}
      {ALL_CELLS.map((cell) => {
        const { x, y } = cellToSvg(cell.notation, CELL_SPACING, flipped);
        const marble = board.marbles[cell.notation];
        const isSelected = selectedSet.has(cell.notation);
        const canJoinSelection = selectableMarbles.has(cell.notation);
        const destOption = destinationMap.get(cell.notation);
        const isUnambiguousDest = Boolean(destOption && !destOption.isAmbiguous);
        const isPreviewTarget = previewTargetSet.has(cell.notation);
        const isPreviewPushed = previewPushedSet.has(cell.notation);
        const isLastMoveTarget = lastMoveTargetSet.has(cell.notation);
        const isLastMoveOrigin = lastMoveOriginSet.has(cell.notation);
        const isOwnTurnMarble = interactive && marble === board.sideToMove;
        const clickable = interactive && (isUnambiguousDest || isOwnTurnMarble);
        const accent = destOption ? moveAccent(destOption.kind) : 'var(--board-dest-normal)';

        return (
          <g
            key={cell.notation}
            data-cell={cell.notation}
            style={{ cursor: clickable ? 'pointer' : 'default' }}
            onClick={(e) => {
              e.stopPropagation();
              handleCellClick(cell.notation);
            }}
            onMouseEnter={() => {
              if (isUnambiguousDest && destOption) {
                setHoveredMove(destOption.primaryMove);
              }
            }}
            onMouseLeave={() => {
              if (isUnambiguousDest) {
                setHoveredMove((prev) => (prev === destOption?.primaryMove ? null : prev));
              }
            }}
          >
            {/* Recessed pit with carved rim catchlight */}
            <circle
              cx={x}
              cy={y}
              r={PIT_RADIUS}
              fill={`url(#${uid}-pit)`}
              stroke={
                isPreviewTarget
                  ? moveAccent(activePreviewMove!.kind)
                  : isLastMoveTarget
                    ? 'var(--board-last-move)'
                    : 'var(--pit-stroke)'
              }
              strokeOpacity={isPreviewTarget ? 1 : isLastMoveTarget ? 0.55 : 1}
              strokeWidth={isPreviewTarget ? 2 : 1.1}
            />
            <path
              d={`M ${(x + (PIT_RADIUS - 0.6) * Math.cos((10 * Math.PI) / 180)).toFixed(1)} ${(y + (PIT_RADIUS - 0.6) * Math.sin((10 * Math.PI) / 180)).toFixed(1)} A ${(PIT_RADIUS - 0.6).toFixed(1)} ${(PIT_RADIUS - 0.6).toFixed(1)} 0 0 1 ${(x + (PIT_RADIUS - 0.6) * Math.cos((105 * Math.PI) / 180)).toFixed(1)} ${(y + (PIT_RADIUS - 0.6) * Math.sin((105 * Math.PI) / 180)).toFixed(1)}`}
              fill="none"
              stroke="var(--pit-rim-light)"
              strokeWidth="1.3"
              strokeLinecap="round"
              pointerEvents="none"
            />

            {/* Last-move vacated origin pit indicator */}
            {isLastMoveOrigin && !marble && !destOption && (
              <circle
                cx={x}
                cy={y}
                r={PIT_RADIUS - 3}
                fill="var(--board-last-move)"
                fillOpacity={0.12}
                stroke="var(--board-last-move)"
                strokeOpacity={0.68}
                strokeWidth="1.6"
                strokeDasharray="4 3"
                pointerEvents="none"
              />
            )}

            {/* Subtle last-move target ring */}
            {isLastMoveTarget && !isSelected && !destOption && (
              <circle
                cx={x}
                cy={y}
                r={PIT_RADIUS - 1}
                fill="var(--board-last-move)"
                fillOpacity={0.14}
                stroke="var(--board-last-move)"
                strokeOpacity={0.72}
                strokeWidth="1.7"
                pointerEvents="none"
              />
            )}

            {/* Empty destination highlight */}
            {interactive && !marble && (destOption || isPreviewTarget) && (
              <g pointerEvents="none">
                <circle
                  cx={x}
                  cy={y}
                  r={PIT_RADIUS - 1}
                  fill={accent}
                  fillOpacity={isPreviewTarget ? 0.2 : 0.09}
                  stroke={accent}
                  strokeOpacity={isPreviewTarget ? 1 : 0.72}
                  strokeWidth={isPreviewTarget ? 2.2 : 1.6}
                  strokeDasharray={destOption?.isAmbiguous && !isPreviewTarget ? '4 3' : undefined}
                />
                {isUnambiguousDest && destOption && (
                  <g
                    transform={`translate(${x}, ${y}) rotate(${directionToAngleDeg(destOption.direction, flipped)})`}
                  >
                    <path
                      d="M -4 -5 L 4 0 L -4 5"
                      fill="none"
                      stroke={accent}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                )}
              </g>
            )}

            {/* Marble */}
            {marble && (
              <g>
                <ellipse
                  cx={x + 1.2}
                  cy={y + 3.5}
                  rx={MARBLE_RADIUS - 1.5}
                  ry={MARBLE_RADIUS - 3.2}
                  fill="var(--marble-shadow-color)"
                  pointerEvents="none"
                />
                <circle
                  cx={x}
                  cy={y}
                  r={MARBLE_RADIUS}
                  fill={`url(#${uid}-${marble})`}
                  stroke={
                    marble === 'black' ? 'var(--marble-black-rim)' : 'var(--marble-white-rim)'
                  }
                  strokeWidth="0.85"
                />
                <ellipse
                  cx={x - 5.6}
                  cy={y - 6.2}
                  rx="4.4"
                  ry="2.4"
                  transform={`rotate(-32 ${(x - 5.6).toFixed(1)} ${(y - 6.2).toFixed(1)})`}
                  fill={marble === 'black' ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.92)'}
                  pointerEvents="none"
                />
                <path
                  d={`M ${(x + 4).toFixed(1)} ${(y + 13.5).toFixed(1)} A 15 15 0 0 0 ${(x + 13.5).toFixed(1)} ${(y + 4).toFixed(1)}`}
                  fill="none"
                  stroke={marble === 'black' ? 'rgba(255,244,230,0.12)' : 'rgba(255,255,255,0.45)'}
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  pointerEvents="none"
                />

                {/* Selected marble crisp architectural ring */}
                {isSelected && (
                  <>
                    <circle
                      cx={x}
                      cy={y}
                      r={MARBLE_RADIUS + 2.7}
                      fill="none"
                      stroke="var(--board-select-halo)"
                      strokeWidth="4.4"
                      pointerEvents="none"
                    />
                    <circle
                      cx={x}
                      cy={y}
                      r={MARBLE_RADIUS + 2.7}
                      fill="none"
                      stroke="var(--board-select)"
                      strokeWidth="2.3"
                      pointerEvents="none"
                    />
                  </>
                )}

                {/* Subtle ring showing adjacent marbles that can join current selection */}
                {!isSelected && selectedMarbles.length > 0 && canJoinSelection && (
                  <circle
                    cx={x}
                    cy={y}
                    r={MARBLE_RADIUS + 2.2}
                    fill="none"
                    stroke="var(--board-select)"
                    strokeOpacity={0.5}
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                )}

                {/* Pushable / ejected opponent marble target highlight */}
                {interactive &&
                  marble !== board.sideToMove &&
                  (isUnambiguousDest || isPreviewPushed) && (
                    <circle
                      cx={x}
                      cy={y}
                      r={MARBLE_RADIUS + 2.5}
                      fill={isPreviewPushed ? accent : 'none'}
                      fillOpacity={isPreviewPushed ? 0.18 : 1}
                      stroke={accent}
                      strokeWidth={isPreviewPushed ? 2.8 : 2.1}
                      pointerEvents="none"
                    />
                  )}
              </g>
            )}
          </g>
        );
      })}

      {/* Last-move directional arrows */}
      {!preview && lastMoveArrows.length > 0 && (
        <g
          className="last-move-arrows"
          pointerEvents="none"
          opacity={selectedMarbles.length > 0 ? 0.3 : 0.92}
        >
          {lastMoveArrows.map((arrow) => {
            const from = cellToSvg(arrow.from, CELL_SPACING, flipped);
            const to = cellToSvg(arrow.to, CELL_SPACING, flipped);
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            const startX = from.x + ux * 8;
            const startY = from.y + uy * 8;
            const endX = to.x - ux * 10;
            const endY = to.y - uy * 10;
            const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
            return (
              <g key={arrow.key}>
                <line
                  x1={startX}
                  y1={startY}
                  x2={endX}
                  y2={endY}
                  stroke="var(--board-last-move-halo)"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  opacity="0.7"
                />
                <line
                  x1={startX}
                  y1={startY}
                  x2={endX}
                  y2={endY}
                  stroke={arrow.color}
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <g transform={`translate(${endX}, ${endY}) rotate(${angle})`}>
                  <path
                    d="M -7 -5.5 L 3 0 L -7 5.5"
                    fill="none"
                    stroke="var(--board-last-move-halo)"
                    strokeWidth="5.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.7"
                  />
                  <path
                    d="M -7 -5.5 L 3 0 L -7 5.5"
                    fill="none"
                    stroke={arrow.color}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              </g>
            );
          })}
        </g>
      )}

      {/* Outer crisp capsule outline for 2–3 selected marbles */}
      {interactive && capsuleLine && (
        <line
          x1={capsuleLine.x1}
          y1={capsuleLine.y1}
          x2={capsuleLine.x2}
          y2={capsuleLine.y2}
          stroke="var(--board-capsule-dash)"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeDasharray="2 6"
          pointerEvents="none"
        />
      )}

      {/* Push / Ejection directional arrow for hovered (or inline sumito) move */}
      {interactive &&
        directionAnchors
          .filter(
            (anchor) =>
              anchor.move === activePreviewMove ||
              (anchor.move.kind === 'sumito' || anchor.move.kind === 'ejection'),
          )
          .map((anchor) => {
            const leadSource = anchor.move.marbles[anchor.move.marbles.length - 1];
            const from = cellToSvg(leadSource, CELL_SPACING, flipped);
            const to = cellToSvg(anchor.coord, CELL_SPACING, flipped);
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            const startX = from.x + ux * 12;
            const startY = from.y + uy * 12;
            const endX = to.x - ux * 6;
            const endY = to.y - uy * 6;
            const color = moveAccent(anchor.move.kind);
            const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
            const isHovered = anchor.move === activePreviewMove;

            return (
              <g
                key={anchor.move.notation}
                pointerEvents="none"
                opacity={isHovered ? 1 : 0.78}
              >
                <line
                  x1={startX}
                  y1={startY}
                  x2={endX}
                  y2={endY}
                  stroke={color}
                  strokeWidth={isHovered ? 3.5 : 2.6}
                  strokeLinecap="round"
                />
                <g transform={`translate(${endX}, ${endY}) rotate(${angle})`}>
                  <path
                    d="M -7 -5 L 2 0 L -7 5"
                    fill="none"
                    stroke={color}
                    strokeWidth={isHovered ? 3.2 : 2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              </g>
            );
          })}

      {/* Subtle rim coordinate labels (rows A–I on the left edge) */}
      {!preview &&
        (['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] as const).map((row) => {
          const leftmost = ALL_CELLS.find((c) => c.notation.startsWith(row));
          if (!leftmost) return null;
          const pt = cellToSvg(leftmost.notation, CELL_SPACING, flipped);
          const offsetX = flipped ? 34 : -34;
          return (
            <text
              key={row}
              x={pt.x + offsetX}
              y={pt.y + 4}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="var(--coord-label)"
              fontFamily="var(--font-mono)"
              pointerEvents="none"
            >
              {row.toUpperCase()}
            </text>
          );
        })}
    </svg>
  );
}

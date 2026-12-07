import type { LegalMoveDto, WasmEngineInfo } from '../types/game';
import type { generateEnrichedLegalMoves, applyWasmMove, WasmMoveOutput, WasmSearchOutput, WasmSearchParams } from './wasmEngineCore';

type LegalMovesArgs = Parameters<typeof generateEnrichedLegalMoves> extends [unknown, ...infer Args] ? Args : never;
type ApplyMoveArgs = Parameters<typeof applyWasmMove> extends [unknown, ...infer Args] ? Args : never;

export interface WorkerCommands {
  init: { args: []; result: WasmEngineInfo };
  legalMoves: { args: LegalMovesArgs; result: LegalMoveDto[] };
  applyMove: { args: ApplyMoveArgs; result: WasmMoveOutput };
  search: { args: [WasmSearchParams]; result: WasmSearchOutput };
}

type MoveCommand = Exclude<keyof WorkerCommands, 'init'>;
export type WorkerRequest = { id: number } & (
  { type: 'init'; baseUrl?: string } | {
    [Type in MoveCommand]: { type: Type; args: WorkerCommands[Type]['args'] };
  }[MoveCommand]
);

export type WorkerResponse = { id: number } & (
  { ok: true; result: WorkerCommands[keyof WorkerCommands]['result'] } | { ok: false; error: string }
);

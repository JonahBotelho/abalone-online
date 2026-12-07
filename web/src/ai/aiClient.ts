import type { LegalMoveDto, WasmEngineInfo } from '../types/game';
import type { WasmMoveOutput, WasmSearchOutput, WasmSearchParams } from './wasmEngineCore';
import type { AgentsManifest } from './wasmProtocol';
import type { WorkerCommands, WorkerResponse } from './workerRpc';

export class SearchCancelledError extends Error {
  constructor() {
    super('The AI operation was cancelled.');
    this.name = 'SearchCancelledError';
  }
}

export interface AiEngineClient {
  init(): Promise<WasmEngineInfo>;
  getAgents(): Promise<AgentsManifest>;
  legalMoves(cells: Uint8Array, scores: [number, number], player: 1 | 2): Promise<LegalMoveDto[]>;
  applyMove(
    cells: Uint8Array, scores: [number, number], player: 1 | 2, marblesIdx: readonly number[], dirIdx: number,
  ): Promise<WasmMoveOutput>;
  search(params: WasmSearchParams): Promise<WasmSearchOutput>;
  cancelAndReset(): void;
}

export class WorkerAiClient implements AiEngineClient {
  private worker?: Worker;
  private nextId = 0;
  private pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  private agents?: Promise<AgentsManifest>;

  init(): Promise<WasmEngineInfo> {
    return this.call('init');
  }

  getAgents(): Promise<AgentsManifest> {
    return this.agents ??= fetch('/wasm/agents.json').then(response => {
      if (!response.ok) throw new Error(`Unable to load Sumito-Q agent presets (HTTP ${response.status}).`);
      return response.json() as Promise<AgentsManifest>;
    }).catch(error => {
      this.agents = undefined;
      throw error;
    });
  }

  legalMoves(cells: Uint8Array, scores: [number, number], player: 1 | 2): Promise<LegalMoveDto[]> {
    return this.call('legalMoves', cells, scores, player);
  }

  applyMove(
    cells: Uint8Array, scores: [number, number], player: 1 | 2, marblesIdx: readonly number[], dirIdx: number,
  ): Promise<WasmMoveOutput> {
    return this.call('applyMove', cells, scores, player, marblesIdx, dirIdx);
  }

  search(params: WasmSearchParams): Promise<WasmSearchOutput> {
    return this.call('search', params);
  }

  cancelAndReset(): void {
    this.resetWorker(new SearchCancelledError());
  }

  private resetWorker(error: Error): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }

  private startWorker(): Worker {
    const worker = new Worker(new URL('./sumito.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (this.worker !== worker) return;
      const request = this.pending.get(data.id);
      if (!request) return;
      this.pending.delete(data.id);
      if (data.ok) request.resolve(data.result);
      else request.reject(new Error(data.error));
    };
    worker.onerror = event => {
      if (this.worker === worker) this.resetWorker(new Error(event.message || 'The Sumito-Q worker failed.'));
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.resetWorker(new Error('The Sumito-Q worker response could not be read.'));
    };
    return worker;
  }

  private async call<Type extends keyof WorkerCommands>(
    type: Type, ...args: WorkerCommands[Type]['args']
  ): Promise<WorkerCommands[Type]['result']> {
    const worker = this.worker ??= this.startWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: result => resolve(result as WorkerCommands[Type]['result']), reject });
      try {
        worker.postMessage({ id, type, args });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }
}

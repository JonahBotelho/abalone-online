/// <reference lib="webworker" />

import { applyWasmMove, generateEnrichedLegalMoves, initWasmModule, searchWasmMove, type SumitoWasmModule } from './wasmEngineCore';
import { selectThreadConfig } from './wasmProtocol';
import type { WorkerRequest, WorkerResponse } from './workerRpc';
import type { WasmEngineInfo } from '../types/game';

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function loadModule(url: URL, threaded: boolean, maxThreads: number): Promise<SumitoWasmModule> {
  const { default: createModule } = await import(/* @vite-ignore */ url.href);
  let handleStartupError!: (event: ErrorEvent) => void;
  const startupError = new Promise<never>((_, reject) => {
    handleStartupError = event => {
      event.preventDefault();
      reject(new Error(event.message || 'Sumito-Q WASM failed to start.'));
    };
  });
  // The MT loader starts its pthread workers before the factory promise resolves.
  scope.addEventListener('error', handleStartupError);
  try {
    const mod: SumitoWasmModule = await Promise.race([startupError, createModule()]);
    initWasmModule(mod, threaded, maxThreads);
    return mod;
  } finally {
    scope.removeEventListener('error', handleStartupError);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function loadEngine(baseUrl = '/'): Promise<{ mod: SumitoWasmModule; info: WasmEngineInfo }> {
  const root = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, scope.location.href);
  const isolated = Boolean(scope.crossOriginIsolated);
  const hasSharedMemory = typeof SharedArrayBuffer !== 'undefined';
  const { canUseThreads, maxThreads } = selectThreadConfig(isolated, hasSharedMemory, scope.navigator.hardwareConcurrency ?? 1);
  let fallbackReason = isolated && hasSharedMemory
    ? 'Sumito-Q needs more than one available CPU core for threaded search.'
    : 'Cross-origin isolation or SharedArrayBuffer is unavailable.';
  if (canUseThreads) {
    try {
      const mod = await loadModule(new URL('wasm/abalone_engine.js', root), true, maxThreads);
      return { mod, info: { mode: 'mt', threaded: true, maxThreads, fallbackReason: null } };
    } catch (error) {
      fallbackReason = errorMessage(error);
    }
  }

  const mod = await loadModule(new URL('wasm/abalone_engine_st.js', root), false, 1);
  return { mod, info: { mode: 'st', threaded: false, maxThreads: 1, fallbackReason } };
}

let enginePromise: ReturnType<typeof loadEngine> | undefined;

scope.onmessage = async ({ data: request }: MessageEvent<WorkerRequest>) => {
  const { id } = request;
  const respond = (response: WorkerResponse) => scope.postMessage(response);
  try {
    const engine = enginePromise ??= loadEngine(request.type === 'init' ? request.baseUrl : undefined);
    const { mod, info } = await engine.catch(error => {
      if (enginePromise === engine) enginePromise = undefined;
      throw error;
    });
    switch (request.type) {
      case 'init': respond({ id, ok: true, result: info }); break;
      case 'legalMoves': respond({ id, ok: true, result: generateEnrichedLegalMoves(mod, ...request.args) }); break;
      case 'applyMove': respond({ id, ok: true, result: applyWasmMove(mod, ...request.args) }); break;
      case 'search': respond({ id, ok: true, result: searchWasmMove(mod, ...request.args) }); break;
    }
  } catch (error) {
    respond({ id, ok: false, error: errorMessage(error) });
  }
};

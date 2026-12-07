import { fileURLToPath, pathToFileURL } from 'node:url';
import agents from '../../../web/public/wasm/agents.json';
import type { AiEngineClient } from '../../../web/src/ai/aiClient';
import { applyWasmMove, generateEnrichedLegalMoves, initWasmModule, searchWasmMove, type SumitoWasmModule } from '../../../web/src/ai/wasmEngineCore';

const path = fileURLToPath(new URL('../../../web/public/wasm/abalone_engine_st.js', import.meta.url));
let modulePromise: Promise<SumitoWasmModule> | undefined;

export function loadStWasm(): Promise<SumitoWasmModule> {
  return modulePromise ??= (async () => {
    const { default: createModule } = await import(pathToFileURL(path).href);
    const mod: SumitoWasmModule = await createModule();
    initWasmModule(mod, false, 1);
    return mod;
  })();
}

export function stWasmTestClient(mod: SumitoWasmModule): AiEngineClient {
  return {
    init: async () => ({ mode: 'st', threaded: false, maxThreads: 1, fallbackReason: null }),
    getAgents: async () => agents,
    legalMoves: async (...args) => generateEnrichedLegalMoves(mod, ...args),
    applyMove: async (...args) => applyWasmMove(mod, ...args),
    search: async params => searchWasmMove(mod, params),
    cancelAndReset: () => {},
  };
}

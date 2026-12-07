import { SearchCancelledError, WorkerAiClient } from '../../../web/src/ai/aiClient';
import type { WorkerRequest, WorkerResponse } from '../../../web/src/ai/workerRpc';
import agents from '../../../web/public/wasm/agents.json';

class WorkerStub {
  static instances: WorkerStub[] = [];
  onmessage?: (event: { data: WorkerResponse }) => void;
  requests: WorkerRequest[] = [];
  terminate = vi.fn();

  constructor(readonly url: URL, readonly options: WorkerOptions) {
    WorkerStub.instances.push(this);
  }

  postMessage(request: WorkerRequest) {
    this.requests.push(request);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  WorkerStub.instances = [];
});

it('starts the module worker lazily, rejects pending calls, and communicates with a fresh worker after reset', async () => {
  vi.stubGlobal('Worker', WorkerStub);
  const client = new WorkerAiClient();
  expect(WorkerStub.instances).toHaveLength(0);

  const init = client.init();
  const moves = client.legalMoves(new Uint8Array(61), [0, 0], 1);
  const first = WorkerStub.instances[0];
  expect(first.options).toEqual({ type: 'module' });
  expect(first.requests.map(request => request.type)).toEqual(['init', 'legalMoves']);
  const cancelled = [expect(init).rejects.toBeInstanceOf(SearchCancelledError), expect(moves).rejects.toBeInstanceOf(SearchCancelledError)];
  client.cancelAndReset();
  expect(first.terminate).toHaveBeenCalledOnce();
  await Promise.all(cancelled);

  const nextInit = client.init();
  const second = WorkerStub.instances[1];
  const info = { mode: 'st', threaded: false, maxThreads: 1, fallbackReason: 'MT unavailable' } as const;
  first.onmessage?.({ data: { id: second.requests[0].id, ok: false, error: 'stale response' } });
  second.onmessage?.({ data: { id: second.requests[0].id, ok: true, result: info } });
  await expect(nextInit).resolves.toEqual(info);
});

it('caches the static agent manifest across worker resets', async () => {
  const fetchManifest = vi.fn(async () => Response.json(agents));
  vi.stubGlobal('fetch', fetchManifest);
  const client = new WorkerAiClient();
  const manifest = client.getAgents();
  expect(client.getAgents()).toBe(manifest);
  await expect(manifest).resolves.toEqual(agents);
  client.cancelAndReset();
  expect(client.getAgents()).toBe(manifest);
  expect(fetchManifest).toHaveBeenCalledExactlyOnceWith('/wasm/agents.json');
});

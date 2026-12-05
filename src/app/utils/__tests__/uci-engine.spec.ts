import { UciEngine, type EngineCallbacks, type EngineSearch } from '../uci-engine';

describe('UciEngine', () => {
  let engine: UciEngine;
  let worker: Worker;
  let callbacks: EngineCallbacks;
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const search: EngineSearch = { fen, limit: { type: 'depth', value: 18 }, multiPV: 3 };
  const message = (data: unknown) => worker.onmessage?.({ data } as MessageEvent);
  const ready = () => message('uciok\nreadyok');

  beforeEach(() => {
    vi.useFakeTimers();
    worker = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
    } as unknown as Worker;
    callbacks = {
      onReady: vi.fn(),
      onName: vi.fn(),
      onSearching: vi.fn(),
      onAnalysis: vi.fn(),
      onError: vi.fn(),
    };
    engine = new UciEngine(worker, callbacks);
  });

  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
  });

  it('handshakes, identifies the engine, and queues a search until ready', () => {
    engine.analyze(search);
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith('uci');
    message('id name Stockfish Test\nuciok\nreadyok');
    expect(callbacks.onName).toHaveBeenCalledWith('Stockfish Test');
    expect(callbacks.onReady).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledWith('setoption name MultiPV value 3');
    expect(worker.postMessage).toHaveBeenCalledWith(`position fen ${fen}`);
    expect(worker.postMessage).toHaveBeenLastCalledWith('go depth 18');
  });

  it('waits for bestmove before installing only the latest queued position', () => {
    ready();
    engine.analyze(search);
    vi.mocked(worker.postMessage).mockClear();
    engine.analyze({ ...search, fen: 'second' });
    engine.analyze({ ...search, fen: 'latest', limit: { type: 'time', value: 2000 } });
    message('info depth 10 score cp 50 pv e2e4');
    expect(callbacks.onAnalysis).not.toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalledWith('position fen second');
    expect(worker.postMessage).not.toHaveBeenCalledWith('position fen latest');
    message('bestmove e2e4');
    expect(worker.postMessage).toHaveBeenCalledWith('position fen latest');
    expect(worker.postMessage).toHaveBeenLastCalledWith('go movetime 2000');
    expect(callbacks.onSearching).not.toHaveBeenCalledWith(false);
  });

  it('collects ranked lines and publishes independent snapshots', () => {
    ready();
    engine.analyze(search);
    message('info depth 8 multipv 2 score cp 15 pv d2d4 d7d5');
    message('info depth 9 multipv 1 score mate -3 pv e2e4');
    const snapshot = vi.mocked(callbacks.onAnalysis).mock.calls.at(-1)![1];
    expect(snapshot.map((line) => line.rank)).toEqual([1, 2]);
    expect(snapshot[0].evaluation).toEqual({ type: 'mate', value: -3 });
    snapshot[1].pv.push('a2a4');
    message('info depth 10 multipv 1 score cp 40 pv e2e4 e7e5');
    const next = vi.mocked(callbacks.onAnalysis).mock.calls.at(-1)![1];
    expect(next[1].pv).toEqual(['d2d4', 'd7d5']);
  });

  it('rejects bound scores, malformed values, missing PVs, and out-of-range lines', () => {
    ready();
    engine.analyze(search);
    for (const line of [
      'info depth 8 score cp 40 lowerbound pv e2e4',
      'info depth 8 score cp NaN pv e2e4',
      'info depth 8 score mate Infinity pv e2e4',
      'info depth 8 score cp 40',
      'info depth 8 score cp 40 pv invalid',
      'info depth 8 multipv 4 score cp 40 pv e2e4',
      'info depth 8 multipv 0 score cp 40 pv e2e4',
    ])
      message(line);
    message({ data: 'not text' });
    expect(callbacks.onAnalysis).not.toHaveBeenCalled();
  });

  it('clears pending searches on stop and ignores canceled output', () => {
    ready();
    engine.analyze(search);
    engine.analyze({ ...search, fen: 'pending' });
    engine.stop();
    message('info depth 10 score cp 30 pv e2e4\nbestmove e2e4');
    expect(callbacks.onAnalysis).not.toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalledWith('position fen pending');
    engine.analyze(search);
    expect(worker.postMessage).toHaveBeenLastCalledWith('go depth 18');
  });

  it('reports startup timeouts and worker errors', () => {
    vi.advanceTimersByTime(15000);
    expect(callbacks.onError).toHaveBeenCalledWith(expect.any(Error));
    worker.onerror?.(new Event('error') as ErrorEvent);
    worker.onmessageerror?.(new MessageEvent('messageerror'));
    expect(callbacks.onError).toHaveBeenCalledTimes(3);
  });

  it('cancels its startup timeout and disconnects the worker on disposal', () => {
    const lateMessage = worker.onmessage!;
    engine.dispose();
    lateMessage.call(worker, { data: 'readyok' } as MessageEvent);
    vi.advanceTimersByTime(15000);
    expect(callbacks.onReady).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
    expect(worker.onmessage).toBeNull();
  });
});

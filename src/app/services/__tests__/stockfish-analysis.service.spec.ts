import { TestBed } from '@angular/core/testing';
import { captureException } from '@sentry/angular';

vi.hoisted(() => {
  vi.resetModules();
});
vi.mock('@sentry/angular', () => ({ captureException: vi.fn() }));

import { AnalyticsService } from '../analytics.service';
import { StockfishAnalysisService } from '../stockfish-analysis.service';

class MockWorker {
  public static instances: MockWorker[] = [];
  public onmessage: ((event: MessageEvent) => void) | null = null;
  public onerror: ((event: Event) => void) | null = null;
  public postMessage = vi.fn();
  public terminate = vi.fn();

  public constructor() {
    MockWorker.instances.push(this);
  }

  public simulateMessage(data: string) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

describe('StockfishAnalysisService', () => {
  let service: StockfishAnalysisService;
  let analytics: AnalyticsService;

  beforeEach(() => {
    MockWorker.instances = [];
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      writable: true,
      value: MockWorker,
    });
    TestBed.configureTestingModule({});
    service = TestBed.inject(StockfishAnalysisService);
    analytics = TestBed.inject(AnalyticsService);
    vi.clearAllMocks();
  });

  afterEach(() => {
    service.disable();
    Reflect.deleteProperty(globalThis, 'Worker');
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should have correct initial signal values', () => {
    expect(service.$enabled()).toBe(false);
    expect(service.$ready()).toBe(false);
    expect(service.$isAnalyzing()).toBe(false);
    expect(service.$result()).toEqual({
      evaluation: null,
      bestMove: null,
      pv: [],
      depth: 0,
    });
    expect(service.$depth()).toBe(18);
  });

  describe('setDepth', () => {
    it('should set depth', () => {
      service.setDepth(10);
      expect(service.$depth()).toBe(10);
    });

    it('should clamp depth to minimum 1', () => {
      service.setDepth(0);
      expect(service.$depth()).toBe(1);
      service.setDepth(-5);
      expect(service.$depth()).toBe(1);
    });

    it('should clamp depth to maximum 99', () => {
      service.setDepth(100);
      expect(service.$depth()).toBe(99);
      service.setDepth(200);
      expect(service.$depth()).toBe(99);
    });
  });

  describe('toggle', () => {
    it('should enable when disabled', () => {
      service.enable = vi.fn();
      service.toggle();
      expect(service.enable).toHaveBeenCalled();
    });

    it('should disable when enabled', () => {
      service.disable = vi.fn();
      service['$enabled'].set(true);
      service.toggle();
      expect(service.disable).toHaveBeenCalled();
    });
  });

  describe('enable', () => {
    it('should create a Worker and set $enabled to true', () => {
      service.enable();
      expect(service.$enabled()).toBe(true);
      expect(MockWorker.instances.length).toBe(1);
      expect(MockWorker.instances[0].postMessage).toHaveBeenCalledWith('uci');
    });

    it('should not create a new Worker if one already exists', () => {
      service.enable();
      service.enable();
      expect(MockWorker.instances.length).toBe(1);
    });
  });

  describe('disable', () => {
    beforeEach(() => {
      service.enable();
      vi.clearAllMocks();
    });

    it('reports disposal failures without interrupting cleanup', () => {
      const worker = MockWorker.instances[0];
      const error = new Error('Worker rejected quit');
      worker.postMessage.mockImplementation(() => {
        throw error;
      });

      expect(() => service.disable()).not.toThrow();
      expect(captureException).toHaveBeenCalledWith(error, {
        level: 'warning',
        tags: { engine: 'stockfish', operation: 'dispose' },
      });
      expect(worker.terminate).toHaveBeenCalled();
      expect(service.$enabled()).toBe(false);
      expect(service.$ready()).toBe(false);
      expect(service.$isAnalyzing()).toBe(false);
    });

    it('should terminate the Worker and reset signals', () => {
      const worker = MockWorker.instances[0];
      service.disable();
      expect(worker.postMessage).toHaveBeenCalledWith('quit');
      expect(worker.terminate).toHaveBeenCalled();
      expect(service.$enabled()).toBe(false);
      expect(service.$ready()).toBe(false);
      expect(service.$isAnalyzing()).toBe(false);
      expect(service.$result()).toEqual({
        evaluation: null,
        bestMove: null,
        pv: [],
        depth: 0,
      });
    });
  });

  describe('handleMessage', () => {
    it('should postMessage "isready" after receiving "uciok"', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      expect(worker.postMessage).toHaveBeenCalledWith('isready');
    });

    it('should set $ready to true after receiving "readyok"', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      expect(service.$ready()).toBe(true);
    });

    it('should not analyze position when not ready', () => {
      service.enable();
      service.analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      const worker = MockWorker.instances[0];
      expect(worker.postMessage).not.toHaveBeenCalledWith(expect.stringContaining('position fen'));
    });

    it('should analyze position when ready', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      service.analyzePosition(fen);
      expect(worker.postMessage).not.toHaveBeenCalledWith('stop');
      expect(worker.postMessage).toHaveBeenCalledWith(`position fen ${fen}`);
      expect(worker.postMessage).toHaveBeenCalledWith(`go depth ${service.$depth()}`);
      expect(service.$isAnalyzing()).toBe(true);
    });

    it('should set $isAnalyzing to false when receiving "bestmove"', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      service.analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      worker.simulateMessage('bestmove e2e4');
      expect(service.$isAnalyzing()).toBe(false);
    });

    it('tracks analysis start and stop when the engine completes', () => {
      const track = vi.spyOn(analytics, 'track');
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok\nreadyok');
      service.analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      worker.simulateMessage('bestmove e2e4');

      expect(track).toHaveBeenNthCalledWith(1, 'engine_analysis', {
        phase: 'started',
        search_mode: 'depth',
      });
      expect(track).toHaveBeenNthCalledWith(2, 'engine_analysis', { phase: 'stopped' });
    });

    it('tracks analysis stop when cancelled', () => {
      const track = vi.spyOn(analytics, 'track');
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok\nreadyok');
      service.analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      service.stopAnalysis();

      expect(track).toHaveBeenNthCalledWith(1, 'engine_analysis', {
        phase: 'started',
        search_mode: 'depth',
      });
      expect(track).toHaveBeenNthCalledWith(2, 'engine_analysis', { phase: 'stopped' });
    });

    it('should parse cp score from info line', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      service.analyzePosition(fen);
      worker.simulateMessage('info depth 10 score cp 50 pv e2e4 e7e5');
      expect(service.$result().evaluation).toEqual({ type: 'cp', value: 50 });
      expect(service.$result().depth).toBe(10);
    });

    it('should parse mate score from info line', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      service.analyzePosition(fen);
      worker.simulateMessage('info depth 10 score mate 3 pv e2e4');
      expect(service.$result().evaluation).toEqual({ type: 'mate', value: 3 });
    });

    it('should negate scores when it is black to move', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
      service.analyzePosition(fen);
      worker.simulateMessage('info depth 10 score cp 50 pv e7e5');
      expect(service.$result().evaluation).toEqual({ type: 'cp', value: -50 });
    });

    it('should parse UCI moves into SAN bestMove', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      service.analyzePosition(fen);
      worker.simulateMessage('info depth 10 score cp 50 pv e2e4 e7e5');
      expect(service.$result().bestMove).toEqual({ uci: 'e2e4', san: 'e4' });
    });

    it('reports invalid engine moves while preserving analysis results', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok\nreadyok');
      service.analyzePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

      worker.simulateMessage('info depth 10 score cp 50 pv e2e5');

      expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
        tags: { engine: 'stockfish', operation: 'convert-analysis-move' },
      });
      expect(service.$result().bestMove).toBeNull();
      expect(service.$result().evaluation).toEqual({ type: 'cp', value: 50 });
    });

    it('should ignore non-string data', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.onmessage?.({ data: 123 } as MessageEvent);
      expect(service.$result().evaluation).toBeNull();
    });

    it('should ignore lines not starting with info or not containing pv', () => {
      service.enable();
      const worker = MockWorker.instances[0];
      worker.simulateMessage('uciok');
      worker.simulateMessage('readyok');
      const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      service.analyzePosition(fen);
      worker.simulateMessage('info string some other info');
      expect(service.$result().evaluation).toBeNull();
    });
  });

  describe('cleanup', () => {
    it('should reset all signals when disable is called', () => {
      service.enable();
      expect(service.$enabled()).toBe(true);
      service.disable();
      expect(service.$enabled()).toBe(false);
      expect(service.$ready()).toBe(false);
      expect(service.$isAnalyzing()).toBe(false);
    });
  });

  describe('configurable analysis', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    let worker: MockWorker;

    beforeEach(() => {
      service.enable();
      worker = MockWorker.instances[0];
      worker.simulateMessage('uciok\nreadyok');
      service.analyzePosition(fen);
    });

    it('restarts with time limits and candidate line settings', () => {
      service.setSearchMode('time');
      service.setSearchTime(3000);
      service.setMultiPV(3);
      worker.simulateMessage('bestmove e2e4');
      expect(worker.postMessage).toHaveBeenCalledWith('setoption name MultiPV value 3');
      expect(worker.postMessage).toHaveBeenLastCalledWith('go movetime 3000');
      worker.simulateMessage('info depth 8 multipv 2 score cp 20 pv d2d4');
      expect(service.$result().evaluation).toBeNull();
      worker.simulateMessage('info depth 9 multipv 1 score cp 30 pv e2e4');
      expect(service.$lines().map((line) => line.bestMove?.san)).toEqual(['e4', 'd4']);
      expect(service.$result().evaluation).toEqual({ type: 'cp', value: 30 });
    });

    it('clears old results and ignores old search output during navigation', () => {
      worker.simulateMessage('info depth 8 score cp 20 pv e2e4');
      const blackFen = fen.replace(' w ', ' b ');
      service.analyzePosition(blackFen);
      expect(service.$result().evaluation).toBeNull();
      expect(service.$lines()).toEqual([]);
      worker.simulateMessage('info depth 9 score cp 40 pv d2d4');
      expect(service.$result().evaluation).toBeNull();
      worker.simulateMessage('bestmove e2e4\ninfo depth 10 score mate -3 pv e7e5');
      expect(service.$result().evaluation).toEqual({ type: 'mate', value: 3 });
      expect(service.$result().bestMove?.san).toBe('e5');
      expect(service.$isAnalyzing()).toBe(true);
    });

    it('validates settings and preserves them across disable/enable', () => {
      service.setDepth(NaN);
      service.setSearchTime(Infinity);
      service.setMultiPV(100);
      expect(service.$depth()).toBe(18);
      expect(service.$searchTime()).toBe(2000);
      expect(service.$multiPV()).toBe(5);
      service.setDepth(12.7);
      service.setSearchTime(0);
      service.setMultiPV(-2);
      service.setSearchMode('invalid');
      expect(service.$depth()).toBe(13);
      expect(service.$searchTime()).toBe(500);
      expect(service.$multiPV()).toBe(1);
      expect(service.$searchMode()).toBe('depth');
      service.disable();
      service.enable();
      expect(service.$depth()).toBe(13);
    });

    it('shows a recoverable worker error and ignores late output after disable', () => {
      worker.simulateMessage('id name Stockfish Test');
      expect(service.$engineName()).toBe('Stockfish Test');
      const lateMessage = worker.onmessage;
      worker.onerror?.(new Event('error'));
      expect(service.$enabled()).toBe(false);
      expect(service.$error()).toContain('Enable it to try again');
      expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
        tags: { engine: 'stockfish', operation: 'worker' },
      });
      lateMessage?.({ data: 'readyok' } as MessageEvent);
      expect(service.$ready()).toBe(false);
      service.enable();
      expect(service.$error()).toBeNull();
    });
  });
});

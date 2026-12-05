export interface EngineSearch {
  fen: string;
  limit: { type: 'depth' | 'time'; value: number };
  multiPV: number;
}

export interface EngineVariation {
  rank: number;
  evaluation: { type: 'cp' | 'mate'; value: number };
  depth: number;
  pv: string[];
}

export interface EngineCallbacks {
  onReady: () => void;
  onName: (name: string) => void;
  onSearching: (searching: boolean) => void;
  onAnalysis: (fen: string, lines: EngineVariation[]) => void;
  onError: (error: Error) => void;
}

export class UciEngine {
  private ready = false;
  private disposed = false;
  private searching = false;
  private pending: EngineSearch | null = null;
  private active: EngineSearch | null = null;
  private lines = new Map<number, EngineVariation>();
  private startupTimer: ReturnType<typeof setTimeout>;

  constructor(
    private worker: Worker,
    private callbacks: EngineCallbacks,
  ) {
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!this.disposed && typeof data === 'string') {
        for (const line of data.split('\n')) this.handleLine(line.trim());
      }
    };
    worker.onerror = () => this.fail('The local engine failed to load. Enable it to try again.');
    worker.onmessageerror = () =>
      this.fail('The local engine returned an unreadable response. Enable it to try again.');
    this.startupTimer = setTimeout(
      () => this.fail('The local engine did not start. Enable it to try again.'),
      15000,
    );
    worker.postMessage('uci');
  }

  public analyze(search: EngineSearch): void {
    if (this.disposed) return;
    this.pending = { ...search, limit: { ...search.limit } };
    if (this.searching) this.worker.postMessage('stop');
    else this.startPending();
  }

  public stop(): void {
    this.pending = null;
    this.active = null;
    this.lines.clear();
    if (this.searching) this.worker.postMessage('stop');
    this.callbacks.onSearching(false);
  }

  public dispose(): void {
    this.disposed = true;
    clearTimeout(this.startupTimer);
    this.pending = null;
    this.active = null;
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    try {
      this.worker.postMessage('quit');
    } finally {
      this.worker.terminate();
    }
  }

  private fail(message: string): void {
    if (!this.disposed) this.callbacks.onError(new Error(message));
  }

  private startPending(): void {
    if (!this.ready || this.searching || !this.pending || this.disposed) return;
    this.active = this.pending;
    this.pending = null;
    this.lines.clear();
    this.searching = true;
    this.callbacks.onSearching(true);
    this.worker.postMessage(`setoption name MultiPV value ${this.active.multiPV}`);
    this.worker.postMessage(`position fen ${this.active.fen}`);
    const { type, value } = this.active.limit;
    this.worker.postMessage(`go ${type === 'time' ? 'movetime' : 'depth'} ${value}`);
  }

  private handleLine(line: string): void {
    if (line.startsWith('id name ')) {
      this.callbacks.onName(line.slice(8));
      return;
    }
    if (line === 'uciok') {
      this.worker.postMessage('ucinewgame');
      this.worker.postMessage('isready');
      return;
    }
    if (line === 'readyok' && !this.ready) {
      clearTimeout(this.startupTimer);
      this.ready = true;
      this.callbacks.onReady();
      this.startPending();
      return;
    }
    if (line.startsWith('bestmove ') && this.searching) {
      this.searching = false;
      if (this.pending) this.startPending();
      else this.callbacks.onSearching(false);
      return;
    }
    if (!line.startsWith('info ') || !this.searching || this.pending || !this.active) return;
    const tokens = line.split(/\s+/);
    if (tokens.includes('lowerbound') || tokens.includes('upperbound')) return;
    const number = (key: string): number | null => {
      const index = tokens.indexOf(key);
      if (index < 0 || !/^-?\d+$/.test(tokens[index + 1] ?? '')) return null;
      const value = Number(tokens[index + 1]);
      return Number.isSafeInteger(value) ? value : null;
    };
    const rank = number('multipv') ?? 1;
    const depth = number('depth');
    const scoreIndex = tokens.indexOf('score');
    const type = tokens[scoreIndex + 1];
    const value = number(type);
    const pvIndex = tokens.indexOf('pv');
    if (
      rank < 1 ||
      rank > this.active.multiPV ||
      depth === null ||
      depth < 0 ||
      scoreIndex < 0 ||
      (type !== 'cp' && type !== 'mate') ||
      value === null ||
      pvIndex < 0
    )
      return;
    const pv = tokens.slice(pvIndex + 1);
    if (!pv.length || !pv.every((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))) return;
    this.lines.set(rank, { rank, evaluation: { type, value }, depth, pv });
    this.callbacks.onAnalysis(
      this.active.fen,
      [...this.lines.values()]
        .sort((a, b) => a.rank - b.rank)
        .map((variation) => ({
          ...variation,
          evaluation: { ...variation.evaluation },
          pv: [...variation.pv],
        })),
    );
  }
}

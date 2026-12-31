import { Injectable, signal, DestroyRef, inject, untracked } from '@angular/core';
import { captureException } from '@sentry/angular';
import { Chess } from 'chess.js';

import { UciEngine, type EngineVariation } from '../utils/uci-engine';
import { AnalyticsService } from './analytics.service';

export interface AnalysisResult {
  evaluation: { type: 'cp' | 'mate'; value: number } | null;
  bestMove: { uci: string; san: string } | null;
  pv: string[];
  depth: number;
}

export interface AnalysisLine extends AnalysisResult {
  rank: number;
}

const emptyResult = (): AnalysisResult => ({
  evaluation: null,
  bestMove: null,
  pv: [],
  depth: 0,
});

@Injectable({ providedIn: 'root' })
export class StockfishAnalysisService {
  private destroyRef = inject(DestroyRef);
  private analytics = inject(AnalyticsService);
  private analysisEventActive = false;

  public $enabled = signal(false);
  public $ready = signal(false);
  public $isAnalyzing = signal(false);
  public $result = signal<AnalysisResult>(emptyResult());
  public $lines = signal<AnalysisLine[]>([]);
  public $engineName = signal('Stockfish');
  public $error = signal<string | null>(null);
  public $depth = signal(18);
  public $searchMode = signal<'depth' | 'time'>('depth');
  public $searchTime = signal(2000);
  public $multiPV = signal(1);

  private engine: UciEngine | null = null;
  private analyzedFen: string | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.disable());
  }

  public enable(): void {
    if (this.engine) return;
    this.$error.set(null);
    this.$enabled.set(true);
    try {
      this.engine = new UciEngine(new Worker('/assets/stockfish/stockfish.js'), {
        onReady: () => this.$ready.set(true),
        onName: (name) => this.$engineName.set(name),
        onSearching: (searching) => {
          this.$isAnalyzing.set(searching);
          if (!searching && this.analysisEventActive) {
            this.analysisEventActive = false;
            this.analytics.track('engine_analysis', { phase: 'stopped' });
          }
        },
        onAnalysis: (fen, variations) => {
          if (fen !== this.analyzedFen) return;
          const lines = variations.map((line) => this.toAnalysisLine(fen, line));
          this.$lines.set(lines);
          const first = lines.find((line) => line.rank === 1);
          if (first) {
            this.$result.set({
              evaluation: first.evaluation,
              bestMove: first.bestMove,
              pv: first.pv,
              depth: first.depth,
            });
          }
        },
        onError: (error) => {
          captureException(error, { tags: { engine: 'stockfish', operation: 'worker' } });
          this.disable();
          this.$error.set(error.message);
        },
      });
    } catch (error) {
      captureException(error, { tags: { engine: 'stockfish', operation: 'enable' } });
      this.disable();
      this.$error.set('The local engine failed to load. Enable it to try again.');
    }
  }

  public disable(): void {
    try {
      this.engine?.dispose();
    } catch (error) {
      captureException(error, {
        level: 'warning',
        tags: { engine: 'stockfish', operation: 'dispose' },
      });
    }
    this.engine = null;
    this.stopAnalysis();
    this.$ready.set(false);
    this.$enabled.set(false);
    this.$engineName.set('Stockfish');
  }

  public toggle(): void {
    this.$enabled() ? this.disable() : this.enable();
  }

  public setDepth(depth: number): void {
    this.$depth.set(this.clamp(depth, 1, 99, 18));
    this.restart();
  }

  public setSearchMode(mode: string): void {
    if (mode !== 'depth' && mode !== 'time') return;
    this.$searchMode.set(mode);
    this.restart();
  }

  public setSearchTime(milliseconds: number): void {
    this.$searchTime.set(this.clamp(milliseconds, 500, 10000, 2000));
    this.restart();
  }

  public setMultiPV(count: number): void {
    this.$multiPV.set(this.clamp(count, 1, 5, 1));
    this.restart();
  }

  public stopAnalysis(): void {
    this.analyzedFen = null;
    if (this.analysisEventActive) {
      this.analysisEventActive = false;
      this.analytics.track('engine_analysis', { phase: 'stopped' });
    }
    this.engine?.stop();
    this.$isAnalyzing.set(false);
    this.$result.set(emptyResult());
    this.$lines.set([]);
  }

  public analyzePosition(fen: string): void {
    // Do not subscribe a caller's effect to result/settings reads inside this method.
    untracked(() => {
      if (!this.engine || !this.$enabled() || !this.$ready()) return;
      this.stopAnalysis();
      this.analyzedFen = fen;
      this.analysisEventActive = true;
      this.analytics.track('engine_analysis', {
        phase: 'started',
        search_mode: this.$searchMode(),
      });
      this.$result.set(emptyResult());
      this.$lines.set([]);
      this.engine.analyze({
        fen,
        limit: {
          type: this.$searchMode(),
          value: this.$searchMode() === 'depth' ? this.$depth() : this.$searchTime(),
        },
        multiPV: this.$multiPV(),
      });
    });
  }

  private restart(): void {
    if (this.analyzedFen) this.analyzePosition(this.analyzedFen);
  }

  private clamp(value: number, min: number, max: number, fallback: number): number {
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  }

  private toAnalysisLine(fen: string, line: EngineVariation): AnalysisLine {
    const sign = fen.split(' ')[1] === 'b' ? -1 : 1;
    let bestMove: AnalysisResult['bestMove'] = null;
    const uci = line.pv[0];
    try {
      const move = new Chess(fen).move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.slice(4, 5),
      });
      if (move) bestMove = { uci, san: move.san };
    } catch (error) {
      captureException(error, {
        tags: { engine: 'stockfish', operation: 'convert-analysis-move' },
      });
    }
    return {
      rank: line.rank,
      evaluation: { type: line.evaluation.type, value: line.evaluation.value * sign },
      bestMove,
      pv: line.pv,
      depth: line.depth,
    };
  }
}

import {
  Component,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  inject,
  signal,
  computed,
  OnInit,
  effect,
  viewChild,
  ElementRef,
  afterRenderEffect,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { BookSettingsDialogComponent } from '@components/+opening-explorer/components/book-settings-dialog/book-settings-dialog.component';
import { ChessBoardComponent } from '@components/chessboard/chessboard.component';
import { GameFetchPanelComponent } from '@components/game-fetch-panel/game-fetch-panel.component';
import { MoveNavigationComponent } from '@components/move-navigation/move-navigation.component';
import { MovesTableComponent } from '@components/moves-table/moves-table.component';
import { Store } from '@ngrx/store';
import { captureException } from '@sentry/angular';
import { Chess } from 'chess.js';
import type { DrawShape } from 'chessground/draw';

import { Platform } from '@enums';
import type { Game, LichessGameParameters } from '@model';
import type { ExplorerMove, CompareInfo, OpeningBookConfig } from '@model/opening-explorer.model';
import {
  LichessService,
  ChessComService,
  OpeningGraphService,
  OpeningBookService,
  OpeningManagerService,
  StockfishAnalysisService,
  SeoService,
  SoundService,
} from '@services';
import { AnalyticsService } from '@services/analytics.service';
import {
  selectPlatform,
  selectPlayerColor,
  selectFromDate,
  selectToDate,
  selectTimeControls,
  selectBookMoves,
  ExplorerActions,
} from '@state';
import { mapGameToTimeControlKey, timeControlsToPerfType } from '@utils';

import { RouteReactivatable } from '../../route-reuse-strategy';
import { SEO_PAGES } from '../../seo-pages';

@Component({
  selector: 'cr-opening-explorer',
  imports: [
    GameFetchPanelComponent,
    MatTooltipModule,
    ChessBoardComponent,
    MovesTableComponent,
    MoveNavigationComponent,
    MatIconModule,
    MatButtonModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opening-explorer.component.html',
  styleUrl: './opening-explorer.component.scss',
  host: {
    '(document:keydown)': 'onKeydown($event)',
    '(document:pointerdown)': 'onPointerdown($event)',
  },
})
export class OpeningExplorerComponent implements OnInit, RouteReactivatable {
  private seo = inject(SeoService);
  private lichessService = inject(LichessService);
  private chessComService = inject(ChessComService);
  private graph = inject(OpeningGraphService);
  private bookService = inject(OpeningBookService);
  private manager = inject(OpeningManagerService);
  private store = inject(Store);
  private dialog = inject(MatDialog);
  private stockfish = inject(StockfishAnalysisService);
  private sound = inject(SoundService);
  private analytics = inject(AnalyticsService);
  private cdr = inject(ChangeDetectorRef);

  public $username = signal('');
  public $usernameInvalid = signal(false);
  private $platform = this.store.selectSignal(selectPlatform);
  private $playerColor = this.store.selectSignal(selectPlayerColor);
  private $fromDate = this.store.selectSignal(selectFromDate);
  private $toDate = this.store.selectSignal(selectToDate);
  private $timeControls = this.store.selectSignal(selectTimeControls);

  public $isButtonDisabled = computed(() => this.$isLoading() || !this.$username().trim());
  public $isLoading = signal(false);
  public $gameCount = signal(0);
  public $gamesAnalyzed = signal(0);
  public $totalGames = signal(0);
  public $loaded = signal(false);
  public $successVersion = signal(0);
  public $activeTab = signal<'moves' | 'book' | 'analysis'>('moves');

  public $engineEnabled = this.stockfish.$enabled;
  public $engineReady = this.stockfish.$ready;
  public $isAnalyzing = this.stockfish.$isAnalyzing;
  public $analysisResult = this.stockfish.$result;
  public $analysisDepth = this.stockfish.$depth;
  public $analysisLines = this.stockfish.$lines;
  public $engineName = this.stockfish.$engineName;
  public $engineError = this.stockfish.$error;
  public $searchMode = this.stockfish.$searchMode;
  public $searchTime = this.stockfish.$searchTime;
  public $multiPV = this.stockfish.$multiPV;
  public readonly DEPTH_OPTIONS = [8, 12, 16, 18, 20, 24, 30];
  public $bookMoves = this.store.selectSignal(selectBookMoves);
  public $highlightedMove = signal<ExplorerMove | null>(null);
  public $soundEnabled = this.sound.enabled;
  public $boardHeight = signal<number | null>(null);
  private boardSection = viewChild<ElementRef<HTMLElement>>('boardSection');

  constructor() {
    afterRenderEffect((onCleanup) => {
      const board = this.boardSection()?.nativeElement;
      if (!board) return;
      const updateHeight = () => {
        const height = board.getBoundingClientRect().height;
        if (height > 0) this.$boardHeight.set(height);
      };
      updateHeight();
      const observer = new ResizeObserver(updateHeight);
      observer.observe(board);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      const fen = this.$fen();
      const ready = this.stockfish.$ready();
      const engineOn = this.$engineEnabled();
      if (this.$activeTab() === 'analysis' && fen && engineOn && ready) {
        this.stockfish.analyzePosition(fen);
      }
    });
  }

  public ngOnInit(): void {
    this.updateSeo();
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onRouteReactivated(): void {
    this.updateSeo();
  }

  private updateSeo(): void {
    this.seo.setSeo(SEO_PAGES.explorer, '/explorer');
  }

  public $progress = computed(() => {
    const total = this.$totalGames();
    const analyzed = this.$gamesAnalyzed();
    if (total === 0) {
      const received = this.$gameCount();
      return received > 0 ? Math.round((analyzed / received) * 100) : 0;
    }
    return Math.min(Math.round((analyzed / total) * 100), 100);
  });

  public $fen = computed(() => this.manager.fen());
  public $plys = this.manager.line;
  public $moveNodes = this.manager.nodes;
  public $activeNodeId = this.manager.currentId;
  public $continuations = this.manager.continuations;
  public $pickerOpen = signal(false);
  public $selectedContinuation = signal(0);
  public $currentIndex = computed(() => this.manager.currentIndex());
  public $orientation = signal<'white' | 'black'>('white');

  public flipBoard(): void {
    this.$orientation.update((o) => (o === 'white' ? 'black' : 'white'));
  }
  public $turnColor = computed(() => {
    try {
      const chess = new Chess(this.$fen());
      return chess.turn() === 'w' ? 'white' : 'black';
    } catch (error) {
      captureException(error, {
        tags: { component: 'OpeningExplorerComponent', operation: 'resolve-turn-color' },
      });
      return 'white';
    }
  });
  public $lastMove = computed(() => {
    const plys = this.$plys();
    const idx = this.$currentIndex();
    if (idx > 0 && idx < plys.length) {
      const m = plys[idx]?.move;
      if (m) return [m.from, m.to] as [string, string];
    }
    return null;
  });

  private $playerMoves = computed<ExplorerMove[]>(() => {
    this.$loaded();
    if (!this.graph.hasMoves) return [];
    const moves = this.graph.movesForFen(this.$fen());
    return moves ?? [];
  });

  public $bookMovesList = computed(() => {
    const bm = this.$bookMoves();
    if (bm.fetch !== 'success' || !bm.moves) return [];
    return bm.moves.map((m) => {
      const chess = new Chess(this.$fen());
      let orig = '',
        dest = '';
      try {
        const mv = chess.move(m.san, { strict: false });
        if (mv) {
          orig = mv.from;
          dest = mv.to;
        }
      } catch (error) {
        captureException(error, {
          tags: { component: 'OpeningExplorerComponent', operation: 'resolve-book-move' },
        });
        /* skip */
      }
      return {
        san: m.san,
        orig,
        dest,
        moveCount: m.moveCount,
        details: m.details,
        level: 1,
      } satisfies ExplorerMove;
    });
  });

  public $mergedMoves = computed<ExplorerMove[]>(() => {
    const playerMoves = this.$playerMoves();
    const bookMoves = this.$bookMovesList();
    if (this.$activeTab() === 'book') return bookMoves;

    const bookMap = new Map<string, ExplorerMove>();
    for (const bm of bookMoves) bookMap.set(bm.san, bm);

    return playerMoves.map((pm) => {
      const bookMatch = bookMap.get(pm.san);
      if (!bookMatch) return pm;
      const compareTo: CompareInfo = {
        bookScore: score(bookMatch),
        userScore: score(pm),
        values: values(pm),
      };
      return { ...pm, compareTo };
    });
  });

  public $arrows = computed<DrawShape[]>(() => {
    const moves = this.$activeTab() === 'book' ? this.$bookMovesList() : this.$playerMoves();
    const highlight = this.$highlightedMove();
    const shapes: DrawShape[] = [];

    if (highlight && highlight.orig && highlight.dest) {
      shapes.push({
        orig: highlight.orig as DrawShape['orig'],
        dest: highlight.dest as DrawShape['dest'],
        brush: 'blue',
      });
    }

    const turn = this.$turnColor();
    for (const m of moves.slice(0, 4)) {
      if (!m.orig || !m.dest) continue;
      if (highlight && this.$activeTab() === 'book') continue;
      if (highlight && highlight.san === m.san) continue;
      const brush =
        turn === 'white'
          ? (['blue', 'paleBlue', 'paleGreen', 'green'][m.level] ?? 'blue')
          : (['blue', 'paleRed', 'paleRed', 'red'][m.level] ?? 'red');
      shapes.push({ orig: m.orig as DrawShape['orig'], dest: m.dest as DrawShape['dest'], brush });
    }
    return shapes;
  });

  public async fetchGames(): Promise<void> {
    const username = this.$username().trim();

    this.$isLoading.set(true);
    this.$usernameInvalid.set(false);
    this.$loaded.set(false);
    this.$gameCount.set(0);
    this.$gamesAnalyzed.set(0);
    this.$totalGames.set(0);
    this.graph.clear();
    this.bookService.clearCache();
    this.manager.reset();
    this.$pickerOpen.set(false);
    this.$highlightedMove.set(null);
    this.analytics.track('games_fetch', {
      source: 'explorer',
      phase: 'started',
      platform: this.$platform(),
    });

    try {
      const platform = this.$platform();
      if (platform === Platform.Lichess) {
        const profile = await this.lichessService.profile(username);
        this.$totalGames.set(profile.counts?.all ?? 0);
      } else {
        const profile = await this.chessComService.profile(username);
        this.$totalGames.set(profile.counts?.all ?? 0);
      }
    } catch {
      this.$totalGames.set(0);
      this.$usernameInvalid.set(true);
      this.$isLoading.set(false);
      this.cdr.markForCheck();
      this.analytics.track('games_fetch', {
        source: 'explorer',
        phase: 'completed',
        platform: this.$platform(),
        game_count: 0,
        analyzed_count: 0,
      });
      return;
    }

    const filterColor = this.$playerColor();
    const fromDate = this.$fromDate();
    const toDate = this.$toDate();
    const timeControls = this.$timeControls();

    const since = fromDate ? new Date(fromDate).getTime() : undefined;
    const until = toDate ? new Date(toDate).getTime() + 86_400_000 - 1 : undefined;
    const perfType = timeControlsToPerfType(timeControls);

    try {
      if (this.$platform() === Platform.Lichess) {
        const onGame = (game: Game) => {
          this.$gameCount.update((c) => c + 1);
          const playerColor = this.resolvePlayerColor(game);
          this.graph.addGame(game, playerColor);
          this.$gamesAnalyzed.update((c) => c + 1);
        };
        await this.lichessService.playerGames(username, onGame, {
          opening: true,
          since,
          until,
          perfType,
          color: filterColor,
        } as LichessGameParameters);
      } else {
        const onGame = (game: Game) => {
          this.$gameCount.update((c) => c + 1);

          const playerColor = this.resolvePlayerColor(game);
          if (playerColor !== filterColor) return;

          if (fromDate && game.timestamp < new Date(fromDate).getTime()) return;
          if (toDate) {
            const toEnd = new Date(toDate);
            toEnd.setHours(23, 59, 59, 999);
            if (game.timestamp > toEnd.getTime()) return;
          }

          const tcKey = mapGameToTimeControlKey(game.timeControl);
          if (tcKey && !timeControls[tcKey]) return;

          this.graph.addGame(game, playerColor);
          this.$gamesAnalyzed.update((c) => c + 1);
        };
        await this.chessComService.playerGames(username, onGame, { since, until });
      }
    } catch (error) {
      console.error('Error fetching games:', error);
      captureException(error, {
        tags: {
          component: 'OpeningExplorerComponent',
          operation: 'fetch-games',
          platform: this.$platform(),
        },
      });
    }

    this.$loaded.set(true);
    this.analytics.track('games_fetch', {
      source: 'explorer',
      phase: 'completed',
      platform: this.$platform(),
      game_count: this.$gameCount(),
      analyzed_count: this.$gamesAnalyzed(),
    });
    this.$successVersion.update((value) => value + 1);
    this.$isLoading.set(false);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  private resolvePlayerColor(game: Game): string {
    const name = this.$username().trim().toLowerCase();
    if (game.players.white.username?.toLowerCase() === name) return 'white';
    if (game.players.black.username?.toLowerCase() === name) return 'black';
    return 'white';
  }

  public onBoardMove(san: string): void {
    this.$pickerOpen.set(false);
    const chess = new Chess(this.$fen());
    const move = chess.move(san, { strict: false });
    if (!move) return;
    this.manager.addPly(chess.fen(), { from: move.from, to: move.to, san: move.san });
    this.sound.playForSan(move.san);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onTableMove(move: ExplorerMove): void {
    this.onBoardMove(move.san);
  }

  public onNavigateTo(index: number): void {
    this.$pickerOpen.set(false);
    const ply = this.manager.moveTo(index);
    if (ply?.move) this.sound.playForSan(ply.move.san);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onGoForward(): void {
    if (this.$pickerOpen()) {
      this.onChooseContinuation(this.$selectedContinuation());
      return;
    }
    if (this.$continuations().length > 1) {
      this.$selectedContinuation.set(0);
      this.$pickerOpen.set(true);
      return;
    }
    const ply = this.manager.moveForward();
    if (ply?.move) this.sound.playForSan(ply.move.san);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onGoBack(): void {
    this.$pickerOpen.set(false);
    const ply = this.manager.moveBack();
    if (ply?.move) this.sound.playForSan(ply.move.san);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onReset(): void {
    this.$pickerOpen.set(false);
    this.manager.moveToNode(0);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onNavigateNode(id: number): void {
    this.$pickerOpen.set(false);
    const node = this.manager.moveToNode(id);
    if (node?.move) this.sound.playForSan(node.move.san);
    this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
  }

  public onChooseContinuation(index: number): void {
    const node = this.$continuations()[index];
    if (node) this.onNavigateNode(node.id);
  }

  public onRemoveNode(id: number): void {
    this.$pickerOpen.set(false);
    if (this.manager.removeNode(id)) {
      this.$highlightedMove.set(null);
      this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
    }
  }

  public onPromoteNode(id: number): void {
    this.$pickerOpen.set(false);
    this.manager.promoteNode(id);
  }

  public onGoEnd(): void {
    const end = this.manager.line().at(-1);
    if (end) this.onNavigateNode(end.id);
  }

  public onHighlightMove(move: ExplorerMove | null): void {
    this.$highlightedMove.set(move);
  }

  public toggleSound(): void {
    this.sound.toggle();
  }

  public switchTab(tab: 'moves' | 'book' | 'analysis'): void {
    this.$activeTab.set(tab);
    if (tab !== 'analysis') this.stockfish.stopAnalysis();
  }

  public toggleEngine(): void {
    const enabling = !this.$engineEnabled();
    this.stockfish.toggle();
    if (enabling) this.analytics.track('explorer_engine_enabled');
  }

  public onDepthChange(event: Event): void {
    const value = parseInt((event.target as HTMLSelectElement).value, 10);
    this.stockfish.setDepth(value);
  }

  public onSearchModeChange(event: Event): void {
    this.stockfish.setSearchMode((event.target as HTMLSelectElement).value);
  }

  public onSearchTimeChange(event: Event): void {
    this.stockfish.setSearchTime(Number((event.target as HTMLSelectElement).value));
  }

  public onMultiPVChange(event: Event): void {
    this.stockfish.setMultiPV(Number((event.target as HTMLSelectElement).value));
  }

  public evalScore(result: { evaluation: { type: string; value: number } | null }): number {
    if (!result.evaluation) return 0;
    return result.evaluation.type === 'mate'
      ? result.evaluation.value > 0
        ? 999
        : -999
      : result.evaluation.value;
  }

  public evalText(result: { evaluation: { type: string; value: number } | null }): string {
    if (!result.evaluation) return '';
    if (result.evaluation.type === 'mate') {
      return `M${Math.abs(result.evaluation.value)}`;
    }
    const cp = result.evaluation.value;
    const sign = cp > 0 ? '+' : '';
    return `${sign}${(cp / 100).toFixed(2)}`;
  }

  public evalFlexWhite(result: { evaluation: { type: string; value: number } | null }): number {
    const score = this.evalScore(result);
    const clamped = Math.max(-500, Math.min(500, score));
    return 50 + (clamped / 500) * 50;
  }

  public evalFlexBlack(result: { evaluation: { type: string; value: number } | null }): number {
    return 100 - this.evalFlexWhite(result);
  }

  public pvSan(fen: string, pv: string[], index: number): string {
    try {
      const chess = new Chess(fen);
      let san = '';
      for (let i = 0; i <= index && i < pv.length; i++) {
        const uci = pv[i];
        const m = chess.move({
          from: uci.substring(0, 2),
          to: uci.substring(2, 4),
          promotion: uci.substring(4, 5),
        });
        if (i === index) san = m?.san ?? uci;
      }
      return san;
    } catch (error) {
      captureException(error, {
        tags: { component: 'OpeningExplorerComponent', operation: 'convert-pv-to-san' },
      });
      return pv[index] ?? '';
    }
  }

  public openBookSettings(): void {
    const ref = this.dialog.open(BookSettingsDialogComponent, {
      data: { ...this.bookService.config() },
      width: '32rem',
    });

    ref.afterClosed().subscribe((result: OpeningBookConfig | undefined) => {
      if (!result) return;
      this.bookService.updateConfig(result);
      this.store.dispatch(ExplorerActions.fetchBook({ fen: this.$fen() }));
    });
  }

  public onKeydown(event: KeyboardEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      target?.closest(
        'input, textarea, select, [contenteditable], [role="dialog"], [role="slider"], [role="menu"]',
      ) ||
      this.dialog.openDialogs.length
    )
      return;
    if (this.$pickerOpen() && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const count = this.$continuations().length;
      this.$selectedContinuation.update(
        (i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + count) % count,
      );
    } else if (event.key === 'Escape') {
      this.$pickerOpen.set(false);
    } else if (
      event.key === 'Enter' &&
      this.$pickerOpen() &&
      (!target?.closest('button') || target.closest('.continuations__choice'))
    ) {
      event.preventDefault();
      this.onChooseContinuation(this.$selectedContinuation());
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.onReset();
    } else if (event.key === 'End') {
      event.preventDefault();
      this.onGoEnd();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.onGoBack();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (!event.repeat) this.onGoForward();
    }
  }

  public onPointerdown(event: PointerEvent): void {
    if (event.target instanceof Element && !event.target.closest('cr-move-navigation')) {
      this.$pickerOpen.set(false);
    }
  }
}

function score(move: ExplorerMove): number {
  const d = move.details;
  if (d.count === 0) return 0;
  return ((d.whiteWins + d.draws / 2) / d.count) * 100;
}

function values(move: ExplorerMove): [number, number] {
  const d = move.details;
  if (d.count === 0) return [0, 0];
  return [(d.whiteWins / d.count) * 100, ((d.whiteWins + d.draws) / d.count) * 100];
}

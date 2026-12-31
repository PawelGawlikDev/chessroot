import {
  Component,
  inject,
  ChangeDetectionStrategy,
  signal,
  computed,
  ChangeDetectorRef,
  OnInit,
} from '@angular/core';
import { GameFetchPanelComponent } from '@components/game-fetch-panel/game-fetch-panel.component';
import { Store } from '@ngrx/store';
import { captureException } from '@sentry/angular';

import { ACHIEVEMENTS_METADATA, ACHIEVEMENT_CATEGORIES, AchievementMetadata } from '@achievements';
import { Platform } from '@enums';
import { Game, BATCH_SIZE, GameTrophy, CategoryResult, AchievementResult } from '@model';
import { LichessService, GameCheckerService, SeoService, ChessComService } from '@services';
import { AnalyticsService } from '@services/analytics.service';
import { selectPlatform, selectFromDate, selectToDate, selectTimeControls } from '@state';
import { mapGameToTimeControlKey, timeControlsToPerfType } from '@utils';

import { RouteReactivatable } from '../../route-reuse-strategy';
import { SEO_PAGES } from '../../seo-pages';
import { AchievementCategoryComponent } from './components/achievement-category/achievement-category.component';

@Component({
  selector: 'cr-achievements',
  imports: [GameFetchPanelComponent, AchievementCategoryComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './achievements.component.html',
  styleUrl: './achievements.component.scss',
})
export class AchievementsComponent implements OnInit, RouteReactivatable {
  private seo = inject(SeoService);
  private lichessService = inject(LichessService);
  private chessComService = inject(ChessComService);
  private gameChecker = inject(GameCheckerService);
  private cdr = inject(ChangeDetectorRef);
  private store = inject(Store);
  private analytics = inject(AnalyticsService);

  public ngOnInit(): void {
    this.updateSeo();
  }

  public onRouteReactivated(): void {
    this.updateSeo();
  }

  private updateSeo(): void {
    this.seo.setSeo(SEO_PAGES.achievements, '/achievements');
  }

  public $username = signal('');
  public $usernameInvalid = signal(false);
  private $platform = this.store.selectSignal(selectPlatform);
  private $fromDate = this.store.selectSignal(selectFromDate);
  private $toDate = this.store.selectSignal(selectToDate);
  private $timeControls = this.store.selectSignal(selectTimeControls);

  public $isLoading = signal(false);
  public $isButtonDisabled = computed(() => this.$isLoading() || !this.$username().trim());
  public $gameCount = signal(0);
  public $gamesAnalyzed = signal(0);
  public $totalGames = signal(0);
  public $positionCount = signal(0);
  public $successVersion = signal(0);
  private $results = signal<Map<string, GameTrophy[]>>(new Map());
  public $expandedAchievements = signal<Set<string>>(new Set());

  private readonly achievementKeys = Object.keys(ACHIEVEMENTS_METADATA);

  private gameBuffer: Game[] = [];
  private isProcessing = false;
  private workers: Array<{ worker: Worker; reject?: (reason?: unknown) => void } | undefined> = [];
  private readonly workerCount =
    typeof navigator === 'undefined'
      ? 1
      : Math.max(1, Math.min(4, Math.ceil(navigator.hardwareConcurrency / 2) || 1));

  public $progress = computed(() => {
    const total = this.$totalGames();
    const analyzed = this.$gamesAnalyzed();
    if (total === 0) {
      const received = this.$gameCount();
      return received > 0 ? Math.round((analyzed / received) * 100) : 0;
    }
    return Math.min(Math.round((analyzed / total) * 100), 100);
  });

  private $totalTrophies = computed(() => {
    let total = 0;
    this.$results().forEach((trophies) => {
      total += trophies.length;
    });
    return total;
  });

  private $totalAchievementTypes = computed(() => {
    let count = 0;
    this.$results().forEach((trophies) => {
      if (trophies.length > 0) count++;
    });
    return count;
  });

  public $summary = computed(() => {
    const total = this.$totalTrophies();
    const types = this.$totalAchievementTypes();
    if (total === 0) return '';
    return `<h3>You have <strong>${total}</strong> ${total === 1 ? 'Trophy' : 'Trophies'} across <strong>${types}</strong> ${types === 1 ? 'category' : 'categories'}</h3>`;
  });

  public $categories = computed<CategoryResult[]>(() => {
    const categories: Record<string, AchievementResult[]> = {};
    const categoryOrder: AchievementMetadata['category'][] = [
      'proud',
      'pawn',
      'piece',
      'checkmate',
      'funny',
      'speed',
      'dirty',
    ];

    categoryOrder.forEach((cat) => {
      categories[cat] = [];
    });

    this.achievementKeys.forEach((key) => {
      const metadata = ACHIEVEMENTS_METADATA[key];
      const trophies = this.$results().get(key) || [];
      categories[metadata.category].push({ key, metadata, trophies, trophyCount: trophies.length });
    });

    return categoryOrder
      .filter((cat) => categories[cat]?.length > 0)
      .map((cat) => ({
        category: cat,
        categoryTitle: ACHIEVEMENT_CATEGORIES[cat],
        goals: categories[cat].sort((a, b) => {
          if (b.trophyCount > 0 && a.trophyCount === 0) return 1;
          if (a.trophyCount > 0 && b.trophyCount === 0) return -1;
          return b.trophyCount - a.trophyCount;
        }),
      }));
  });

  public async fetchGames(): Promise<void> {
    const username = this.$username().trim();

    this.analytics.track('games_fetch', {
      source: 'achievements',
      phase: 'started',
      platform: this.$platform(),
    });
    this.$isLoading.set(true);
    this.$usernameInvalid.set(false);
    this.$results.set(new Map());
    this.$gameCount.set(0);
    this.$gamesAnalyzed.set(0);
    this.$totalGames.set(0);
    this.$positionCount.set(0);
    this.gameBuffer = [];
    this.isProcessing = false;
    this.terminateWorkers();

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
        source: 'achievements',
        phase: 'completed',
        platform: this.$platform(),
        game_count: 0,
        analyzed_count: 0,
        unlocked_count: 0,
      });
      return;
    }

    const fromDate = this.$fromDate();
    const toDate = this.$toDate();
    const timeControls = this.$timeControls();

    const since = fromDate ? new Date(fromDate).getTime() : undefined;
    const until = toDate ? new Date(toDate).getTime() + 86_400_000 - 1 : undefined;
    const perfType = timeControlsToPerfType(timeControls);

    try {
      if (this.$platform() === Platform.Lichess) {
        await this.lichessService.playerGames(
          username,
          (game) => {
            this.onGameReceived(game);
          },
          { since, until, perfType },
        );
      } else {
        const onGame = (game: Game) => {
          if (!this.applyFilters(game, fromDate, toDate, timeControls)) return;
          this.onGameReceived(game);
        };
        await this.chessComService.playerGames(username, onGame, { since, until });
      }
      await this.drainBuffer();
      this.$successVersion.update((value) => value + 1);
      this.cdr.markForCheck();
    } catch (error) {
      console.error('Error fetching games:', error);
      captureException(error, {
        tags: {
          component: 'AchievementsComponent',
          operation: 'fetch-games',
          platform: this.$platform(),
        },
      });
    } finally {
      this.analytics.track('games_fetch', {
        source: 'achievements',
        phase: 'completed',
        platform: this.$platform(),
        game_count: this.$gameCount(),
        analyzed_count: this.$gamesAnalyzed(),
        unlocked_count: this.$totalTrophies(),
      });
      this.terminateWorkers();
      this.$isLoading.set(false);
      this.cdr.markForCheck();
    }
  }

  private onGameReceived(game: Game): void {
    this.gameBuffer.push(game);
    this.$gameCount.update((count) => count + 1);
    if (!this.isProcessing) {
      this.processGameBuffer();
    }
  }

  private async processGameBuffer(): Promise<void> {
    this.isProcessing = true;
    while (this.gameBuffer.length > 0) {
      const batch = this.gameBuffer.splice(0, BATCH_SIZE);
      const positionsByGame = await this.processBatch(batch);
      for (let index = 0; index < batch.length; index++) {
        const positions = this.analyzeGame(batch[index], positionsByGame[index]);
        this.$positionCount.update((count) => count + positions);
        this.$gamesAnalyzed.update((count) => count + 1);
      }
      this.cdr.markForCheck();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    this.isProcessing = false;
  }

  private async processBatch(
    games: Game[],
  ): Promise<Map<string, import('@achievements').TrophyCheckResult>[]> {
    if (typeof Worker === 'undefined') {
      return games.map((game) => this.gameChecker.checkGame(game));
    }

    const gameBatches = this.splitGames(games);
    const results = await Promise.all(
      gameBatches.map((batch, index) => this.runWorkerBatch(index, batch)),
    );
    return results.flat();
  }

  private splitGames(games: Game[]): Game[][] {
    const batchCount = Math.min(this.workerCount, games.length);
    const batches = Array.from({ length: batchCount }, () => [] as Game[]);
    games.forEach((game, index) => batches[index % batchCount].push(game));
    return batches;
  }

  private runWorkerBatch(
    index: number,
    games: Game[],
  ): Promise<Map<string, import('@achievements').TrophyCheckResult>[]> {
    return new Promise((resolve, reject) => {
      const worker = this.getWorker(index);
      const onMessage = (
        event: MessageEvent<[string, import('@achievements').TrophyCheckResult][][]>,
      ) => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        this.workers[index] = { worker };
        resolve(event.data.map((entries) => new Map(entries)));
      };
      const onError = (event: ErrorEvent) => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        this.workers[index] = undefined;
        reject(event.error ?? new Error(event.message));
      };
      this.workers[index] = { worker, reject };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage(games);
    });
  }

  private getWorker(index: number): Worker {
    return (
      this.workers[index]?.worker ??
      new Worker(new URL('./game-checker.worker', import.meta.url), { type: 'module' })
    );
  }

  private terminateWorkers(): void {
    this.workers.forEach((entry) => {
      entry?.reject?.(new Error('Worker terminated'));
      entry?.worker.terminate();
    });
    this.workers = [];
  }

  private drainBuffer(): Promise<void> {
    if (!this.isProcessing) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (!this.isProcessing && this.gameBuffer.length === 0) {
          resolve();
        } else {
          requestAnimationFrame(check);
        }
      };
      requestAnimationFrame(check);
    });
  }

  public toggleAchievement(key: string): void {
    const expanded = new Set(this.$expandedAchievements());
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    this.$expandedAchievements.set(expanded);
  }

  private applyFilters(
    game: Game,
    fromDate: string | null,
    toDate: string | null,
    timeControls: Record<string, boolean>,
  ): boolean {
    if (fromDate && game.timestamp < new Date(fromDate).getTime()) return false;
    if (toDate) {
      const toEnd = new Date(toDate);
      toEnd.setHours(23, 59, 59, 999);
      if (game.timestamp > toEnd.getTime()) return false;
    }

    const tcKey = mapGameToTimeControlKey(game.timeControl);
    if (tcKey && !timeControls[tcKey]) return false;

    return true;
  }

  private analyzeGame(
    game: Game,
    result: Map<string, import('@achievements').TrophyCheckResult> = this.gameChecker.checkGame(
      game,
    ),
  ): number {
    const gamePositionCount = game.moves?.length || 0;

    const newTrophies: { key: string; trophy: GameTrophy }[] = [];

    result.forEach((trophyResults, key) => {
      if (trophyResults.length > 0) {
        const isWhite =
          game.players.white.username?.toLowerCase() === this.$username().trim().toLowerCase();
        const trophyColor = trophyResults[0]?.color;

        if ((isWhite && trophyColor === 'w') || (!isWhite && trophyColor === 'b')) {
          const opponent = isWhite ? game.players.black : game.players.white;
          const link = isWhite ? game.links.white : game.links.black;

          let gameLink = link;
          if (game.site === 'lichess' && trophyResults[0]?.onMoveNumber) {
            gameLink = `${link}#${trophyResults[0].onMoveNumber}`;
          }

          const trophy: GameTrophy = {
            gameId: game.id,
            opponent: opponent.username || 'Unknown',
            opponentTitle: opponent.title || '',
            link: gameLink,
            date: new Date(game.timestamp).toISOString().split('T')[0],
            color: trophyColor,
            onMoveNumber: trophyResults[0]?.onMoveNumber,
          };

          newTrophies.push({ key, trophy });
        }
      }
    });

    if (newTrophies.length > 0) {
      new Set(newTrophies.map(({ key }) => key)).forEach((achievementKey) => {
        this.analytics.track('achievement_unlocked', { achievement_key: achievementKey });
      });
      this.$results.update((current) => {
        const updated = new Map(current);
        newTrophies.forEach(({ key, trophy }) => {
          const existing = updated.get(key) || [];
          updated.set(key, [...existing, trophy]);
        });
        return updated;
      });
    }

    return gamePositionCount;
  }
}

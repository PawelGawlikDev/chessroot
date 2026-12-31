import { Game } from '@model';
import { GameCheckerService } from '@services/game-checker.service';

const gameChecker = new GameCheckerService();

addEventListener('message', (event: MessageEvent<Game[]>) => {
  const results = event.data.map((game) => [...gameChecker.checkGame(game).entries()]);
  postMessage(results);
});

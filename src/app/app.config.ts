import { provideHttpClient } from '@angular/common/http';
import {
  ApplicationConfig,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  inject,
  ErrorHandler,
} from '@angular/core';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';
import { provideRouter, RouteReuseStrategy, withInMemoryScrolling } from '@angular/router';
import { provideEffects } from '@ngrx/effects';
import { provideStore } from '@ngrx/store';
import { provideStoreDevtools } from '@ngrx/store-devtools';
import * as Sentry from '@sentry/angular';

import { LichessAuthService } from '@services';
import { AnalyticsService } from '@services/analytics.service';
import { ExplorerEffects } from '@state/effects';
import { userDataReducer, explorerReducer, EXPLORER_FEATURE_KEY } from '@state/reducers';
import { USER_DATA_FEATURE_KEY } from '@state/selectors';

import { routes } from './app.routes';
import { ChessRootRouteReuseStrategy } from './route-reuse-strategy';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withInMemoryScrolling({ anchorScrolling: 'enabled' })),
    provideHttpClient(),
    provideStore({
      [USER_DATA_FEATURE_KEY]: userDataReducer,
      [EXPLORER_FEATURE_KEY]: explorerReducer,
    }),
    provideEffects(ExplorerEffects),
    provideStoreDevtools({
      maxAge: 25,
      logOnly: !isDevMode(),
      autoPause: true,
      trace: false,
      traceLimit: 75,
      connectInZone: true,
    }),
    provideAppInitializer(() => {
      const authService = inject(LichessAuthService);
      const analyticsService = inject(AnalyticsService);
      analyticsService.initialize();
      return authService.init();
    }),
    provideNativeDateAdapter(),
    { provide: RouteReuseStrategy, useClass: ChessRootRouteReuseStrategy },
    {
      provide: ErrorHandler,
      useValue: Sentry.createErrorHandler(),
    },
    provideClientHydration(withEventReplay()),
  ],
};

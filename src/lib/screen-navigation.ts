import type { NavigationState } from 'expo-router/react-navigation';

type NavigationInput = NonNullable<NavigationState['routes'][number]['state']>;

function completeState(state: NavigationInput): NavigationState | null {
  // RESET requires a fully hydrated state, including every nested navigator.
  if (state.stale !== false || !Array.isArray(state.routes) || state.routes.length === 0 || !Array.isArray(state.routeNames) ||
      !state.key || !Number.isInteger(state.index) || state.index < 0 || state.index >= state.routes.length ||
      !Number.isInteger(state.routeKeySeq) ||
      state.routes.some(route => !route.key || !state.routeNames.includes(route.name))) return null;

  const routes: NavigationState['routes'] = [];
  for (const route of state.routes) {
    if (!route.state) {
      routes.push(route);
      continue;
    }
    const childState = completeState(route.state);
    if (!childState) return null;
    routes.push({ ...route, state: childState });
  }

  return { ...state, stale: false, routes };
}

/** Keep other tabs and their filters, remove only the flow the user is leaving. */
function homeTabs(input: NavigationInput, target: 'index' | 'tasks'): NavigationState | null {
  const state = completeState(input);
  if (!state) return null;
  if (state.type !== 'tab') return state;
  const homeIndex = state.routes.findIndex(route => route.name === target);
  if (homeIndex < 0) return null;
  const routes = state.routes.map((route, index): NavigationState['routes'][number] => {
    if (index !== state.index || !route.state || route.state.type !== 'stack') return route;
    const childState = completeState(route.state);
    if (!childState) return route;
    return { ...route, state: { ...childState, stale: false, index: 0, routes: childState.routes.slice(0, 1) } };
  });
  const activeTabKey = routes[homeIndex].key;
  return { ...state, stale: false, index: homeIndex, routes, history: [{ type: 'route', key: activeTabKey }] };
}

export function homeNavigationState(root: NavigationInput, target: 'index' | 'tasks' = 'index'): NavigationState | null {
  const state = completeState(root);
  if (!state) return null;
  const appIndex = state.routes.findIndex(route => route.name === '(app)');
  if (appIndex < 0) return null;

  const app = state.routes[appIndex];
  if (!app.state) return null;
  const appState = homeTabs(app.state, target);
  if (!appState) return null;

  return { ...state, stale: false, index: 0, routes: [{ ...app, state: appState }] };
}

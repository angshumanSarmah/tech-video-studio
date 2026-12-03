import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type RouterHistory,
} from 'vue-router';

declare module 'vue-router' {
  interface RouteMeta {
    /** Page heading and left-nav label. */
    title: string;
    /** For a page not built yet: the Phase 1D step that builds it. */
    plannedIn?: string;
  }
}

const PlaceholderView = () => import('#web/views/PlaceholderView.vue');

/** Top-level pages, in left-nav order. The nav is generated from this list. */
export const routes = [
  {
    path: '/runs',
    name: 'runs',
    component: () => import('#web/views/RunsView.vue'),
    meta: { title: 'Runs' },
  },
  {
    path: '/runs/new',
    name: 'new-run',
    component: () => import('#web/views/NewRunView.vue'),
    meta: { title: 'New run' },
  },
  {
    path: '/exports',
    name: 'exports',
    component: () => import('#web/views/ExportsView.vue'),
    meta: { title: 'Exports' },
  },
  {
    path: '/assets',
    name: 'assets',
    component: () => import('#web/views/AssetsView.vue'),
    meta: { title: 'Assets' },
  },
  {
    path: '/references',
    name: 'references',
    component: PlaceholderView,
    meta: { title: 'References', plannedIn: 'U11' },
  },
  {
    path: '/memory',
    name: 'memory',
    component: () => import('#web/views/MemoryView.vue'),
    meta: { title: 'Memory' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('#web/views/SettingsView.vue'),
    meta: { title: 'Settings' },
  },
] satisfies RouteRecordRaw[];

/** Pages reached from other pages, not the nav. */
const innerRoutes = [
  {
    path: '/runs/:id(\\d+)',
    name: 'run',
    component: () => import('#web/views/RunView.vue'),
    meta: { title: 'Run' },
  },
  {
    path: '/runs/:id(\\d+)/gates/:gate',
    name: 'gate',
    component: () => import('#web/views/GateView.vue'),
    meta: { title: 'Gate review' },
  },
] satisfies RouteRecordRaw[];

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({
    history,
    routes: [
      { path: '/', redirect: '/runs' },
      ...routes,
      ...innerRoutes,
      { path: '/:pathMatch(.*)*', redirect: '/runs' },
    ],
  });
}

import { Routes } from '@angular/router';
import { authGuard, permissionGuard } from './core/guards';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'agent' },
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.Login),
  },
  {
    path: 'agent',
    canActivate: [authGuard],
    loadComponent: () => import('./features/agent/agent-shell').then((m) => m.AgentShell),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/agent/no-conversation').then((m) => m.NoConversation),
      },
      {
        path: 'chat/:uuid',
        loadComponent: () => import('./features/agent/chat').then((m) => m.Chat),
      },
    ],
  },
  {
    // Bare chat window for embedding (MiCC Ignite opens this as the work item's
    // TargetUri). authGuard sends unauthenticated agents to /login?returnUrl=…,
    // which lands them back here after signing in.
    path: 'embed/chat/:uuid',
    canActivate: [authGuard],
    loadComponent: () => import('./features/agent/embed-chat').then((m) => m.EmbedChat),
  },
  {
    // Public read-only transcript (no auth) — opened by an external CMS/CRM via
    // the conversation uuid. Just the chat room, no footer or details panel.
    path: 'preview/:uuid',
    loadComponent: () =>
      import('./features/preview/conversation-preview').then((m) => m.ConversationPreview),
  },
  {
    path: 'admin',
    canActivate: [authGuard],
    loadComponent: () => import('./features/admin/admin-shell').then((m) => m.AdminShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'analytics' },
      {
        path: 'analytics',
        canActivate: [permissionGuard('analytics.view')],
        loadComponent: () => import('./features/admin/analytics').then((m) => m.Analytics),
      },
      {
        path: 'inboxes',
        canActivate: [permissionGuard('inboxes.manage')],
        loadComponent: () => import('./features/admin/inboxes').then((m) => m.Inboxes),
      },
      {
        path: 'teams',
        canActivate: [permissionGuard('teams.manage')],
        loadComponent: () => import('./features/admin/teams').then((m) => m.Teams),
      },
      {
        path: 'users',
        canActivate: [permissionGuard('agents.manage')],
        loadComponent: () => import('./features/admin/users').then((m) => m.Users),
      },
      {
        path: 'kb',
        canActivate: [permissionGuard('kb.manage')],
        loadComponent: () => import('./features/admin/kb-articles').then((m) => m.KbArticles),
      },
      {
        path: 'canned-responses',
        canActivate: [permissionGuard('canned_responses.manage')],
        loadComponent: () =>
          import('./features/admin/canned-responses').then((m) => m.CannedResponses),
      },
      {
        path: 'webhooks',
        canActivate: [permissionGuard('webhooks.manage')],
        loadComponent: () => import('./features/admin/webhooks').then((m) => m.Webhooks),
      },
      {
        path: 'license',
        canActivate: [permissionGuard('license.manage')],
        loadComponent: () => import('./features/admin/license').then((m) => m.License),
      },
      {
        path: 'routing',
        canActivate: [permissionGuard('routing.manage')],
        loadComponent: () =>
          import('./features/admin/routing-rules').then((m) => m.RoutingRules),
      },
      {
        path: 'chat-settings',
        canActivate: [permissionGuard('settings.manage')],
        loadComponent: () =>
          import('./features/admin/chat-settings').then((m) => m.ChatSettingsPage),
      },
      {
        path: 'system',
        canActivate: [permissionGuard('system.manage')],
        loadComponent: () =>
          import('./features/admin/system-settings').then((m) => m.SystemSettingsPage),
      },
      {
        path: 'recycle-bin',
        canActivate: [permissionGuard('conversations.delete')],
        loadComponent: () => import('./features/admin/recycle-bin').then((m) => m.RecycleBin),
      },
    ],
  },
  { path: '**', redirectTo: 'agent' },
];

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AdminInbox,
  AdminUser,
  AgentDirectoryEntry,
  AnalyticsSummary,
  AuditEntry,
  CannedResponse,
  ChatSettings,
  KbAccessKey,
  KbAccessKeyCreated,
  KbCategory,
  KbDocument,
  KbArticleGroup,
  KbInbox,
  KbArticleStatus,
  KbAudience,
  KbTranslation,
  LicenseInfo,
  MitelQueue,
  Paginated,
  Role,
  RoutingRule,
  SeatInfo,
  SystemSettings,
  SystemStatus,
  Team,
  TrashedConversation,
  UserDetail,
  Webhook,
  WebhookDelivery,
} from '../../core/api-types';

export type CannedResponsePayload = Pick<
  CannedResponse,
  'title' | 'body' | 'language' | 'is_active'
>;

const api = `${environment.apiUrl}/api/v1/admin`;

export interface KbArticleGroupPayload {
  category_id?: number | null;
  slug?: string | null;
  inbox_id?: number | null;
  audience?: KbAudience;
  reviewer_notes?: string | null;
  translations: {
    ms?: Omit<KbTranslation, 'id' | 'usage_count'> | null;
    en?: Omit<KbTranslation, 'id' | 'usage_count'> | null;
  };
}

export interface KbArticleGroupFilters {
  search?: string;
  status?: KbArticleStatus;
  category_id?: number;
  inbox_id?: number;
  audience?: KbAudience;
}

export type KbCategoryPayload = Pick<KbCategory, 'names' | 'position'>;

export interface UserPayload {
  name: string;
  email: string;
  password?: string;
  role_id: number;
  is_active: boolean;
  agent?: {
    display_name: string | null;
    team_ids: number[];
  } | null;
}

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);

  // Inboxes
  inboxes(): Observable<{ data: AdminInbox[] }> {
    return this.http.get<{ data: AdminInbox[] }>(`${api}/inboxes`);
  }

  saveInbox(payload: Partial<AdminInbox>, id?: number): Observable<{ data: AdminInbox }> {
    return id === undefined
      ? this.http.post<{ data: AdminInbox }>(`${api}/inboxes`, payload)
      : this.http.put<{ data: AdminInbox }>(`${api}/inboxes/${id}`, payload);
  }

  deleteInbox(id: number): Observable<unknown> {
    return this.http.delete(`${api}/inboxes/${id}`);
  }

  mitelQueues(): Observable<{ data: MitelQueue[] }> {
    return this.http.get<{ data: MitelQueue[] }>(`${api}/mitel/queues`);
  }

  // Teams
  teams(): Observable<{ data: Team[] }> {
    return this.http.get<{ data: Team[] }>(`${api}/teams`);
  }

  saveTeam(payload: Partial<Team>, id?: number): Observable<{ data: Team }> {
    return id === undefined
      ? this.http.post<{ data: Team }>(`${api}/teams`, payload)
      : this.http.put<{ data: Team }>(`${api}/teams/${id}`, payload);
  }

  deleteTeam(id: number): Observable<unknown> {
    return this.http.delete(`${api}/teams/${id}`);
  }

  syncTeamMembers(id: number, agentIds: number[]): Observable<{ data: Team }> {
    return this.http.put<{ data: Team }>(`${api}/teams/${id}/members`, { agent_ids: agentIds });
  }

  // Users / roles / agents
  users(search?: string, page = 1, perPage = 25): Observable<Paginated<AdminUser>> {
    return this.http.get<Paginated<AdminUser>>(`${api}/users`, {
      params: { ...(search ? { search } : {}), page, per_page: perPage },
    });
  }

  saveUser(payload: UserPayload, id?: number): Observable<{ data: AdminUser }> {
    return id === undefined
      ? this.http.post<{ data: AdminUser }>(`${api}/users`, payload)
      : this.http.put<{ data: AdminUser }>(`${api}/users/${id}`, payload);
  }

  roles(): Observable<{ data: Role[] }> {
    return this.http.get<{ data: Role[] }>(`${api}/roles`);
  }

  agents(): Observable<{ data: AgentDirectoryEntry[] }> {
    return this.http.get<{ data: AgentDirectoryEntry[] }>(`${api}/agents`);
  }

  // Knowledge Base articles
  cannedResponses(): Observable<{ data: CannedResponse[] }> {
    return this.http.get<{ data: CannedResponse[] }>(`${api}/canned-responses`);
  }

  saveCannedResponse(
    payload: CannedResponsePayload,
    id?: number,
  ): Observable<{ data: CannedResponse }> {
    return id === undefined
      ? this.http.post<{ data: CannedResponse }>(`${api}/canned-responses`, payload)
      : this.http.put<{ data: CannedResponse }>(`${api}/canned-responses/${id}`, payload);
  }

  deleteCannedResponse(id: number): Observable<unknown> {
    return this.http.delete(`${api}/canned-responses/${id}`);
  }

  kbArticleGroups(filters: KbArticleGroupFilters = {}): Observable<{ data: KbArticleGroup[] }> {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== '') {
        params[key] = String(value);
      }
    }

    return this.http.get<{ data: KbArticleGroup[] }>(`${api}/kb/articles`, { params });
  }

  kbInboxes(): Observable<{ data: KbInbox[] }> {
    return this.http.get<{ data: KbInbox[] }>(`${api}/kb/articles/inboxes`);
  }

  kbAccessKeys(): Observable<{ data: KbAccessKey[] }> {
    return this.http.get<{ data: KbAccessKey[] }>(`${api}/kb/access-keys`);
  }

  createKbAccessKey(payload: {
    name: string;
    allowed_origins: string[];
  }): Observable<{ data: KbAccessKeyCreated }> {
    return this.http.post<{ data: KbAccessKeyCreated }>(`${api}/kb/access-keys`, payload);
  }

  revokeKbAccessKey(id: number): Observable<unknown> {
    return this.http.delete(`${api}/kb/access-keys/${id}`);
  }

  kbCategories(): Observable<{ data: KbCategory[] }> {
    return this.http.get<{ data: KbCategory[] }>(`${api}/kb/categories`);
  }

  saveKbCategory(payload: KbCategoryPayload, id?: number): Observable<{ data: KbCategory }> {
    return id === undefined
      ? this.http.post<{ data: KbCategory }>(`${api}/kb/categories`, payload)
      : this.http.put<{ data: KbCategory }>(`${api}/kb/categories/${id}`, payload);
  }

  deleteKbCategory(id: number): Observable<unknown> {
    return this.http.delete(`${api}/kb/categories/${id}`);
  }

  saveKbArticleGroup(
    payload: KbArticleGroupPayload,
    translationGroup?: string,
  ): Observable<{ data: KbArticleGroup }> {
    return translationGroup === undefined
      ? this.http.post<{ data: KbArticleGroup }>(`${api}/kb/articles`, payload)
      : this.http.put<{ data: KbArticleGroup }>(`${api}/kb/articles/${translationGroup}`, payload);
  }

  translateKbArticleGroup(
    translationGroup: string,
    source: 'ms' | 'en',
    target: 'ms' | 'en',
  ): Observable<{ data: KbArticleGroup }> {
    return this.http.post<{ data: KbArticleGroup }>(`${api}/kb/articles/${translationGroup}/translate`, {
      source,
      target,
    });
  }

  deleteKbArticleGroup(translationGroup: string): Observable<unknown> {
    return this.http.delete(`${api}/kb/articles/${translationGroup}`);
  }

  kbDocuments(translationGroup: string): Observable<{ data: KbDocument[] }> {
    return this.http.get<{ data: KbDocument[] }>(`${api}/kb/articles/${translationGroup}/documents`);
  }

  uploadKbDocument(translationGroup: string, file: File): Observable<{ data: KbDocument }> {
    const body = new FormData();
    body.append('file', file);

    return this.http.post<{ data: KbDocument }>(`${api}/kb/articles/${translationGroup}/document`, body);
  }

  deleteKbDocument(translationGroup: string, id: number): Observable<unknown> {
    return this.http.delete(`${api}/kb/articles/${translationGroup}/documents/${id}`);
  }

  // Webhooks
  webhooks(): Observable<{ data: Webhook[] }> {
    return this.http.get<{ data: Webhook[] }>(`${api}/webhooks`);
  }

  saveWebhook(payload: Partial<Webhook>, id?: number): Observable<{ data: Webhook }> {
    return id === undefined
      ? this.http.post<{ data: Webhook }>(`${api}/webhooks`, payload)
      : this.http.put<{ data: Webhook }>(`${api}/webhooks/${id}`, payload);
  }

  deleteWebhook(id: number): Observable<unknown> {
    return this.http.delete(`${api}/webhooks/${id}`);
  }

  webhookDeliveries(id: number, page = 1): Observable<Paginated<WebhookDelivery>> {
    return this.http.get<Paginated<WebhookDelivery>>(`${api}/webhooks/${id}/deliveries`, {
      params: { page },
    });
  }

  // Routing rules
  routingRules(inboxId: number): Observable<{ data: RoutingRule[] }> {
    return this.http.get<{ data: RoutingRule[] }>(`${api}/inboxes/${inboxId}/routing-rules`);
  }

  saveRoutingRule(
    payload: Record<string, unknown>,
    inboxId: number,
    ruleId?: number,
  ): Observable<{ data: RoutingRule }> {
    return ruleId === undefined
      ? this.http.post<{ data: RoutingRule }>(`${api}/inboxes/${inboxId}/routing-rules`, payload)
      : this.http.put<{ data: RoutingRule }>(`${api}/routing-rules/${ruleId}`, payload);
  }

  deleteRoutingRule(ruleId: number): Observable<unknown> {
    return this.http.delete(`${api}/routing-rules/${ruleId}`);
  }

  // License
  license(): Observable<{ data: LicenseInfo }> {
    return this.http.get<{ data: LicenseInfo }>(`${api}/license`);
  }

  licenseSeats(): Observable<{ data: SeatInfo }> {
    return this.http.get<{ data: SeatInfo }>(`${api}/license/seats`);
  }

  licenseSync(): Observable<{ data: LicenseInfo }> {
    return this.http.post<{ data: LicenseInfo }>(`${api}/license/sync`, {});
  }

  licenseRelease(id: number): Observable<{ data: LicenseInfo }> {
    return this.http.post<{ data: LicenseInfo }>(`${api}/licenses/${id}/release`, {});
  }

  // Chat settings
  chatSettings(): Observable<{ data: ChatSettings }> {
    return this.http.get<{ data: ChatSettings }>(`${api}/chat-settings`);
  }

  saveChatSettings(payload: Partial<ChatSettings>): Observable<{ data: ChatSettings }> {
    return this.http.put<{ data: ChatSettings }>(`${api}/chat-settings`, payload);
  }

  // System settings
  systemSettings(): Observable<{ data: SystemSettings }> {
    return this.http.get<{ data: SystemSettings }>(`${api}/system-settings`);
  }

  saveSystemSettings(payload: Partial<SystemSettings>): Observable<{ data: SystemSettings }> {
    return this.http.put<{ data: SystemSettings }>(`${api}/system-settings`, payload);
  }

  systemStatus(): Observable<{ data: SystemStatus }> {
    return this.http.get<{ data: SystemStatus }>(`${api}/system/status`);
  }

  // Conversation recycle bin
  trashedConversations(page = 1): Observable<Paginated<TrashedConversation>> {
    return this.http.get<Paginated<TrashedConversation>>(`${api}/conversations/trashed`, {
      params: { page },
    });
  }

  deleteConversation(uuid: string): Observable<unknown> {
    return this.http.delete(`${api}/conversations/${uuid}`);
  }

  restoreConversation(uuid: string): Observable<unknown> {
    return this.http.post(`${api}/conversations/${uuid}/restore`, {});
  }

  purgeConversation(uuid: string): Observable<unknown> {
    return this.http.delete(`${api}/conversations/${uuid}/force`);
  }

  // User detail + audit trail (the users-list "View" dialog)
  userDetail(id: number): Observable<{ data: UserDetail }> {
    return this.http.get<{ data: UserDetail }>(`${api}/users/${id}`);
  }

  userActivity(id: number): Observable<{ data: AuditEntry[] }> {
    return this.http.get<{ data: AuditEntry[] }>(`${api}/users/${id}/activity`);
  }

  // Analytics
  analytics(from?: string, to?: string): Observable<AnalyticsSummary> {
    return this.http.get<AnalyticsSummary>(`${api}/analytics`, {
      params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    });
  }
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AgentProfile,
  AgentStatus,
  CannedResponse,
  ContactHistory,
  Conversation,
  ConversationStatus,
  InboxSummary,
  Message,
  Paginated,
  PublicKbArticle,
} from '../../core/api-types';

const api = `${environment.apiUrl}/api/v1`;

export type ListScope = 'mine' | 'queue' | 'all';

@Injectable({ providedIn: 'root' })
export class AgentApiService {
  private readonly http = inject(HttpClient);

  inboxes(): Observable<{ data: InboxSummary[] }> {
    return this.http.get<{ data: InboxSummary[] }>(`${api}/agent/inboxes`);
  }

  conversations(
    scope: ListScope,
    status?: ConversationStatus,
    inboxId?: number,
    q?: string,
  ): Observable<Paginated<Conversation>> {
    return this.http.get<Paginated<Conversation>>(`${api}/agent/conversations`, {
      params: {
        scope,
        ...(status ? { status } : {}),
        ...(inboxId ? { inbox_id: inboxId } : {}),
        ...(q ? { q } : {}),
      },
    });
  }

  conversation(uuid: string): Observable<{ data: Conversation }> {
    return this.http.get<{ data: Conversation }>(`${api}/agent/conversations/${uuid}`);
  }

  accept(uuid: string): Observable<{ data: Conversation }> {
    return this.http.post<{ data: Conversation }>(`${api}/agent/conversations/${uuid}/accept`, {});
  }

  /** Takes ownership of a conversation MiCC already routed to this agent. */
  claim(uuid: string): Observable<{ data: Conversation }> {
    return this.http.post<{ data: Conversation }>(`${api}/agent/conversations/${uuid}/claim`, {});
  }

  close(uuid: string): Observable<{ data: Conversation }> {
    return this.http.post<{ data: Conversation }>(`${api}/agent/conversations/${uuid}/close`, {});
  }

  send(uuid: string, body: string): Observable<{ data: Message }> {
    return this.http.post<{ data: Message }>(`${api}/agent/conversations/${uuid}/messages`, {
      body,
    });
  }

  uploadAttachment(uuid: string, file: File): Observable<{ data: Message }> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<{ data: Message }>(
      `${api}/agent/conversations/${uuid}/attachments`,
      form,
    );
  }

  note(uuid: string, body: string): Observable<{ data: Message }> {
    return this.http.post<{ data: Message }>(`${api}/agent/conversations/${uuid}/notes`, { body });
  }

  history(uuid: string): Observable<{ data: ContactHistory }> {
    return this.http.get<{ data: ContactHistory }>(`${api}/agent/conversations/${uuid}/history`);
  }

  cannedResponses(language: string): Observable<{ data: CannedResponse[] }> {
    return this.http.get<{ data: CannedResponse[] }>(`${api}/agent/canned-responses`, {
      params: { language },
    });
  }

  reroute(uuid: string, target: { team_id?: number; agent_id?: number }): Observable<{ data: Conversation }> {
    return this.http.post<{ data: Conversation }>(
      `${api}/agent/conversations/${uuid}/reroute`,
      target,
    );
  }

  typing(uuid: string, typing: boolean): Observable<unknown> {
    return this.http.post(`${api}/agent/conversations/${uuid}/typing`, { typing });
  }

  updateStatus(status: AgentStatus): Observable<{ data: AgentProfile }> {
    return this.http.put<{ data: AgentProfile }>(`${api}/agent/status`, { status });
  }

  kbSearch(
    uuid: string,
    query: { search?: string; categoryId?: number } = {},
  ): Observable<{ data: PublicKbArticle[] }> {
    const params: Record<string, string> = {};
    if (query.search) {
      params['search'] = query.search;
    }
    if (query.categoryId !== undefined) {
      params['category_id'] = String(query.categoryId);
    }
    return this.http.get<{ data: PublicKbArticle[] }>(`${api}/agent/conversations/${uuid}/kb/articles`, {
      params,
    });
  }

  kbSuggestions(uuid: string): Observable<{ data: PublicKbArticle[] }> {
    return this.http.get<{ data: PublicKbArticle[] }>(
      `${api}/agent/conversations/${uuid}/kb/suggestions`,
    );
  }

  kbUsed(uuid: string, id: number): Observable<unknown> {
    return this.http.post(`${api}/agent/conversations/${uuid}/kb/articles/${id}/used`, {});
  }

  kbSendDocument(uuid: string, articleId: number): Observable<Message> {
    return this.http
      .post<{ data: Message }>(`${api}/agent/conversations/${uuid}/kb/articles/${articleId}/send-document`, {})
      .pipe(map((response) => response.data));
  }

  /** A KB document as a blob; the Bearer token rules out a plain href. */
  kbDocumentBlob(conversationUuid: string, documentUuid: string): Observable<Blob> {
    return this.http.get(
      `${api}/agent/conversations/${conversationUuid}/kb/documents/${encodeURIComponent(documentUuid)}`,
      { responseType: 'blob' },
    );
  }

  translateMessage(uuid: string, messageId: number, target?: string): Observable<{ data: Message }> {
    return this.http.post<{ data: Message }>(
      `${api}/agent/conversations/${uuid}/messages/${messageId}/translate`,
      target ? { target } : {},
    );
  }

  translateDraft(text: string, target: string): Observable<{ data: { translation: string } }> {
    return this.http.post<{ data: { translation: string } }>(`${api}/agent/translate`, {
      text,
      target,
    });
  }
}

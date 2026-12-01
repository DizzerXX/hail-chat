export interface AuthUser {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  role: string;
  permissions: string[];
  agent: AgentProfile | null;
}

export interface AgentProfile {
  id: number;
  display_name: string;
  status: AgentStatus;
  last_active_at: string | null;
  /** False when this agent's license seat has lapsed (strict enforcement). */
  licensed: boolean;
}

export type AgentStatus = 'available' | 'busy' | 'away' | 'offline';

export type ConversationStatus =
  'pending' | 'bot' | 'awaiting_acceptance' | 'active' | 'closed' | 'abandoned';

export interface Conversation {
  uuid: string;
  status: ConversationStatus;
  language: string;
  visitor: { name: string | null; email: string | null; phone: string | null };
  inbox?: {
    id: number;
    slug: string;
    name: string;
    channel_type?: 'standalone' | 'mitel_openmedia';
    cms_url?: string | null;
  };
  assigned_agent?: { id: number; display_name: string } | null;
  team?: { id: number; name: string } | null;
  meta: Record<string, unknown> | null;
  last_activity_at: string;
  accepted_at: string | null;
  closed_at: string | null;
  created_at: string;
  messages?: Message[];
  activity?: ConversationEvent[];
  viewed_kb_articles?: { id: number; question: string; answer: string }[];
  kb_searches?: string[];
}

export interface ConversationEvent {
  type: 'accepted' | 'transferred' | 'rerouted' | 'abandoned' | 'closed';
  actor_type: 'agent' | 'visitor' | 'system' | null;
  actor_name: string | null;
  detail: {
    from?: string;
    to_agent?: string;
    to_team?: string;
    reason?: string;
    was_with?: string;
    by?: string;
  } | null;
  created_at: string;
}

export interface Attachment {
  id: number;
  name: string;
  mime_type: string;
  size: number;
  is_image: boolean;
  url: string;
}

export interface Message {
  id: number;
  sender_type: 'visitor' | 'agent' | 'bot' | 'system' | 'note';
  agent?: { id: number; display_name: string } | null;
  body: string;
  meta: Record<string, unknown> | null;
  attachments?: Attachment[];
  created_at: string;
}

export interface InboxSummary {
  id: number;
  name: string;
  slug: string;
  channel_type: 'standalone' | 'mitel_openmedia';
}

export interface PublicKbArticle {
  id: number;
  language: string;
  question: string;
  answer: string;
  slug: string | null;
  category: { id: number; name: string } | null;
  /** Who the article is for; the agent endpoints include agents-only articles. */
  audience?: KbAudience;
  /** Current document version of the article, when it has one. */
  document?: { uuid: string; name: string; size: number } | null;
}

export interface KbDocument {
  id: number;
  uuid: string;
  version: number;
  name: string;
  mime_type: string;
  size: number;
  created_at: string;
}

export interface CannedResponse {
  id: number;
  title: string;
  body: string;
  language: string | null;
  is_active: boolean;
}

export interface ContactHistory {
  contact: { id: number; name: string | null; email: string | null; phone: string | null } | null;
  conversations: {
    uuid: string;
    status: ConversationStatus;
    inbox: string | null;
    created_at: string;
    closed_at: string | null;
  }[];
}

export interface Paginated<T> {
  data: T[];
  meta: { current_page: number; last_page: number; total: number; per_page?: number };
}

// ---- Admin types ----

/** The pre-chat keys an inbox may override; anything omitted follows ChatSettings. */
export interface PreChatOverride {
  field_name_enabled?: boolean;
  field_name_required?: boolean;
  field_email_enabled?: boolean;
  field_email_required?: boolean;
  field_phone_enabled?: boolean;
  field_phone_required?: boolean;
  widget_name_label?: string;
  widget_email_label?: string;
  widget_phone_label?: string;
  custom_fields?: CustomField[];
}

/** Inbox choice for Knowledge Base scoping; served to KB managers without inboxes.manage. */
export interface KbInbox {
  id: number;
  name: string;
  slug: string;
}

export interface AdminInbox extends InboxSummary {
  channel_config: {
    mitel?: { queue?: string };
    bot?: { escalate_on_miss?: boolean };
    cms_url?: string | null;
    /** Per-inbox pre-chat override; only the keys present replace the global form. */
    prechat?: PreChatOverride;
  };
  bot_enabled: boolean;
  is_active: boolean;
  /** The teams whose agents work this inbox; at least one is required. */
  teams?: { id: number; name: string }[];
  team_ids?: number[];
  conversations_count?: number;
}

export interface Team {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  agents?: { id: number; display_name: string }[];
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  role_id: number;
  role: string;
  is_active: boolean;
  agent: {
    id: number;
    display_name: string | null;
    status: AgentStatus;
    team_ids: number[];
  } | null;
  created_at: string;
}

export interface Role {
  id: number;
  name: string;
  description: string | null;
}

export interface AgentDirectoryEntry {
  id: number;
  display_name: string;
  user_name: string;
  status: AgentStatus;
  team_ids: number[];
}

export type KbAudience = 'customer' | 'agents';

export type KbArticleStatus = 'draft' | 'in_review' | 'needs_update' | 'approved';

export interface KbAccessKey {
  id: number;
  name: string;
  key_prefix: string;
  allowed_origins: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** Returned by create only: `key` is the plain key, shown once. */
export type KbAccessKeyCreated = KbAccessKey & { key: string };

export interface KbCategory {
  id: number;
  names: { ms?: string; en?: string };
  position: number;
}

export interface KbTranslation {
  id?: number;
  question: string;
  answer: string;
  keywords: string[];
  status: KbArticleStatus;
  usage_count?: number;
}

export type PendingTranslation = { status: 'queued'; queued_at?: number } | { status: 'failed'; error: string };

export interface KbArticleGroup {
  translation_group: string;
  category: { id: number; names: { ms?: string; en?: string } } | null;
  slug: string | null;
  inbox_id: number | null;
  audience: KbAudience;
  reviewer_notes: string | null;
  pending_translations: Partial<Record<'ms' | 'en', PendingTranslation>>;
  translations: { ms: KbTranslation | null; en: KbTranslation | null };
  usage_count: number;
  updated_at: string;
}

export interface Webhook {
  id: number;
  name: string;
  url: string;
  secret: string;
  events: string[];
  inbox_id: number | null;
  inbox?: { id: number; name: string; slug: string } | null;
  is_active: boolean;
  deliveries_count?: number;
  failed_deliveries_count?: number;
}

export interface WebhookDelivery {
  id: number;
  event: string;
  status: 'pending' | 'success' | 'failed';
  attempts: number;
  last_status_code: number | null;
  last_error: string | null;
  next_attempt_at: string | null;
  completed_at: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface RoutingRule {
  id: number;
  inbox_id: number;
  name: string;
  priority: number;
  conditions: { language?: string; keywords?: string[] };
  team: { id: number; name: string } | null;
  agent: { id: number; display_name: string } | null;
  is_active: boolean;
}

export interface MitelQueue {
  id: string | null;
  name: string | null;
}

export interface AppConfig {
  translation: { enabled: boolean; method: 'manual' | 'auto' | null };
  languages: string[];
  bubble_color: string;
  notification_sound: string;
  warning_sound: string;
  idle: {
    enabled: boolean;
    customer_warn1_minutes: number;
    customer_warn2_minutes: number;
    customer_close_minutes: number;
    agent_idle_minutes: number;
  };
}

export interface Brand {
  app_name: string;
  favicon: string | null;
  logo: string | null;
}

export interface SystemSettings {
  app_name: string;
  favicon: string | null;
  logo: string | null;
  retention_enabled: boolean;
  retention_days: number;
  retention_min_days: number;
  last_purge_at: string | null;
  last_purge_count: number;
}

export interface SystemStatus {
  version: string;
  database: boolean;
  redis: { used: boolean; up: boolean };
  reverb: boolean;
  queue: { up: boolean; pending: number };
  mitel: { enabled: boolean; configured: boolean };
  license: { enforced: boolean; used: number; max: number | null };
}

export interface UserDetail extends AdminUser {
  last_login_at: string | null;
}

export interface AuditEntry {
  action: string;
  description: string | null;
  ip_address: string | null;
  created_at: string;
}

export interface TrashedConversation {
  uuid: string;
  status: ConversationStatus;
  visitor_name: string | null;
  inbox: string | null;
  closed_at: string | null;
  deleted_at: string;
  deleted_by: string;
}

export interface ChatSettings {
  idle_enabled: boolean;
  customer_warn1_minutes: number;
  customer_warn2_minutes: number;
  customer_close_minutes: number;
  agent_idle_minutes: number;
  bubble_color: string;
  notification_sound: string;
  warn1_ms: string;
  warn1_en: string;
  warn2_ms: string;
  warn2_en: string;
  closed_ms: string;
  closed_en: string;
  available_sounds: string[];
  warning_sound: string;
  // Widget branding
  widget_title: string;
  widget_subtitle: string;
  widget_header_icon: string;
  widget_launcher_icon: string;
  widget_bot_name: string;
  widget_name_label: string;
  widget_language_label: string;
  widget_message_label: string;
  widget_greeting_placeholder: string;
  widget_start_label: string;
  widget_input_placeholder: string;
  // FAQ-deflection screen (bilingual chrome)
  faq_deflection_enabled: boolean;
  faq_skip_bot: boolean;
  widget_faq_title_ms: string;
  widget_faq_title_en: string;
  widget_faq_prompt_ms: string;
  widget_faq_prompt_en: string;
  widget_faq_button_ms: string;
  widget_faq_button_en: string;
  // Queue & availability
  wait_time_enabled: boolean;
  no_agents_ms: string;
  no_agents_en: string;
  // Pre-chat fields (tier 1 toggles/labels + tier 2 custom)
  field_name_enabled: boolean;
  field_name_required: boolean;
  field_email_enabled: boolean;
  field_email_required: boolean;
  field_phone_enabled: boolean;
  field_phone_required: boolean;
  widget_email_label: string;
  widget_phone_label: string;
  custom_fields: CustomField[];
}

export interface CascadeNode {
  key: string;
  label: string;
  children?: CascadeNode[];
  /** Optional MiCC queue for this branch; the deepest one on the path wins. */
  queue?: string;
}

export interface CustomField {
  key: string;
  label: string;
  type: 'text' | 'email' | 'phone' | 'number' | 'select' | 'cascade';
  required: boolean;
  options?: string[];
  tree?: CascadeNode[];
}

export interface AgentNotification {
  type: 'agent_idle' | 'customer_idle';
  conversation_uuid: string;
  title: string;
  body: string;
  sound: 'warning' | 'notification';
  follow_up: string | null;
}

export interface SeatInfo {
  enforced: boolean;
  used: number;
  max: number | null;
}

export interface LicenseRecord {
  id: number;
  masked_key: string;
  status: string | null;
  type: string | null;
  usable: boolean;
  expires_at: string | null;
  days_remaining: number | null;
  features: string[];
  assigned_agent: { id: number; display_name: string } | null;
  assigned_at: string | null;
}

export interface LicenseInfo {
  configured: boolean;
  valid?: boolean;
  problem?: string | null;
  platform_slug?: string;
  last_synced_at?: string | null;
  seats?: { used: number; max: number; free: number };
  licenses?: LicenseRecord[];
}

export interface AnalyticsSummary {
  from: string;
  to: string;
  conversations_per_day: { date: string; count: number }[];
  avg_handle_seconds: number | null;
  kb: { queries: number; hits: number; hit_rate: number | null };
  totals: {
    conversations: number;
    closed: number;
    abandoned: number;
    abandonment_rate: number | null;
    active_now: number;
    awaiting_now: number;
  };
  per_agent: { agent: string; handled: number; avg_resolution_seconds: number | null }[];
  top_missed_queries: { query: string; count: number }[];
}

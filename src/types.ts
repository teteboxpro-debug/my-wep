export type Language = 'en' | 'ar' | 'ru';

export type ContactType = 'telegram' | 'whatsapp' | 'email';

export type AccountStage = 'new' | 'paid' | 'active' | 'rejected';

export type DeliveryMode = 'link' | 'video' | 'both';
export type PreferredDelivery = 'video' | 'link';
export type VideoStoreCategory = 'vip-store' | 'free-store' | 'points-store';
export type VideoUploadSource = 'PHONE' | 'MEGA' | 'VPS';
export type VideoEntityType = 'vip_file' | 'free_video_code' | 'points_product';

export interface VideoUsageRef {
  entityType: VideoEntityType;
  storeLabel: 'VIP STORE' | 'FREE STORE' | 'FREE VIDEOS';
  id: number;
  name: string;
}

export interface VideoPublicMeta {
  id: number;
  displayName: string;
  fileSizeBytes: number;
  mimeType: string;
  playbackEnabled: boolean;
  downloadEnabled: boolean;
  streamUrl?: string;
  downloadEndpointUrl?: string;
}

export interface VideoAdminMeta {
  id: number;
  store_category: VideoStoreCategory;
  original_display_name: string;
  file_size_bytes: number;
  mime_type: string;
  playback_enabled: number;
  download_enabled: number;
  preferred_delivery: PreferredDelivery;
  delivery_mode: DeliveryMode;
  upload_source?: VideoUploadSource;
  uploaded_at: string;
}

export interface VideoLibraryItem extends VideoAdminMeta {
  storage_rel_path: string;
  available: boolean;
  usage_count: number;
  linked_products: VideoUsageRef[];
  can_delete: boolean;
  updated_at: string;
}

export interface VideoLibrarySummary {
  totalCount: number;
  linkedCount: number;
  unlinkedCount: number;
  totalStorageBytes: number;
}

export type MegaImportJobStatus =
  | 'QUEUED'
  | 'RESOLVING'
  | 'DOWNLOADING'
  | 'VALIDATING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface MegaImportJob {
  id: number;
  jobUid: string;
  storeCategory: VideoStoreCategory;
  fileName: string;
  status: MegaImportJobStatus;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  speedBytesPerSec: number;
  maxBytes: number;
  maxMb: number;
  videoId: number | null;
  video: VideoAdminMeta | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdByUsername: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: number;
  user_code: string;
  username: string;
  contact_type: ContactType;
  contact_value: string;
  access_code: string | null;
  access_code_used: number;
  status: 'active' | 'blocked' | 'pending';
  account_stage: AccountStage;
  failed_attempts: number;
  login_failed_attempts: number;
  activated_at: string | null;
  last_login: string | null;
  created_at: string;
  has_password?: boolean;
  session_expires_at?: string;
}

export interface FreeStoreUser {
  id: number;
  user_code: string;
  username: string;
  contact_type: ContactType;
  contact_value: string;
  referral_code: string;
  points_balance: number;
  status: 'active' | 'blocked';
  last_login: string | null;
  created_at: string;
  session_expires_at?: string;
}

export interface AdminUser {
  id: number;
  username: string;
  totpEnabled?: boolean;
  recoveryCodesRemaining?: number;
}

export interface PublicSettings {
  telegram_link: string;
  whatsapp_link: string;
  support_link: string;
  vip_support_contact_url?: string;
  vip_request_button_enabled?: string;
  vip_bot_redirect_enabled?: string;
  vip_bot_url?: string;
  vip_bot_disabled_message?: string;
  resolved_vip_bot_url?: string;
  existing_telegram_bot_url?: string;
  payment_url: string;
  instagram_link: string;
  twitter_link: string;
  youtube_link: string;
  store_contact_info: string;
  android_app_url: string;
  android_app_enabled: string;
  apple_app_url: string;
  apple_app_enabled: string;
}

export interface Category {
  id: number;
  name: string;
  sample_password_display: string;
  sort_order: number;
  file_count: number;
  created_at?: string;
}

export interface StoreFile {
  id: number;
  category_id: number;
  name: string;
  price: string;
  buy_link: string;
  has_sample_image: number;
  sample_image_count?: number;
  delivery_mode?: DeliveryMode;
  preferred_delivery?: PreferredDelivery;
  has_video?: number;
  created_at: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface AdminNotification {
  id: number;
  type: 'access_request' | 'blocked_user' | 'password_recovery' | 'security_alert';
  message: string;
  is_read: number;
  created_at: string;
}

export interface AdminManagedUser {
  id: number;
  user_code: string;
  username: string;
  contact_type: ContactType;
  contact_value: string;
  password_status: string;
  has_password?: number;
  access_code: string | null;
  access_code_used: number;
  status: 'active' | 'blocked' | 'pending';
  account_stage: AccountStage;
  failed_attempts: number;
  login_failed_attempts: number;
  activated_at: string | null;
  last_login: string | null;
  created_at: string;
  balance?: number;
}

export interface LoginAttemptRow {
  id: number;
  user_id: number;
  user_code: string | null;
  username: string;
  contact_value: string | null;
  login_method: string;
  failed_attempts_count: number;
  recorded_status: string;
  current_status: string | null;
  account_stage: AccountStage | null;
  current_failed_attempts: number | null;
  ip_address: string | null;
  created_at: string;
}

export interface AccessRequestRow {
  id: number;
  username: string;
  contact_type: ContactType;
  contact_value: string;
  payment_status: 'pending' | 'paid' | 'failed';
  request_status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface RecoveryRequestRow {
  id: number;
  contact_type: ContactType;
  contact_value: string;
  request_status: 'pending' | 'resolved';
  created_at: string;
  user_id: number | null;
  username: string | null;
}

export interface AdminFileRow {
  id: number;
  category_id: number;
  category_name: string;
  name: string;
  price: string;
  download_link: string;
  buy_link: string;
  has_sample_image: number;
  sample_slots?: number[];
  sample_image_count?: number;
  has_download_code: number;
  has_exact_product_code?: number;
  video_id?: number | null;
  delivery_mode?: DeliveryMode;
  preferred_delivery?: PreferredDelivery;
  has_video?: number;
  video?: VideoAdminMeta | null;
  created_at: string;
}

export interface PaymentTransactionRow {
  id: number;
  access_request_id: number | null;
  invoice_payload: string;
  telegram_payment_charge_id: string | null;
  amount_stars: number;
  currency: string;
  status: 'created' | 'paid' | 'failed';
  created_at: string;
  paid_at: string | null;
  username: string | null;
  contact_value: string | null;
}

export interface AdminStats {
  totalUsers: number;
  activeUsers: number;
  blockedUsers: number;
  pendingAccessRequests: number;
  paidAccessRequests: number;
  pendingRecovery: number;
  unreadNotifications: number;
  unreadSupportMessages?: number;
  unreadVipSupportMessages?: number;
  unreadFreeSupportMessages?: number;
  unreadVipRequestSupportMessages?: number;
  totalCategories: number;
  totalFiles: number;
}

export type SupportStoreType = 'vip' | 'free' | 'vip_request';

export interface SupportConversationSummary {
  id: number;
  store_type: SupportStoreType;
  user_id: number | null;
  free_user_id?: number | null;
  requester_telegram_username?: string;
  preferred_lang: Language;
  last_message_preview: string;
  last_message_at: string | null;
  unread_for_admin: number;
  unread_for_user: number;
  created_at: string;
  updated_at: string;
  user_code?: string;
  username?: string;
  contact_type?: ContactType;
  contact_value?: string;
  user_status?: 'active' | 'blocked' | 'pending';
  account_stage?: AccountStage | 'free' | 'vip_request';
}

export interface SupportMessageItem {
  id: number;
  conversation_id: number;
  store_type: SupportStoreType;
  user_id: number | null;
  free_user_id?: number | null;
  sender_role: 'user' | 'admin';
  original_text: string;
  original_lang: string | null;
  translated_text: string | null;
  translated_lang: string | null;
  translation_status: 'translated' | 'identical' | 'skipped' | 'failed' | 'none';
  is_read_by_admin: number;
  is_read_by_user: number;
  created_at: string;
}

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Gift,
  History,
  KeyRound,
  LogIn,
  LogOut,
  PackageCheck,
  Play,
  RefreshCw,
  ShoppingBag,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { ContactType, FreeStoreUser, Language } from '../types';
import { getDeviceRegistrationPayload } from '../utils/deviceIdentity';

export interface RewardsProfile {
  user_id: number;
  user_code: string;
  referral_code: string;
  points_balance: number;
  total_referral_count: number;
  total_referral_points: number;
  total_ads_watched: number;
  total_ad_points: number;
}

export interface RewardsAdsState {
  completedInWindow: number;
  remainingAds: number;
  maxAds: number;
  pointsEarnedInWindow: number;
  maxPoints: number;
  nextAvailableAt: string | null;
  configured: boolean;
  enabled: boolean;
  videoOnlyConfirmed: boolean;
  available: boolean;
  providerName: string;
}

export interface RewardsReferralRow {
  id: number;
  referrer_user_code: string;
  referred_user_code: string;
  points_awarded: number;
  status: string;
  created_at: string;
}

export interface RewardsTxRow {
  id: number;
  tx_uid: string;
  tx_type: 'AD_REWARD' | 'REFERRAL_REWARD' | 'POINTS_PURCHASE' | 'ADMIN_ADJUSTMENT';
  points_delta: number;
  balance_after: number;
  status: string;
  reference_uid: string | null;
  admin_username: string | null;
  reason: string | null;
  created_at: string;
}

export interface PointsStoreProduct {
  id: number;
  name: string;
  description: string;
  points_price: number;
  is_available: number;
  is_enabled: number;
  sample_slots: number[];
}

export interface PointsStorePurchase {
  id: number;
  order_uid: string;
  product_id: number;
  product_name_snapshot: string;
  points_spent: number;
  product_download_code?: string;
  status: string;
  created_at: string;
}

interface RewardsOverviewResponse {
  ok: boolean;
  profile: RewardsProfile;
  ads: RewardsAdsState;
  referrals: RewardsReferralRow[];
  transactions: RewardsTxRow[];
  purchases: PointsStorePurchase[];
  products: PointsStoreProduct[];
  requestAccessSupport?: {
    enabled: boolean;
    supportContactUrl: string;
  };
}

interface GetFreeRewardsSectionProps {
  lang: Language;
  currentFreeUser: FreeStoreUser | null;
  pendingReferralCode?: string;
  fallbackSupportContactUrl?: string;
  fallbackRequestAccessEnabled?: boolean;
  refreshSignal?: number;
  onOpenPointsShop: () => void;
  onFreeUserAuthenticated: (user: FreeStoreUser) => void;
  onFreeUserLogout: () => Promise<void>;
}

const COPY_MAP = {
  en: {
    portalTitle: 'POINTS, REFERRALS & REWARDS',
    portalSubtitle:
      'Sign in or create a FREE STORE account to track your FS User ID, share your referral link, watch verified video ads, and redeem rewards.',
    signInTab: 'Sign In',
    createTab: 'Create Free Account',
    identifierLabel: 'FREE STORE ID / Telegram / WhatsApp / Email',
    identifierPlaceholder: 'e.g. FS1234567, @username, or name@example.com',
    contactMethod: 'Contact Method',
    telegram: 'Telegram Username',
    whatsapp: 'WhatsApp Number',
    email: 'Email',
    usernameOpt: 'Display Name (Optional)',
    password: 'Password',
    confirmPassword: 'Confirm Password',
    referralCodeOpt: 'Referral Code (Optional)',
    appVerifyCodeReq: 'Registration Code',
    appVerifyCodePlaceholder: 'Enter your single-use Free Store registration code',
    appVerifyNotice:
      'Registration verification is active: click GET FREE REGISTRATION CODE to receive your single-use code from our Telegram bot (1 code per Telegram account, never expires).',
    getFreeRegCodeBtn: 'GET FREE REGISTRATION CODE',
    botNotConfiguredNote: 'Telegram bot link is not configured yet.',
    signInBtn: 'SIGN IN TO REWARDS',
    createBtn: 'CREATE ACCOUNT',
    myBalance: 'MY POINTS BALANCE',
    pts: 'POINTS',
    userId: 'User ID',
    requestAccessCode: 'REQUEST ACCESS CODE',
    copyRequestMsg: 'Copy Request Message',
    copiedRequestMsg: 'Message Copied!',
    payWithPointsLarge: 'BUY PRODUCTS WITH POINTS',
    payWithPointsSub: 'Open FREE STORE POINTS SHOP & unlock instant downloads',
    earnTab: 'EARN & HISTORY',
    purchasesTab: 'MY DOWNLOADS',
    refresh: 'Refresh',
    signOut: 'Sign Out',
    referralTitle: 'INVITE FRIENDS & EARN +2 POINTS',
    referralDesc:
      'Share your permanent referral link. You earn +2 points once a friend finishes creating a verified account through your link.',
    yourRefLink: 'Your Permanent Referral Link',
    copy: 'COPY',
    copied: 'COPIED',
    totalReferrals: 'Successful Referrals',
    totalRefPoints: 'Referral Points Earned',
    refHistory: 'Referral History',
    noReferrals: 'No referrals recorded yet.',
    watchAdsTitle: 'WATCH ADS & EARN POINTS',
    watchAdsSubtitle: 'Watch ads and earn up to 20 points every 12 hours.',
    watchAdBtn: 'WATCH AD',
    adsRemaining: 'Remaining in current 12h window',
    nextAvailable: 'Next ad slot opens at',
    adNotAvailableMsg: 'No advertisements are available right now. Please try again later.',
    adOpenVideoPrompt:
      'Your video advertisement session is ready. Complete the full video in the verified player — points (+2) are credited automatically once the server receives completion confirmation.',
    openVideoAdBtn: 'OPEN VIDEO AD PLAYER',
    checkRewardBtn: 'Check Reward Status',
    txHistoryTitle: 'Points Transaction History',
    noTx: 'No points transactions yet.',
    txTypeLabels: {
      AD_REWARD: 'Video Ad Reward',
      REFERRAL_REWARD: 'Referral Reward',
      POINTS_PURCHASE: 'Points Store Purchase',
      ADMIN_ADJUSTMENT: 'Admin Adjustment',
    },
    pointsStoreTitle: 'PAY WITH POINTS STORE',
    pointsStoreDesc:
      'Redeem your earned points for products. Purchased downloads remain unlocked in your account.',
    noProducts: 'No points-store products are available yet.',
    available: 'Available',
    outOfStock: 'Out of Stock',
    buyWithPoints: 'Buy with Points',
    insufficientPoints: 'Insufficient Points',
    confirmPurchaseTitle: 'Confirm Points Purchase',
    confirmPurchaseMsg: 'Spend points from your balance to unlock immediate download access?',
    confirmPayBtn: 'CONFIRM PURCHASE',
    cancel: 'Cancel',
    purchaseSuccessTitle: 'PURCHASE UNLOCKED',
    downloadNow: 'DOWNLOAD NOW',
    downloadCodeLabel: 'DOWNLOAD CODE',
    copyCode: 'COPY CODE',
    enterDownloadCode: 'Enter Download Code',
    verifyingCode: 'VERIFYING...',
    myPurchasesTitle: 'My Points Purchases',
    noPurchases: 'You have not purchased any products with points yet.',
    dateCol: 'Date',
    typeCol: 'Type',
    pointsCol: 'Points',
    statusCol: 'Status',
    detailsCol: 'Details',
    referredUserCol: 'Referred User ID',
  },
  ar: {
    portalTitle: 'النقاط والإحالات والمكافآت',
    portalSubtitle:
      'سجّل الدخول أو أنشئ حساباً في المتجر المجاني للحصول على معرّفك الخاص، ورابط الإحالة الدائم، ومشاهدة الإعلانات واستبدال النقاط.',
    signInTab: 'تسجيل الدخول',
    createTab: 'إنشاء حساب مجاني',
    identifierLabel: 'معرّف المتجر المجاني / تيليجرام / واتساب / البريد الإلكتروني',
    identifierPlaceholder: 'مثال: FS1234567 أو @username أو name@example.com',
    contactMethod: 'وسيلة التواصل',
    telegram: 'معرّف تيليجرام',
    whatsapp: 'رقم واتساب',
    email: 'البريد الإلكتروني',
    usernameOpt: 'اسم العرض (اختياري)',
    password: 'كلمة المرور',
    confirmPassword: 'تأكيد كلمة المرور',
    referralCodeOpt: 'رمز الإحالة (اختياري)',
    appVerifyCodeReq: 'رمز التسجيل',
    appVerifyCodePlaceholder: 'أدخل رمز التسجيل أحادي الاستخدام من بوت تيليجرام',
    appVerifyNotice:
      'التحقق من التسجيل مفعّل: اضغط على زر الحصول على رمز التسجيل المجاني لاستلام رمزك أحادي الاستخدام من بوت تيليجرام (رمز واحد فقط لكل حساب تيليجرام).',
    getFreeRegCodeBtn: 'احصل على رمز التسجيل المجاني (GET FREE REGISTRATION CODE)',
    botNotConfiguredNote: 'رابط بوت تيليجرام غير مُعد حالياً.',
    signInBtn: 'تسجيل الدخول للمكافآت',
    createBtn: 'إنشاء الحساب',
    myBalance: 'رصيد نقاطي',
    pts: 'نقطة',
    userId: 'معرّف المستخدم',
    requestAccessCode: 'طلب رمز الدخول (REQUEST ACCESS CODE)',
    copyRequestMsg: 'نسخ رسالة الطلب',
    copiedRequestMsg: 'تم نسخ الرسالة!',
    payWithPointsLarge: 'شراء المنتجات مقابل النقاط',
    payWithPointsSub: 'فتح متجر النقاط لاستبدال نقاطك والحصول على روابط التنزيل',
    earnTab: 'اكسب النقاط والسجل',
    purchasesTab: 'مشترياتي وتنزيلاتي',
    refresh: 'تحديث',
    signOut: 'تسجيل الخروج',
    referralTitle: 'ادعُ أصدقاءك واربح +2 نقطة',
    referralDesc:
      'شارك رابط الإحالة الدائم الخاص بك. تحصل على +2 نقطة عند إتمام كل صديق لتسجيل حساب جديد عبر رابطك.',
    yourRefLink: 'رابط الإحالة الدائم الخاص بك',
    copy: 'نسخ',
    copied: 'تم النسخ',
    totalReferrals: 'إجمالي الإحالات الناجحة',
    totalRefPoints: 'نقاط الإحالة المكتسبة',
    refHistory: 'سجل الإحالات',
    noReferrals: 'لا توجد إحالات مسجلة بعد.',
    watchAdsTitle: 'شاهد الإعلانات واربح النقاط',
    watchAdsSubtitle: 'شاهد الإعلانات واربح حتى 20 نقطة كل 12 ساعة.',
    watchAdBtn: 'مشاهدة إعلان',
    adsRemaining: 'المتبقي خلال نافذة 12 ساعة الحالية',
    nextAvailable: 'الإعلان القادم متاح في',
    adNotAvailableMsg: 'لا توجد إعلانات متاحة حالياً. يرجى المحاولة لاحقاً.',
    adOpenVideoPrompt:
      'جلسة إعلان الفيديو جاهزة. شاهد الفيديو كاملاً عبر المشغّل المعتمد — تُضاف (+2 نقطة) تلقائياً فور تأكيد الشبكة للخادم.',
    openVideoAdBtn: 'فتح مشغّل إعلان الفيديو',
    checkRewardBtn: 'التحقق من المكافأة',
    txHistoryTitle: 'سجل معاملات النقاط',
    noTx: 'لا توجد معاملات نقاط بعد.',
    txTypeLabels: {
      AD_REWARD: 'مكافأة إعلان فيديو',
      REFERRAL_REWARD: 'مكافأة إحالة',
      POINTS_PURCHASE: 'شراء من متجر النقاط',
      ADMIN_ADJUSTMENT: 'تعديل إداري',
    },
    pointsStoreTitle: 'متجر الدفع بالنقاط',
    pointsStoreDesc: 'استبدل نقاطك المكتسبة بمنتجات متاحة وتنزيل مباشر دائم في حسابك.',
    noProducts: 'لا توجد منتجات متاحة في متجر النقاط حالياً.',
    available: 'متاح',
    outOfStock: 'غير متوفر مؤقتاً',
    buyWithPoints: 'شراء بالنقاط',
    insufficientPoints: 'النقاط غير كافية',
    confirmPurchaseTitle: 'تأكيد الشراء بالنقاط',
    confirmPurchaseMsg: 'هل تريد خصم النقاط من رصيدك لفتح رابط التنزيل فوراً؟',
    confirmPayBtn: 'تأكيد الشراء',
    cancel: 'إلغاء',
    purchaseSuccessTitle: 'تم فتح المنتج بنجاح',
    downloadNow: 'تنزيل الآن',
    downloadCodeLabel: 'رمز التنزيل',
    copyCode: 'نسخ الرمز',
    enterDownloadCode: 'أدخل رمز التنزيل',
    verifyingCode: 'جارٍ التحقق...',
    myPurchasesTitle: 'مشترياتي بالنقاط',
    noPurchases: 'لم تشترِ أي منتجات بالنقاط بعد.',
    dateCol: 'التاريخ',
    typeCol: 'النوع',
    pointsCol: 'النقاط',
    statusCol: 'الحالة',
    detailsCol: 'التفاصيل',
    referredUserCol: 'معرّف المُحال',
  },
  ru: {
    portalTitle: 'БАЛЛЫ, РЕФЕРАЛЫ И НАГРАДЫ',
    portalSubtitle:
      'Войдите или создайте аккаунт FREE STORE, чтобы получить ID, реферальную ссылку, смотреть видеорекламу и обменивать баллы.',
    signInTab: 'Войти',
    createTab: 'Создать аккаунт',
    identifierLabel: 'ID FREE STORE / Telegram / WhatsApp / Email',
    identifierPlaceholder: 'Напр.: FS1234567, @username или name@example.com',
    contactMethod: 'Способ связи',
    telegram: 'Имя в Telegram',
    whatsapp: 'Номер WhatsApp',
    email: 'Email',
    usernameOpt: 'Имя (необязательно)',
    password: 'Пароль',
    confirmPassword: 'Подтвердите пароль',
    referralCodeOpt: 'Реферальный код (необязательно)',
    appVerifyCodeReq: 'Код регистрации',
    appVerifyCodePlaceholder: 'Введите одноразовый код регистрации из Telegram-бота',
    appVerifyNotice:
      'Проверка регистрации включена: нажмите «Получить код регистрации», чтобы получить одноразовый код в Telegram-боте (1 код на Telegram-аккаунт).',
    getFreeRegCodeBtn: 'ПОЛУЧИТЬ КОД РЕГИСТРАЦИИ',
    botNotConfiguredNote: 'Ссылка на Telegram-бота ещё не настроена.',
    signInBtn: 'ВОЙТИ В НАГРАДЫ',
    createBtn: 'СОЗДАТЬ АККАУНТ',
    myBalance: 'МОЙ БАЛАНС БАЛЛОВ',
    pts: 'БАЛЛОВ',
    userId: 'ID пользователя',
    requestAccessCode: 'ЗАПРОСИТЬ КОД ДОСТУПА',
    copyRequestMsg: 'Копировать сообщение',
    copiedRequestMsg: 'Скопировано!',
    payWithPointsLarge: 'КУПИТЬ ТОВАРЫ ЗА БАЛЛЫ',
    payWithPointsSub: 'Открыть магазин баллов FREE STORE и получить загрузку',
    earnTab: 'ЗАРАБОТОК И ИСТОРИЯ',
    purchasesTab: 'МОИ ЗАГРУЗКИ',
    refresh: 'Обновить',
    signOut: 'Выйти',
    referralTitle: 'ПРИГЛАШАЙТЕ ДРУЗЕЙ (+2 БАЛЛА)',
    referralDesc:
      'Делитесь постоянной реферальной ссылкой и получайте +2 балла после регистрации каждого приглашённого друга.',
    yourRefLink: 'Ваша постоянная реферальная ссылка',
    copy: 'КОПИРОВАТЬ',
    copied: 'СКОПИРОВАНО',
    totalReferrals: 'Успешные рефералы',
    totalRefPoints: 'Баллы за рефералов',
    refHistory: 'История рефералов',
    noReferrals: 'Рефералов пока нет.',
    watchAdsTitle: 'СМОТРИТЕ РЕКЛАМУ И ПОЛУЧАЙТЕ БАЛЛЫ',
    watchAdsSubtitle: 'Смотрите видеорекламу и получайте до 20 баллов каждые 12 часов.',
    watchAdBtn: 'СМОТРЕТЬ РЕКЛАМУ',
    adsRemaining: 'Осталось в текущем 12-часовом окне',
    nextAvailable: 'Следующий слот откроется в',
    adNotAvailableMsg: 'Реклама сейчас недоступна. Пожалуйста, попробуйте позже.',
    adOpenVideoPrompt:
      'Сеанс видеорекламы готов. Досмотрите видео в проверенном плеере — +2 балла начисляются автоматически после серверного подтверждения.',
    openVideoAdBtn: 'ОТКРЫТЬ ВИДЕОПЛЕЕР',
    checkRewardBtn: 'Проверить начисление',
    txHistoryTitle: 'История операций с баллами',
    noTx: 'Операций с баллами пока нет.',
    txTypeLabels: {
      AD_REWARD: 'Награда за видео',
      REFERRAL_REWARD: 'Реферальная награда',
      POINTS_PURCHASE: 'Покупка за баллы',
      ADMIN_ADJUSTMENT: 'Корректировка админом',
    },
    pointsStoreTitle: 'МАГАЗИН ЗА БАЛЛЫ',
    pointsStoreDesc:
      'Обменивайте накопленные баллы на товары. Ссылки на скачивание сохраняются в вашем аккаунте.',
    noProducts: 'Товаров за баллы пока нет.',
    available: 'В наличии',
    outOfStock: 'Нет в наличии',
    buyWithPoints: 'Купить за баллы',
    insufficientPoints: 'Недостаточно баллов',
    confirmPurchaseTitle: 'Подтверждение покупки за баллы',
    confirmPurchaseMsg: 'Списать баллы с баланса для немедленного доступа к скачиванию?',
    confirmPayBtn: 'ПОДТВЕРДИТЬ',
    cancel: 'Отмена',
    purchaseSuccessTitle: 'ПОКУПКА РАЗБЛОКИРОВАНА',
    downloadNow: 'СКАЧАТЬ СЕЙЧАС',
    downloadCodeLabel: 'КОД ЗАГРУЗКИ',
    copyCode: 'КОПИРОВАТЬ КОД',
    enterDownloadCode: 'Введите код загрузки',
    verifyingCode: 'ПРОВЕРКА...',
    myPurchasesTitle: 'Мои покупки за баллы',
    noPurchases: 'Вы ещё не покупали товары за баллы.',
    dateCol: 'Дата',
    typeCol: 'Тип',
    pointsCol: 'Баллы',
    statusCol: 'Статус',
    detailsCol: 'Детали',
    referredUserCol: 'ID приглашённого',
  },
} as const;

function getSafeHttpUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function buildAccessRequestMessage(userCode: string): string {
  return `Hello, I would like to request a GET FREE access code.\n\nMy User ID: ${userCode}`;
}

function buildSupportPrefillHref(baseUrl: string, userCode: string): string {
  const safeBase = getSafeHttpUrl(baseUrl);
  if (!safeBase) return '';
  const message = buildAccessRequestMessage(userCode);
  try {
    const parsed = new URL(safeBase);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'wa.me' ||
      host.endsWith('.whatsapp.com') ||
      host === 'whatsapp.com' ||
      host === 't.me' ||
      host === 'telegram.me'
    ) {
      parsed.searchParams.set('text', message);
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return safeBase;
  }
}

export function GetFreeRewardsSection({
  lang,
  currentFreeUser,
  pendingReferralCode = '',
  fallbackSupportContactUrl = '',
  fallbackRequestAccessEnabled = false,
  refreshSignal = 0,
  onOpenPointsShop,
  onFreeUserAuthenticated,
  onFreeUserLogout,
}: GetFreeRewardsSectionProps) {
  const t = COPY_MAP[lang];

  // Auth box state when not logged in
  const [authTab, setAuthTab] = useState<'login' | 'register'>(
    pendingReferralCode ? 'register' : 'login'
  );
  const [loginId, setLoginId] = useState('');
  const [loginPwd, setLoginPwd] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [regContactType, setRegContactType] = useState<ContactType>('telegram');
  const [regContactValue, setRegContactValue] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPwd, setRegConfirmPwd] = useState('');
  const [regReferralCode, setRegReferralCode] = useState(pendingReferralCode);
  const [regAppVerifyCode, setRegAppVerifyCode] = useState('');
  const [appVerificationRequired, setAppVerificationRequired] = useState(false);
  const [telegramBotUrl, setTelegramBotUrl] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);

  // Rewards state when authenticated
  const [activeSubTab, setActiveSubTab] = useState<'earn' | 'purchases'>('earn');
  const [overview, setOverview] = useState<RewardsOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedSupportMsg, setCopiedSupportMsg] = useState(false);
  const [downloadCodeInputs, setDownloadCodeInputs] = useState<Record<string, string>>({});
  const [copiedDownloadCodeUid, setCopiedDownloadCodeUid] = useState<string | null>(null);
  const [verifyingOrderUid, setVerifyingOrderUid] = useState<string | null>(null);
  const [downloadVerifyErrors, setDownloadVerifyErrors] = useState<Record<string, string>>({});
  const [verifiedDownloadUrls, setVerifiedDownloadUrls] = useState<Record<string, string>>({});

  // Video Ads session state
  const [adStarting, setAdStarting] = useState(false);
  const [adStatusNotice, setAdStatusNotice] = useState<string | null>(null);
  const [activeAdSession, setActiveAdSession] = useState<{
    sessionToken: string;
    slotNumber: number;
    launchUrl: string;
  } | null>(null);

  const loadRewardsOverview = useCallback(async (silent = false) => {
    if (!currentFreeUser) return;
    if (!silent) setLoadingOverview(true);
    setOverviewError(null);
    try {
      const res = await apiRequest<RewardsOverviewResponse>('/api/get-free/rewards/overview');
      setOverview(res);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Unable to load rewards data.'
      );
    } finally {
      if (!silent) setLoadingOverview(false);
    }
  }, [currentFreeUser]);

  useEffect(() => {
    let active = true;
    apiRequest<{
      ok: boolean;
      app_verification_required?: boolean;
      telegram_bot_url?: string;
    }>('/api/get-free/auth/config')
      .then((res) => {
        if (active) {
          setAppVerificationRequired(Boolean(res.app_verification_required));
          setTelegramBotUrl(getSafeHttpUrl(res.telegram_bot_url));
        }
      })
      .catch(() => {
        // Ignore transient config fetch error
      });
    return () => {
      active = false;
    };
  }, [refreshSignal]);

  useEffect(() => {
    if (currentFreeUser) {
      void loadRewardsOverview();
    } else {
      setOverview(null);
      setActiveAdSession(null);
    }
  }, [currentFreeUser, loadRewardsOverview, refreshSignal]);

  // Poll overview periodically while a verified video ad session is open so S2S postback credits show up promptly
  useEffect(() => {
    if (!activeAdSession || !currentFreeUser) return;
    const prevCount = overview?.ads.completedInWindow ?? 0;
    const interval = window.setInterval(async () => {
      try {
        const res = await apiRequest<RewardsOverviewResponse>('/api/get-free/rewards/overview');
        setOverview(res);
        if (res.ads.completedInWindow > prevCount) {
          setActiveAdSession(null);
          setAdStatusNotice(null);
        }
      } catch {
        // ignore transient polling failure
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [activeAdSession, currentFreeUser, overview?.ads.completedInWindow]);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const deviceSignals = await getDeviceRegistrationPayload();
      const res = await apiRequest<{ ok: boolean; user: FreeStoreUser }>('/api/get-free/auth/login', {
        method: 'POST',
        body: {
          identifier: loginId.trim(),
          password: loginPwd,
          clientDeviceId: deviceSignals.clientDeviceId,
          browserFingerprint: deviceSignals.browserFingerprint,
        },
      });
      onFreeUserAuthenticated(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);

    if (regPassword !== regConfirmPwd) {
      setAuthError(
        lang === 'ar'
          ? 'كلمتا المرور غير متطابقتين.'
          : lang === 'ru'
          ? 'Пароли не совпадают.'
          : 'Passwords do not match.'
      );
      return;
    }

    setAuthLoading(true);
    try {
      const deviceSignals = await getDeviceRegistrationPayload();
      const res = await apiRequest<{ ok: boolean; user: FreeStoreUser }>('/api/get-free/auth/register', {
        method: 'POST',
        body: {
          contactType: regContactType,
          contactValue: regContactValue.trim(),
          username: regUsername.trim(),
          password: regPassword,
          confirmPassword: regConfirmPwd,
          clientDeviceId: deviceSignals.clientDeviceId,
          browserFingerprint: deviceSignals.browserFingerprint,
          ...(regReferralCode.trim() ? { referralCode: regReferralCode.trim() } : {}),
          ...(appVerificationRequired
            ? {
                appRegistrationCode: regAppVerifyCode.trim(),
              }
            : {}),
        },
      });
      onFreeUserAuthenticated(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCopyReferralLink() {
    if (!overview?.profile.referral_code) return;
    const url = `${window.location.origin}/?ref=${encodeURIComponent(
      overview.profile.referral_code
    )}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedRef(true);
      window.setTimeout(() => setCopiedRef(false), 2500);
    } catch {
      // Fallback hidden/ignored if clipboard blocked
    }
  }

  async function handleWatchAdClick() {
    setAdStatusNotice(null);
    setActiveAdSession(null);
    setAdStarting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        available: boolean;
        configured: boolean;
        reason?: string;
        message?: string;
        sessionToken?: string;
        slotNumber?: number;
        launchUrl?: string;
      }>('/api/get-free/ads/start', {
        method: 'POST',
      });

      const safeLaunch = getSafeHttpUrl(res.launchUrl);
      if (res.ok && res.available && safeLaunch && res.sessionToken) {
        setActiveAdSession({
          sessionToken: res.sessionToken,
          slotNumber: res.slotNumber || 1,
          launchUrl: safeLaunch,
        });
      } else {
        setAdStatusNotice(t.adNotAvailableMsg);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setAdStatusNotice(err.message);
      } else {
        setAdStatusNotice(t.adNotAvailableMsg);
      }
      void loadRewardsOverview(true);
    } finally {
      setAdStarting(false);
    }
  }

  async function handleVerifyPurchaseDownload(orderUid: string) {
    const code = (downloadCodeInputs[orderUid] || '').trim();
    if (!code || verifyingOrderUid === orderUid) return;
    setVerifyingOrderUid(orderUid);
    setDownloadVerifyErrors((prev) => ({ ...prev, [orderUid]: '' }));
    try {
      const res = await apiRequest<{ ok: boolean; resolved_download_url: string }>(
        `/api/get-free/points-store/purchases/${encodeURIComponent(orderUid)}/verify-download`,
        {
          method: 'POST',
          body: { downloadCode: code },
        }
      );
      const safeUrl = getSafeHttpUrl(res.resolved_download_url);
      if (!safeUrl) {
        setDownloadVerifyErrors((prev) => ({
          ...prev,
          [orderUid]: 'Download link is unavailable.',
        }));
        return;
      }
      setVerifiedDownloadUrls((prev) => ({ ...prev, [orderUid]: safeUrl }));
      const link = document.createElement('a');
      link.href = safeUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      setDownloadVerifyErrors((prev) => ({
        ...prev,
        [orderUid]: err instanceof Error ? err.message : 'Incorrect Download Code.',
      }));
    } finally {
      setVerifyingOrderUid(null);
    }
  }

  const referralUrl = overview?.profile.referral_code
    ? `${window.location.origin}/?ref=${overview.profile.referral_code}`
    : '';

  return (
    <div className="space-y-4">
      {/* Compact Soft Pink & Gold Rewards Header Card */}
      <div className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase text-[#7A5B11]">
              <Gift className="w-4 h-4 shrink-0 text-[#C69316]" />
              <span>{t.portalTitle}</span>
            </div>
            {!currentFreeUser && (
              <p className="text-xs text-[#8C6D1F] leading-relaxed max-w-2xl">
                {t.portalSubtitle}
              </p>
            )}
          </div>

          {currentFreeUser && overview && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadRewardsOverview()}
                disabled={loadingOverview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#5F4509] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
                <span>{t.refresh}</span>
              </button>
              <button
                type="button"
                onClick={() => void onFreeUserLogout()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.signOut}</span>
              </button>
            </div>
          )}
        </div>

        {/* Unauthenticated Sign In / Create Free Account Card */}
        {!currentFreeUser && (
          <div className="rounded-xl bg-white text-[#5F4509] border border-[#D4AF37]/60 p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthTab('login');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  authTab === 'login'
                    ? 'bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] text-[#1A1200] border-[#D4AF37] shadow-xs'
                    : 'bg-[#FFF7FA] text-[#7A5B11] border-[#D4AF37]/50 hover:bg-[#FFF0F6]'
                }`}
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>{t.signInTab}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthTab('register');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  authTab === 'register'
                    ? 'bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] text-[#1A1200] border-[#D4AF37] shadow-xs'
                    : 'bg-[#FFF7FA] text-[#7A5B11] border-[#D4AF37]/50 hover:bg-[#FFF0F6]'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                <span>{t.createTab}</span>
              </button>
            </div>

            {authTab === 'login' ? (
              <form onSubmit={handleSignIn} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {t.identifierLabel}
                  </label>
                  <input
                    type="text"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={loginId}
                    onChange={(e) => setLoginId(e.target.value)}
                    placeholder={t.identifierPlaceholder}
                    className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {t.password}
                  </label>
                  <div className="relative">
                    <input
                      type={showLoginPwd ? 'text' : 'password'}
                      required
                      value={loginPwd}
                      onChange={(e) => setLoginPwd(e.target.value)}
                      className="w-full ps-3.5 pe-10 py-2 text-sm bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPwd((v) => !v)}
                      className="absolute top-1/2 -translate-y-1/2 end-3 text-[#A68942] hover:text-[#7A5B11] cursor-pointer"
                    >
                      {showLoginPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {authError && (
                  <div className="p-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                    {authError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer"
                >
                  {authLoading ? '...' : t.signInBtn}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {t.contactMethod}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['telegram', 'whatsapp', 'email'] as ContactType[]).map((ct) => (
                      <button
                        key={ct}
                        type="button"
                        onClick={() => {
                          setRegContactType(ct);
                          setAuthError(null);
                        }}
                        className={`py-2 px-2 rounded-xl text-[11px] font-bold border cursor-pointer ${
                          regContactType === ct
                            ? 'bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] border-[#D4AF37]'
                            : 'bg-[#FFF7FA] text-[#8C6D1F] border-[#D4AF37]/50 hover:bg-[#FFF0F6]'
                        }`}
                      >
                        {ct === 'telegram' ? t.telegram : ct === 'whatsapp' ? t.whatsapp : t.email}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                      {regContactType === 'telegram'
                        ? t.telegram
                        : regContactType === 'whatsapp'
                        ? t.whatsapp
                        : t.email}
                    </label>
                    <input
                      type={
                        regContactType === 'email'
                          ? 'email'
                          : regContactType === 'whatsapp'
                          ? 'tel'
                          : 'text'
                      }
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={regContactValue}
                      onChange={(e) => setRegContactValue(e.target.value)}
                      placeholder={
                        regContactType === 'telegram'
                          ? '@username'
                          : regContactType === 'whatsapp'
                          ? '+966501234567'
                          : 'name@example.com'
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                      {t.usernameOpt}
                    </label>
                    <input
                      type="text"
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                      {t.password}
                    </label>
                    <div className="relative">
                      <input
                        type={showRegPwd ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full ps-3.5 pe-10 py-2 text-sm bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPwd((v) => !v)}
                        className="absolute top-1/2 -translate-y-1/2 end-3 text-[#A68942] hover:text-[#7A5B11] cursor-pointer"
                      >
                        {showRegPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                      {t.confirmPassword}
                    </label>
                    <input
                      type={showRegPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={regConfirmPwd}
                      onChange={(e) => setRegConfirmPwd(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {t.referralCodeOpt}
                  </label>
                  <input
                    type="text"
                    value={regReferralCode}
                    onChange={(e) => setRegReferralCode(e.target.value)}
                    placeholder="FSRXXXXXXX"
                    className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-[#FFF7FA] border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                  />
                </div>

                {appVerificationRequired && (
                  <div className="p-3.5 rounded-xl border border-[#D4AF37] bg-[#FCFBF7] space-y-3">
                    <p className="text-[11px] font-medium text-[#7A5B11] leading-relaxed">
                      {t.appVerifyNotice}
                    </p>
                    {telegramBotUrl ? (
                      <a
                        href={telegramBotUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-2.5 px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-display text-xs font-bold tracking-wider uppercase inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <KeyRound className="w-4 h-4 shrink-0" />
                        <span>{t.getFreeRegCodeBtn}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ) : (
                      <p className="text-[11px] font-semibold text-amber-700">
                        {t.botNotConfiguredNote}
                      </p>
                    )}
                    <div>
                      <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                        {t.appVerifyCodeReq}
                      </label>
                      <input
                        type="text"
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={regAppVerifyCode}
                        onChange={(e) => setRegAppVerifyCode(e.target.value)}
                        placeholder={t.appVerifyCodePlaceholder}
                        className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#D4AF37]/70 rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                      />
                    </div>
                  </div>
                )}

                {authError && (
                  <div className="p-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                    {authError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer"
                >
                  {authLoading ? '...' : t.createBtn}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Authenticated Points Summary + Navigation Tabs */}
        {currentFreeUser && overview && (
          <div className="space-y-3">
            <div className="rounded-xl bg-white border border-[#D4AF37] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#7A5B11]">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFF0F6] border border-[#D4AF37]/60 text-[#5F4509] font-mono-tabular">
                    <UserCheck className="w-3.5 h-3.5 text-[#C69316]" />
                    {t.userId}: {overview.profile.user_code}
                  </span>
                  <span className="text-[#8C6D1F]">({currentFreeUser.username})</span>
                  {(() => {
                    const supportUrl =
                      overview.requestAccessSupport?.supportContactUrl ||
                      (fallbackRequestAccessEnabled ? fallbackSupportContactUrl : '');
                    const enabled =
                      overview.requestAccessSupport !== undefined
                        ? overview.requestAccessSupport.enabled
                        : Boolean(fallbackRequestAccessEnabled && supportUrl);
                    const href = enabled
                      ? buildSupportPrefillHref(supportUrl, overview.profile.user_code)
                      : '';
                    if (!enabled || !href) return null;

                    return (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            try {
                              void navigator.clipboard?.writeText(
                                buildAccessRequestMessage(overview.profile.user_code)
                              );
                            } catch {
                              // ignore
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] text-[11px] font-bold uppercase shadow-xs"
                        >
                          <KeyRound className="w-3 h-3 shrink-0" />
                          <span>{t.requestAccessCode}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        <button
                          type="button"
                          title={t.copyRequestMsg}
                          onClick={() => {
                            try {
                              void navigator.clipboard
                                ?.writeText(buildAccessRequestMessage(overview.profile.user_code))
                                .then(() => {
                                  setCopiedSupportMsg(true);
                                  window.setTimeout(() => setCopiedSupportMsg(false), 2200);
                                });
                            } catch {
                              // ignore
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#D4AF37]/60 bg-[#FFF7FA] hover:bg-[#FFF0F6] text-[#7A5B11] text-[11px] font-semibold cursor-pointer"
                        >
                          {copiedSupportMsg ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>{t.copiedRequestMsg}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span className="hidden sm:inline">{t.copyRequestMsg}</span>
                            </>
                          )}
                        </button>
                      </span>
                    );
                  })()}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-[#9A7B2C] font-bold pt-0.5">
                  {t.myBalance}
                </div>
                <div className="flex items-baseline gap-2">
                  <Coins className="w-6 h-6 text-[#C69316] self-center shrink-0" />
                  <span className="font-display text-2xl sm:text-3xl font-bold text-[#5F4509] font-mono-tabular">
                    {overview.profile.points_balance.toLocaleString()}
                  </span>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#9A7B2C]">
                    {t.pts}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FFF0F6] border border-[#D4AF37]/60 text-xs font-bold text-[#7A5B11]">
                  <Coins className="w-3.5 h-3.5 text-[#C69316]" />
                  <span>{overview.profile.points_balance.toLocaleString()} {t.pts}</span>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setActiveSubTab('earn')}
                className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer truncate ${
                  activeSubTab === 'earn'
                    ? 'bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] text-[#1A1200] border-[#D4AF37] shadow-xs'
                    : 'bg-white text-[#7A5B11] border-[#D4AF37]/60 hover:bg-[#FFF7FA]'
                }`}
              >
                {t.earnTab}
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('purchases')}
                className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer truncate ${
                  activeSubTab === 'purchases'
                    ? 'bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] text-[#1A1200] border-[#D4AF37] shadow-xs'
                    : 'bg-white text-[#7A5B11] border-[#D4AF37]/60 hover:bg-[#FFF7FA]'
                }`}
              >
                {t.purchasesTab} ({overview.purchases.length})
              </button>
            </div>
          </div>
        )}

        {/* ONE LARGE PROMINENT GOLD BUTTON FOR FREE STORE POINTS SHOP */}
        <button
          type="button"
          onClick={onOpenPointsShop}
          className="w-full rounded-2xl bg-gradient-to-r from-[#B8860B] via-[#E5B83B] to-[#C69316] hover:from-[#9F7308] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] border-2 border-[#D4AF37] shadow-md hover:shadow-lg px-4 sm:px-5 py-3.5 sm:py-5 transition-all cursor-pointer flex items-center justify-center gap-2.5 sm:gap-3 text-center"
        >
          <ShoppingBag className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-xl font-bold tracking-wide leading-tight">
              {t.payWithPointsLarge}
            </div>
            <div className="text-[11px] sm:text-xs font-semibold text-[#3D2C00] mt-0.5">
              {t.payWithPointsSub}
            </div>
          </div>
        </button>

        {overviewError && (
          <div className="p-3 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs">
            {overviewError}
          </div>
        )}
      </div>

      {/* EARN POINTS SUB-TAB (REFERRAL + WATCH ADS + LEDGER) */}
      {currentFreeUser && overview && activeSubTab === 'earn' && (
        <div className="space-y-4">
          {/* 1. WATCH ADS & EARN POINTS */}
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                    <Play className="w-4 h-4 text-[#C69316]" />
                  </div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#5F4509]">
                    {t.watchAdsTitle}
                  </h2>
                </div>
                <p className="text-xs text-[#8C6D1F]">{t.watchAdsSubtitle}</p>
              </div>

              <button
                type="button"
                disabled={adStarting || overview.ads.remainingAds <= 0}
                onClick={() => void handleWatchAdClick()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-50 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer shrink-0"
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>{adStarting ? '...' : t.watchAdBtn}</span>
              </button>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 sm:gap-2">
              {Array.from({ length: 10 }, (_, idx) => {
                const slotNum = idx + 1;
                const completed = slotNum <= overview.ads.completedInWindow;
                return (
                  <div
                    key={slotNum}
                    className={`h-10 rounded-xl border flex flex-col items-center justify-center font-mono-tabular text-xs font-bold transition-all ${
                      completed
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                        : 'bg-white border-[#D4AF37]/60 text-[#7A5B11]'
                    }`}
                  >
                    {completed ? <Check className="w-4 h-4" /> : <span>{slotNum}</span>}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#7A5B11] bg-white border border-[#D4AF37]/50 rounded-xl px-3.5 py-2.5">
              <span>
                {t.adsRemaining}:{' '}
                <strong className="text-[#5F4509] font-mono-tabular">
                  {overview.ads.remainingAds} / {overview.ads.maxAds}
                </strong>{' '}
                ({overview.ads.pointsEarnedInWindow} / {overview.ads.maxPoints} {t.pts})
              </span>
              {overview.ads.nextAvailableAt && (
                <span className="inline-flex items-center gap-1 text-[#9A7B2C] font-semibold">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  {t.nextAvailable}:{' '}
                  {new Date(overview.ads.nextAvailableAt).toLocaleString()}
                </span>
              )}
            </div>

            {adStatusNotice && (
              <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-medium">
                {adStatusNotice}
              </div>
            )}

            {activeAdSession && (
              <div className="p-3.5 rounded-xl border border-[#D4AF37] bg-white space-y-2.5">
                <p className="text-xs text-[#5F4509] leading-relaxed">
                  {t.adOpenVideoPrompt}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={activeAdSession.launchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] text-xs font-bold"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.openVideoAdBtn}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void loadRewardsOverview(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D4AF37] text-[#5F4509] bg-[#FFF7FA] hover:bg-[#FFF0F6] text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t.checkRewardBtn}</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 2. REFERRAL SYSTEM CARD */}
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-[#C69316]" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-[#5F4509]">
                  {t.referralTitle}
                </h2>
                <p className="text-xs text-[#8C6D1F] leading-relaxed">
                  {t.referralDesc}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7A5B11]">
                {t.yourRefLink}
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={referralUrl}
                  className="flex-1 px-3 py-2 text-xs font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyReferralLink()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] text-[#1A1200] text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer shrink-0"
                >
                  {copiedRef ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedRef ? t.copied : t.copy}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/50">
                <div className="text-[11px] text-[#8C6D1F]">{t.totalReferrals}</div>
                <div className="mt-0.5 text-xl font-bold font-mono-tabular text-[#5F4509]">
                  {overview.profile.total_referral_count}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/50">
                <div className="text-[11px] text-[#8C6D1F]">{t.totalRefPoints}</div>
                <div className="mt-0.5 text-xl font-bold font-mono-tabular text-emerald-700">
                  +{overview.profile.total_referral_points}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#7A5B11]">
                {t.refHistory}
              </h3>
              {overview.referrals.length === 0 ? (
                <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] text-center">
                  {t.noReferrals}
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#D4AF37]/50 rounded-xl bg-white">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#FFF7FA] text-[#7A5B11] border-b border-[#D4AF37]/30">
                        <th className="py-2 px-3 text-start">{t.referredUserCol}</th>
                        <th className="py-2 px-3 text-start">{t.pointsCol}</th>
                        <th className="py-2 px-3 text-start">{t.statusCol}</th>
                        <th className="py-2 px-3 text-start">{t.dateCol}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D4AF37]/20 text-[#5F4509]">
                      {overview.referrals.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 font-mono-tabular">{r.referred_user_code}</td>
                          <td className="py-2 px-3 font-mono-tabular text-emerald-700">
                            +{r.points_awarded}
                          </td>
                          <td className="py-2 px-3">{r.status}</td>
                          <td className="py-2 px-3 text-[#8C6D1F]">
                            {new Date(r.created_at).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* 3. TRANSACTION HISTORY */}
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#C69316]" />
              <h2 className="font-display text-base sm:text-lg font-bold text-[#5F4509]">
                {t.txHistoryTitle}
              </h2>
            </div>

            {overview.transactions.length === 0 ? (
              <div className="p-4 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] text-center">
                {t.noTx}
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#D4AF37]/50 rounded-xl bg-white">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FFF7FA] text-[#7A5B11] border-b border-[#D4AF37]/30">
                      <th className="py-2 px-3 text-start">{t.typeCol}</th>
                      <th className="py-2 px-3 text-start">{t.pointsCol}</th>
                      <th className="py-2 px-3 text-start">{t.detailsCol}</th>
                      <th className="py-2 px-3 text-start">{t.statusCol}</th>
                      <th className="py-2 px-3 text-start">{t.dateCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D4AF37]/20 text-[#5F4509]">
                    {overview.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2 px-3 font-semibold whitespace-nowrap">
                          {t.txTypeLabels[tx.tx_type] || tx.tx_type}
                        </td>
                        <td
                          className={`py-2 px-3 font-mono-tabular font-bold whitespace-nowrap ${
                            tx.points_delta >= 0 ? 'text-emerald-700' : 'text-[#9A7B2C]'
                          }`}
                        >
                          {tx.points_delta >= 0 ? `+${tx.points_delta}` : tx.points_delta}
                        </td>
                        <td className="py-2 px-3 text-[#8C6D1F] max-w-xs truncate">
                          {tx.reason || tx.tx_uid}
                        </td>
                        <td className="py-2 px-3">{tx.status}</td>
                        <td className="py-2 px-3 text-[#8C6D1F] whitespace-nowrap">
                          {new Date(tx.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* MY PURCHASED PRODUCTS SUB-TAB */}
      {currentFreeUser && overview && activeSubTab === 'purchases' && (
        <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#C69316]" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#5F4509]">
              {t.myPurchasesTitle}
            </h2>
          </div>

          {overview.purchases.length === 0 ? (
            <div className="p-4 rounded-xl bg-white border border-[#D4AF37]/40 text-center text-xs text-[#8C6D1F]">
              {t.noPurchases}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {overview.purchases.map((p) => {
                const enteredCode = downloadCodeInputs[p.order_uid] || '';
                const verifyErr = downloadVerifyErrors[p.order_uid] || '';
                const verifiedUrl = verifiedDownloadUrls[p.order_uid] || '';
                const isVerifyingThis = verifyingOrderUid === p.order_uid;
                const isCopiedThis = copiedDownloadCodeUid === p.order_uid;

                return (
                  <div
                    key={p.id}
                    className="rounded-xl bg-white border border-[#D4AF37]/70 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-sm text-[#5F4509]">
                          {p.product_name_snapshot}
                        </h3>
                        <p className="text-[11px] font-mono-tabular text-[#8C6D1F]">
                          {p.order_uid} &bull; {p.points_spent} {t.pts}
                        </p>
                      </div>
                      <span className="text-[11px] text-[#8C6D1F]">
                        {new Date(p.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    {p.product_download_code && (
                      <div className="p-2.5 rounded-xl bg-[#FFF8FB] border border-[#D4AF37]/50 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-bold uppercase text-[#9A7B2C]">
                            {t.downloadCodeLabel}
                          </div>
                          <div className="text-xs font-mono-tabular font-bold text-[#5F4509]">
                            {p.product_download_code}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard
                              ?.writeText(p.product_download_code || '')
                              .then(() => {
                                setCopiedDownloadCodeUid(p.order_uid);
                                window.setTimeout(() => setCopiedDownloadCodeUid(null), 2000);
                              });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D4AF37] bg-white hover:bg-[#FFF0F6] text-[#5F4509] text-[11px] font-bold cursor-pointer"
                        >
                          {isCopiedThis ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3 text-[#C69316]" />
                          )}
                          <span>{isCopiedThis ? t.copied : t.copyCode}</span>
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleVerifyPurchaseDownload(p.order_uid);
                      }}
                      className="space-y-2"
                    >
                      <label className="block text-[11px] font-bold text-[#7A5B11]">
                        {t.enterDownloadCode}
                      </label>
                      <input
                        type="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={enteredCode}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDownloadCodeInputs((prev) => ({ ...prev, [p.order_uid]: val }));
                          if (verifyErr) {
                            setDownloadVerifyErrors((prev) => ({ ...prev, [p.order_uid]: '' }));
                          }
                        }}
                        placeholder={t.enterDownloadCode}
                        className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#D4AF37]/80 rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                      />

                      {verifyErr && (
                        <div className="p-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-[11px] font-medium">
                          {verifyErr}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={!enteredCode.trim() || isVerifyingThis}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] disabled:opacity-45 text-[#1A1200] text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isVerifyingThis ? t.verifyingCode : t.downloadNow}</span>
                      </button>

                      {verifiedUrl && (
                        <a
                          href={verifiedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl border border-emerald-400 bg-emerald-50 text-emerald-800 text-[11px] font-bold"
                        >
                          <span>
                            {lang === 'ar'
                              ? 'فتح رابط التنزيل المباشر'
                              : lang === 'ru'
                              ? 'Открыть проверенную ссылку'
                              : 'Open Verified Download Link'}
                          </span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </form>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

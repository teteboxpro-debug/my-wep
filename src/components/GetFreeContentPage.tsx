import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Images,
  KeyRound,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type {
  DeliveryMode,
  FreeStoreUser,
  Language,
  PreferredDelivery,
  VideoPublicMeta,
} from '../types';
import type { CloudStorageButtonItem, GetFreeSession } from './GetFreeEntrySection';
import {
  GetFreeRewardsSection,
  type PointsStoreProduct,
  type PointsStorePurchase,
} from './GetFreeRewardsSection';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ProtectedFreeMedia } from './ProtectedFreeMedia';
import { ProtectedVideoPlayer } from './ProtectedVideoPlayer';
import { ScreenProtectionGuard } from './ScreenProtectionGuard';

interface GetFreeContentPageProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  session: GetFreeSession;
  currentFreeUser: FreeStoreUser | null;
  pendingReferralCode?: string;
  onFreeUserAuthenticated: (user: FreeStoreUser) => void;
  onFreeUserLogout: () => Promise<void>;
  onBack: () => void;
}

const SAMPLE_SESSION_STORAGE_KEY = 'etebox_fs_sample_session_v1';
const POINTS_SHOP_SAMPLE_STORAGE_KEY = 'etebox_gf_sample_timer_v1';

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

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function detectMediaType(url: string): 'image' | 'video' {
  return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url) ? 'video' : 'image';
}

export function GetFreeContentPage({
  lang,
  onLangChange,
  session,
  currentFreeUser,
  pendingReferralCode = '',
  onFreeUserAuthenticated,
  onFreeUserLogout,
  onBack,
}: GetFreeContentPageProps) {
  const [subView, setSubView] = useState<
    'portal' | 'cloud-storage' | 'points-shop' | 'samples'
  >('portal');

  // Cloud storage sub-page state
  const [cloudButtons, setCloudButtons] = useState<CloudStorageButtonItem[]>(
    () => session.cloudButtons || []
  );
  const [loadingCloudButtons, setLoadingCloudButtons] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Points Shop state (synced with server + GetFreeRewardsSection)
  const [pointsProducts, setPointsProducts] = useState<PointsStoreProduct[]>([]);
  const [loadingShopProducts, setLoadingShopProducts] = useState(false);
  const [shopBalance, setShopBalance] = useState<number | null>(
    currentFreeUser?.points_balance ?? null
  );
  const [rewardsRefreshSignal, setRewardsRefreshSignal] = useState(0);
  const [confirmProduct, setConfirmProduct] = useState<{
    product: PointsStoreProduct;
    clientRequestId: string;
  } | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [purchasedSuccess, setPurchasedSuccess] = useState<PointsStorePurchase | null>(null);

  // Purchase Download Code verification state inside Purchase Success modal
  const [successDlCodeInput, setSuccessDlCodeInput] = useState('');
  const [successCopiedCode, setSuccessCopiedCode] = useState(false);
  const [verifyingSuccessDl, setVerifyingSuccessDl] = useState(false);
  const [successDlError, setSuccessDlError] = useState<string | null>(null);
  const [successVerifiedDelivery, setSuccessVerifiedDelivery] = useState<{
    deliveryMode: DeliveryMode;
    preferredDelivery: PreferredDelivery;
    downloadUrl: string;
    video: (VideoPublicMeta & { streamUrl: string; downloadEndpointUrl: string }) | null;
  } | null>(null);

  // Shared Sample Access Password & Per-Product Sample Modal state inside Points Shop
  const [sharedSamplePassword, setSharedSamplePassword] = useState(
    () => (session.sampleAccessPasswordDisplay || '').trim()
  );
  const [sampleCodeConfigured, setSampleCodeConfigured] = useState(
    () => Boolean(session.sampleCodeConfigured)
  );
  const [copiedSharedSamplePwd, setCopiedSharedSamplePwd] = useState(false);
  const sharedCopyTimerRef = useRef<number | null>(null);

  const [activeSampleProduct, setActiveSampleProduct] = useState<PointsStoreProduct | null>(null);
  const [productSamplePassword, setProductSamplePassword] = useState('');
  const [showProductSamplePwd, setShowProductSamplePwd] = useState(false);
  const [productSampleVerifying, setProductSampleVerifying] = useState(false);
  const [productSampleError, setProductSampleError] = useState<string | null>(null);
  const [productSampleUnlocked, setProductSampleUnlocked] = useState(false);
  const [productSampleSignedUrls, setProductSampleSignedUrls] = useState<Record<string, string>>(
    {}
  );
  const [productSampleActiveSlotIdx, setProductSampleActiveSlotIdx] = useState(0);
  const [productSampleToken, setProductSampleToken] = useState('');
  const [productSampleDeadlineMs, setProductSampleDeadlineMs] = useState<number>(0);
  const [productSampleRemainingSec, setProductSampleRemainingSec] = useState<number>(0);
  const [productSampleExpiredNotice, setProductSampleExpiredNotice] = useState<string | null>(null);
  const restoredPointsSampleRef = useRef(false);

  // Separate Temporary 15-Second Sample Viewing Session state (kept compatible if triggered)
  const [sampleModalOpen, setSampleModalOpen] = useState(false);
  const [samplePassword, setSamplePassword] = useState('');
  const [showSamplePwd, setShowSamplePwd] = useState(false);
  const [verifyingSample, setVerifyingSample] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [sampleSessionToken, setSampleSessionToken] = useState('');
  const [sampleDeadlineMs, setSampleDeadlineMs] = useState<number>(0);
  const [sampleRemainingSec, setSampleRemainingSec] = useState<number>(0);
  const [signedSampleUrls, setSignedSampleUrls] = useState<Record<string, string>>({});
  const [loadingSampleUrls, setLoadingSampleUrls] = useState(false);
  const [sampleLightbox, setSampleLightbox] = useState<{
    url: string;
    title: string;
  } | null>(null);
  const [sampleExpiredNotice, setSampleExpiredNotice] = useState<string | null>(null);
  const [returnViewFromSamples, setReturnViewFromSamples] = useState<'portal' | 'points-shop'>(
    'portal'
  );

  const safeTelegramUrl = session.channelEnabled
    ? getSafeHttpUrl(session.telegramChannelUrl)
    : '';
  const showChannelCard = Boolean(session.channelEnabled && safeTelegramUrl);

  const watermarkText = currentFreeUser?.user_code
    ? `${currentFreeUser.user_code} · ETEBOX`
    : 'FREE-GUEST · ETEBOX';

  const fetchLiveCloudButtons = useCallback(async () => {
    setLoadingCloudButtons(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        cloud_buttons: CloudStorageButtonItem[];
      }>('/api/get-free/cloud-buttons', {
        headers: {
          'X-Get-Free-Token': session.token,
        },
      });
      if (Array.isArray(res.cloud_buttons)) {
        setCloudButtons(
          res.cloud_buttons
            .map((btn) => ({
              slot: Number(btn.slot),
              label: String(btn.label || '').trim(),
              url: getSafeHttpUrl(btn.url),
            }))
            .filter((btn) => Boolean(btn.label && btn.url))
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionExpired(true);
      }
    } finally {
      setLoadingCloudButtons(false);
    }
  }, [session.token]);

  const fetchShopCatalogAndBalance = useCallback(async () => {
    setLoadingShopProducts(true);
    try {
      const res = await apiRequest<{ ok: boolean; products: PointsStoreProduct[] }>(
        '/api/get-free/points-store/products'
      );
      setPointsProducts(res.products || []);
    } catch {
      // keep existing products if transient error
    } finally {
      setLoadingShopProducts(false);
    }

    if (currentFreeUser) {
      try {
        const overview = await apiRequest<{
          ok: boolean;
          profile: { points_balance: number };
        }>('/api/get-free/rewards/overview');
        if (typeof overview.profile?.points_balance === 'number') {
          setShopBalance(overview.profile.points_balance);
        }
      } catch {
        // ignore transient error
      }
    } else {
      setShopBalance(null);
    }
  }, [currentFreeUser]);

  const fetchSharedSampleInfo = useCallback(async () => {
    try {
      const res = await apiRequest<{
        ok: boolean;
        sample_access_password_display?: string;
        sample_code_configured?: boolean;
      }>('/api/get-free/points-store/sample-info', {
        headers: {
          'X-Get-Free-Token': session.token,
        },
      });
      if (typeof res.sample_access_password_display === 'string') {
        setSharedSamplePassword(res.sample_access_password_display.trim());
      }
      if (typeof res.sample_code_configured === 'boolean') {
        setSampleCodeConfigured(res.sample_code_configured);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionExpired(true);
      }
    }
  }, [session.token]);

  useEffect(() => {
    setCloudButtons(session.cloudButtons || []);
  }, [session.cloudButtons]);

  useEffect(() => {
    setSharedSamplePassword((session.sampleAccessPasswordDisplay || '').trim());
    setSampleCodeConfigured(Boolean(session.sampleCodeConfigured));
  }, [session.sampleAccessPasswordDisplay, session.sampleCodeConfigured]);

  useEffect(() => {
    setShopBalance(currentFreeUser?.points_balance ?? null);
  }, [currentFreeUser]);

  useEffect(() => {
    void fetchShopCatalogAndBalance();
  }, [fetchShopCatalogAndBalance]);

  useEffect(() => {
    return () => {
      if (sharedCopyTimerRef.current !== null) {
        window.clearTimeout(sharedCopyTimerRef.current);
      }
    };
  }, []);

  const clearLocalSampleState = useCallback(() => {
    setSampleSessionToken('');
    setSampleDeadlineMs(0);
    setSampleRemainingSec(0);
    setSignedSampleUrls({});
    setSampleLightbox(null);
    try {
      window.sessionStorage.removeItem(SAMPLE_SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const expireSampleSession = useCallback(
    async (dueToTimeout: boolean, nextView?: 'portal' | 'points-shop') => {
      const tokenToExpire = sampleSessionToken;
      clearLocalSampleState();
      setSubView(nextView || (dueToTimeout ? 'portal' : returnViewFromSamples));

      if (dueToTimeout) {
        setSampleExpiredNotice(
          lang === 'ar'
            ? 'انتهت مدة جلسة العينات المؤقتة (15 ثانية).'
            : lang === 'ru'
            ? 'Время временного просмотра образцов (15 сек) истекло.'
            : 'Your 15-second temporary sample viewing session has expired.'
        );
      }

      if (tokenToExpire) {
        try {
          await apiRequest('/api/get-free/sample-session/expire', {
            method: 'POST',
            body: { sampleSessionToken: tokenToExpire },
          });
        } catch {
          // best effort server revocation
        }
      }
    },
    [clearLocalSampleState, lang, returnViewFromSamples, sampleSessionToken]
  );

  // Restore / validate existing sample session on mount without ever resetting the 15s deadline
  useEffect(() => {
    let storedRaw = '';
    try {
      storedRaw = window.sessionStorage.getItem(SAMPLE_SESSION_STORAGE_KEY) || '';
    } catch {
      storedRaw = '';
    }
    if (!storedRaw) return;

    let parsed: { token?: string; deadlineMs?: number } = {};
    try {
      parsed = JSON.parse(storedRaw) as { token?: string; deadlineMs?: number };
    } catch {
      clearLocalSampleState();
      return;
    }

    if (!parsed.token || !parsed.deadlineMs || parsed.deadlineMs <= Date.now()) {
      clearLocalSampleState();
      return;
    }

    const activeToken = parsed.token;
    void apiRequest<{
      ok: boolean;
      valid: boolean;
      expired: boolean;
      remainingMs: number;
    }>('/api/get-free/sample-session/status', {
      method: 'POST',
      headers: {
        'X-Get-Free-Token': session.token,
        'X-Sample-Access-Token': activeToken,
      },
      body: {
        token: session.token,
        sampleSessionToken: activeToken,
      },
    })
      .then(async (statusRes) => {
        if (!statusRes.valid || statusRes.remainingMs <= 0) {
          clearLocalSampleState();
          return;
        }
        const remaining = Math.min(15_000, Math.max(0, statusRes.remainingMs));
        setSampleSessionToken(activeToken);
        setSampleDeadlineMs(Date.now() + remaining);
        setSampleRemainingSec(Math.ceil(remaining / 1000));
        setLoadingSampleUrls(true);
        try {
          const urlsRes = await apiRequest<{
            ok: boolean;
            signedUrls: Record<string, string>;
          }>('/api/get-free/sample-media-urls', {
            method: 'POST',
            headers: {
              'X-Get-Free-Token': session.token,
              'X-Sample-Access-Token': activeToken,
            },
            body: {
              token: session.token,
              sampleSessionToken: activeToken,
            },
          });
          setSignedSampleUrls(urlsRes.signedUrls || {});
          setSubView('samples');
        } catch {
          clearLocalSampleState();
        } finally {
          setLoadingSampleUrls(false);
        }
      })
      .catch(() => {
        clearLocalSampleState();
      });
  }, [clearLocalSampleState, session.token]);

  // Strict client countdown synchronized with the 15s server deadline
  useEffect(() => {
    if (!sampleSessionToken || !sampleDeadlineMs) return;

    const tick = () => {
      const remainingMs = sampleDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        void expireSampleSession(true);
        return;
      }
      setSampleRemainingSec(Math.max(1, Math.ceil(remainingMs / 1000)));
    };

    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [expireSampleSession, sampleDeadlineMs, sampleSessionToken]);

  // Safety check: if user leaves the browser tab/page unloads, clear local cache
  useEffect(() => {
    const onPageHide = () => {
      try {
        window.sessionStorage.removeItem(SAMPLE_SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);

  const translatePointsStoreSampleError = useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError) {
        const code = typeof err.data?.code === 'string' ? err.data.code : '';
        if (
          code === 'ENTRY_SESSION_EXPIRED' ||
          (err.status === 401 && err.message.toLowerCase().includes('session has expired'))
        ) {
          setSessionExpired(true);
          return lang === 'ar'
            ? 'انتهت جلسة المتجر المجاني. يرجى العودة وإدخال رمز الدخول مرة أخرى.'
            : lang === 'ru'
            ? 'Сессия FREE STORE истекла. Пожалуйста, введите код доступа снова.'
            : 'Your FREE STORE access session has expired. Please enter the access code again.';
        }
        if (code === 'SAMPLE_CODE_NOT_CONFIGURED' || err.data?.notConfigured) {
          return lang === 'ar'
            ? 'لم يتم ضبط كلمة مرور العينات من الإدارة بعد.'
            : lang === 'ru'
            ? 'Пароль доступа к образцам ещё не настроен администратором.'
            : 'Sample access password has not been configured by the administrator yet.';
        }
        if (code === 'SAMPLE_CODE_REQUIRED') {
          return lang === 'ar'
            ? 'يرجى إدخال كلمة مرور العينات.'
            : lang === 'ru'
            ? 'Пожалуйста, введите пароль доступа к образцам.'
            : 'Please enter the Sample Access Password.';
        }
        if (err.status === 429) {
          return lang === 'ar'
            ? 'محاولات كثيرة جداً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.'
            : lang === 'ru'
            ? 'Слишком много попыток. Пожалуйста, подождите и попробуйте снова.'
            : err.message;
        }
        if (code === 'INVALID_SAMPLE_CODE' || err.status === 401) {
          return lang === 'ar'
            ? 'كلمة مرور العينات غير صحيحة. يرجى التحقق والمحاولة مرة أخرى.'
            : lang === 'ru'
            ? 'Неверный пароль доступа к образцам. Проверьте и попробуйте снова.'
            : 'Incorrect sample access password. Please check and try again.';
        }
      }
      return lang === 'ar'
        ? 'كلمة مرور العينات غير صحيحة.'
        : lang === 'ru'
        ? 'Неверный пароль доступа к образцам.'
        : 'Incorrect sample access password.';
    },
    [lang]
  );

  async function handleCopySharedSamplePassword() {
    if (!sharedSamplePassword) return;
    let didCopy = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(sharedSamplePassword);
        didCopy = true;
      }
    } catch {
      didCopy = false;
    }

    if (!didCopy) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = sharedSamplePassword;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        didCopy = false;
      }
    }

    if (didCopy) {
      setCopiedSharedSamplePwd(true);
      if (sharedCopyTimerRef.current !== null) {
        window.clearTimeout(sharedCopyTimerRef.current);
      }
      sharedCopyTimerRef.current = window.setTimeout(() => {
        setCopiedSharedSamplePwd(false);
        sharedCopyTimerRef.current = null;
      }, 2800);
    }
  }

  const clearPointsShopSampleTimer = useCallback(() => {
    setProductSampleToken('');
    setProductSampleDeadlineMs(0);
    setProductSampleRemainingSec(0);
    setProductSampleUnlocked(false);
    setProductSampleSignedUrls({});
    setProductSampleActiveSlotIdx(0);
    setSampleLightbox(null);
    try {
      window.sessionStorage.removeItem(POINTS_SHOP_SAMPLE_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const expirePointsShopSample = useCallback(
    async (dueToTimeout: boolean) => {
      const tokenToExpire = productSampleToken;
      clearPointsShopSampleTimer();
      setActiveSampleProduct(null);
      setSubView('points-shop');
      if (dueToTimeout) {
        setProductSampleExpiredNotice(
          lang === 'ar'
            ? 'انتهت مدة عرض العينة (15 ثانية).'
            : lang === 'ru'
            ? 'Время просмотра образца (15 секунд) истекло.'
            : 'Your 15-second sample preview has ended.'
        );
      }
      if (tokenToExpire) {
        try {
          await apiRequest('/api/get-free/points-store/samples-session/expire', {
            method: 'POST',
            body: { samplesToken: tokenToExpire },
          });
        } catch {
          // best effort revocation
        }
      }
    },
    [clearPointsShopSampleTimer, lang, productSampleToken]
  );

  function openProductSampleModal(product: PointsStoreProduct) {
    setProductSampleExpiredNotice(null);
    setActiveSampleProduct(product);
    setProductSamplePassword('');
    setShowProductSamplePwd(false);
    setProductSampleError(null);
    setProductSampleUnlocked(false);
    setProductSampleSignedUrls({});
    setProductSampleActiveSlotIdx(0);
    setProductSampleToken('');
    setProductSampleDeadlineMs(0);
    setProductSampleRemainingSec(0);
    setSampleLightbox(null);
  }

  function closeProductSampleModal() {
    void expirePointsShopSample(false);
  }

  // Restore active 15s Points Shop product sample across reload without resetting timer
  useEffect(() => {
    if (restoredPointsSampleRef.current || pointsProducts.length === 0) return;
    let storedRaw = '';
    try {
      storedRaw = window.sessionStorage.getItem(POINTS_SHOP_SAMPLE_STORAGE_KEY) || '';
    } catch {
      storedRaw = '';
    }
    if (!storedRaw) {
      restoredPointsSampleRef.current = true;
      return;
    }

    let parsed: {
      productId?: number;
      samplesToken?: string;
      samplesGuard?: string;
      deadlineMs?: number;
    } = {};
    try {
      parsed = JSON.parse(storedRaw) as typeof parsed;
    } catch {
      restoredPointsSampleRef.current = true;
      clearPointsShopSampleTimer();
      return;
    }

    restoredPointsSampleRef.current = true;
    if (
      !parsed.productId ||
      !parsed.samplesToken ||
      !parsed.samplesGuard ||
      !parsed.deadlineMs ||
      parsed.deadlineMs <= Date.now()
    ) {
      clearPointsShopSampleTimer();
      return;
    }

    const matchedProduct = pointsProducts.find((p) => p.id === parsed.productId);
    if (!matchedProduct) {
      clearPointsShopSampleTimer();
      return;
    }

    void apiRequest<{
      ok: boolean;
      valid: boolean;
      expired: boolean;
      remainingMs: number;
      signedUrls?: Record<string, string>;
    }>('/api/get-free/points-store/samples-session/status', {
      method: 'POST',
      headers: {
        'X-Get-Free-Token': session.token,
        'X-Points-Samples-Token': parsed.samplesToken,
      },
      body: {
        token: session.token,
        samplesToken: parsed.samplesToken,
        samplesGuard: parsed.samplesGuard,
      },
    })
      .then((res) => {
        if (!res.valid || res.remainingMs <= 0) {
          clearPointsShopSampleTimer();
          return;
        }
        const remaining = Math.min(15_000, Math.max(1_000, Number(res.remainingMs)));
        const scopedUrls: Record<string, string> = {};
        for (const slot of matchedProduct.sample_slots) {
          const key = `${matchedProduct.id}:${slot}`;
          if (res.signedUrls?.[key]) {
            scopedUrls[key] = res.signedUrls[key];
          }
        }
        setSubView('points-shop');
        setActiveSampleProduct(matchedProduct);
        setProductSampleSignedUrls(scopedUrls);
        setProductSampleToken(parsed.samplesToken || '');
        setProductSampleDeadlineMs(Date.now() + remaining);
        setProductSampleRemainingSec(Math.ceil(remaining / 1000));
        setProductSampleUnlocked(true);
      })
      .catch(() => {
        clearPointsShopSampleTimer();
      });
  }, [clearPointsShopSampleTimer, pointsProducts, session.token]);

  // Strict 15-second live countdown for Points Shop product sample modal
  useEffect(() => {
    if (!productSampleUnlocked || !productSampleDeadlineMs) return;

    const tick = () => {
      const remainingMs = productSampleDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        void expirePointsShopSample(true);
        return;
      }
      setProductSampleRemainingSec(Math.max(1, Math.ceil(remainingMs / 1000)));
    };

    tick();
    const interval = window.setInterval(tick, 200);
    return () => window.clearInterval(interval);
  }, [expirePointsShopSample, productSampleDeadlineMs, productSampleUnlocked]);

  async function handleSubmitProductSamplePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSampleProduct || productSampleVerifying) return;
    const trimmed = productSamplePassword.trim();
    if (!trimmed) {
      setProductSampleError(
        lang === 'ar'
          ? 'يرجى إدخال كلمة مرور العينات.'
          : lang === 'ru'
          ? 'Пожалуйста, введите пароль доступа к образцам.'
          : 'Please enter the Sample Access Password.'
      );
      return;
    }

    setProductSampleVerifying(true);
    setProductSampleError(null);
    setProductSampleExpiredNotice(null);
    try {
      const targetId = activeSampleProduct.id;
      const res = await apiRequest<{
        ok: boolean;
        productId?: number | null;
        samplesToken?: string;
        samplesGuard?: string;
        remainingMs?: number;
        signedUrls?: Record<string, string>;
      }>('/api/get-free/points-store/verify-samples-code', {
        method: 'POST',
        headers: {
          'X-Get-Free-Token': session.token,
        },
        body: {
          token: session.token,
          productId: targetId,
          samplePassword: trimmed,
        },
      });

      const scopedUrls: Record<string, string> = {};
      for (const slot of activeSampleProduct.sample_slots) {
        const key = `${targetId}:${slot}`;
        if (res.signedUrls?.[key]) {
          scopedUrls[key] = res.signedUrls[key];
        }
      }

      const remaining = Math.min(15_000, Math.max(1_000, Number(res.remainingMs || 15_000)));
      const deadline = Date.now() + remaining;

      setProductSampleSignedUrls(scopedUrls);
      setProductSampleToken(res.samplesToken || '');
      setProductSampleDeadlineMs(deadline);
      setProductSampleRemainingSec(Math.ceil(remaining / 1000));
      setProductSampleUnlocked(true);
      setProductSamplePassword('');
      setProductSampleActiveSlotIdx(0);

      if (res.samplesToken && res.samplesGuard) {
        try {
          window.sessionStorage.setItem(
            POINTS_SHOP_SAMPLE_STORAGE_KEY,
            JSON.stringify({
              productId: targetId,
              samplesToken: res.samplesToken,
              samplesGuard: res.samplesGuard,
              deadlineMs: deadline,
            })
          );
        } catch {
          // ignore storage errors
        }
      }
    } catch (err) {
      setProductSampleUnlocked(false);
      setProductSampleSignedUrls({});
      setProductSampleError(translatePointsStoreSampleError(err));
    } finally {
      setProductSampleVerifying(false);
    }
  }

  async function handleOpenCloudStoragePage() {
    setSubView('cloud-storage');
    await fetchLiveCloudButtons();
  }

  async function handleOpenPointsShopPage() {
    setSubView('points-shop');
    setProductSampleExpiredNotice(null);
    await Promise.all([fetchShopCatalogAndBalance(), fetchSharedSampleInfo()]);
  }

  async function startServerSampleSession(
    passwordToVerify: string,
    returnTarget: 'portal' | 'points-shop'
  ) {
    setVerifyingSample(true);
    setSampleError(null);
    setSampleExpiredNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sampleRequired: boolean;
        sampleToken: string;
        sampleSessionToken?: string;
        remainingMs?: number;
        signedUrls?: Record<string, string>;
      }>('/api/get-free/verify-sample-access', {
        method: 'POST',
        headers: {
          'X-Get-Free-Token': session.token,
        },
        body: {
          token: session.token,
          ...(passwordToVerify ? { samplePassword: passwordToVerify } : {}),
        },
      });

      const activeToken = res.sampleSessionToken || res.sampleToken || '';
      const remaining = Math.min(15_000, Math.max(1_000, Number(res.remainingMs || 15_000)));
      const deadline = Date.now() + remaining;

      setReturnViewFromSamples(returnTarget);
      setSampleSessionToken(activeToken);
      setSampleDeadlineMs(deadline);
      setSampleRemainingSec(Math.ceil(remaining / 1000));
      setSignedSampleUrls(res.signedUrls || {});
      setSamplePassword('');
      setSampleModalOpen(false);
      setSubView('samples');

      try {
        window.sessionStorage.setItem(
          SAMPLE_SESSION_STORAGE_KEY,
          JSON.stringify({ token: activeToken, deadlineMs: deadline })
        );
      } catch {
        // ignore storage errors
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (err.message.toLowerCase().includes('session has expired')) {
          setSessionExpired(true);
        }
        setSampleError(err.message);
      } else {
        setSampleError(
          lang === 'ar'
            ? 'كلمة مرور العينات غير صحيحة.'
            : lang === 'ru'
            ? 'Неверный пароль образцов.'
            : 'Incorrect Sample Access password.'
        );
      }
    } finally {
      setVerifyingSample(false);
    }
  }

  async function handleSubmitSampleModal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = samplePassword.trim();
    if (!trimmed) {
      setSampleError(
        lang === 'ar'
          ? 'يرجى إدخال كلمة مرور العينات.'
          : lang === 'ru'
          ? 'Введите пароль образцов.'
          : 'Please enter the Sample Access password.'
      );
      return;
    }
    await startServerSampleSession(trimmed, returnViewFromSamples);
  }

  async function handleConfirmPointsPurchase() {
    if (!confirmProduct || purchasing) return;
    setPurchasing(true);
    setPurchaseError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        purchase: PointsStorePurchase;
        pointsBalance: number;
      }>('/api/get-free/points-store/purchase', {
        method: 'POST',
        body: {
          productId: confirmProduct.product.id,
          clientRequestId: confirmProduct.clientRequestId,
        },
      });
      setShopBalance(res.pointsBalance);
      setConfirmProduct(null);
      setSuccessDlCodeInput('');
      setSuccessDlError(null);
      setSuccessVerifiedDelivery(null);
      setSuccessCopiedCode(false);
      setPurchasedSuccess(res.purchase);
      setRewardsRefreshSignal((v) => v + 1);
    } catch (err) {
      setPurchaseError(err instanceof Error ? err.message : 'Unable to complete purchase.');
    } finally {
      setPurchasing(false);
    }
  }

  async function handleVerifySuccessDownload(e: React.FormEvent) {
    e.preventDefault();
    if (!purchasedSuccess || verifyingSuccessDl) return;
    const code = successDlCodeInput.trim();
    if (!code) return;
    setVerifyingSuccessDl(true);
    setSuccessDlError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        delivery_mode?: DeliveryMode;
        preferred_delivery?: PreferredDelivery;
        resolved_download_url?: string;
        video?: (VideoPublicMeta & { streamUrl: string; downloadEndpointUrl: string }) | null;
      }>(
        `/api/get-free/points-store/purchases/${encodeURIComponent(
          purchasedSuccess.order_uid
        )}/verify-download`,
        {
          method: 'POST',
          body: { downloadCode: code },
        }
      );
      const safeUrl = getSafeHttpUrl(res.resolved_download_url);
      const validVideo =
        res.video && res.video.streamUrl && res.video.downloadEndpointUrl
          ? res.video
          : null;
      if (!safeUrl && !validVideo) {
        setSuccessDlError(
          lang === 'ar'
            ? 'رابط أو ملف التنزيل غير متاح حالياً.'
            : lang === 'ru'
            ? 'Загрузка временно недоступна.'
            : 'Download destination is currently unavailable.'
        );
        return;
      }
      setSuccessVerifiedDelivery({
        deliveryMode:
          res.delivery_mode || (validVideo && safeUrl ? 'both' : validVideo ? 'video' : 'link'),
        preferredDelivery: res.preferred_delivery || 'video',
        downloadUrl: safeUrl,
        video: validVideo,
      });
      if (safeUrl && !validVideo) {
        const link = document.createElement('a');
        link.href = safeUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } catch (err) {
      setSuccessDlError(
        err instanceof Error
          ? err.message
          : lang === 'ar'
          ? 'رمز التنزيل غير صحيح لهذا المنتج.'
          : lang === 'ru'
          ? 'Неверный код загрузки для этого товара.'
          : 'Incorrect Download Code for this product.'
      );
    } finally {
      setVerifyingSuccessDl(false);
    }
  }

  const backLabel =
    subView === 'portal'
      ? lang === 'ar'
        ? 'رجوع'
        : lang === 'ru'
        ? 'Назад'
        : 'Back'
      : lang === 'ar'
      ? 'العودة للمتجر المجاني'
      : lang === 'ru'
      ? 'Назад в Free Store'
      : 'Back to FREE STORE';

  const headerSubLabel =
    subView === 'cloud-storage'
      ? 'FREE STORE · CLOUD STORAGE'
      : subView === 'points-shop'
      ? 'FREE STORE POINTS SHOP'
      : subView === 'samples'
      ? 'FREE STORE · SAMPLES (15s)'
      : 'FREE STORE';

  const productsWithSamples = pointsProducts.filter((p) => p.sample_slots.length > 0);
  const currentPointsBalance =
    shopBalance !== null ? shopBalance : currentFreeUser?.points_balance ?? 0;

  return (
    <ScreenProtectionGuard lang={lang}>
      <div className="min-h-screen bg-[#FFF8FB] text-[#5F4509] flex flex-col">
      {/* Compact Sticky Header */}
      <header
        dir="ltr"
        className="w-full border-b border-[#D4AF37]/40 bg-white/95 backdrop-blur px-3 sm:px-6 py-2.5 sticky top-0 z-30"
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (subView === 'samples') {
                  void expireSampleSession(false, returnViewFromSamples);
                } else if (subView === 'cloud-storage' || subView === 'points-shop') {
                  setSubView('portal');
                } else {
                  onBack();
                }
              }}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[#D4AF37] bg-[#FFF0F6] hover:bg-[#FCE7F1] text-[#5F4509] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>{backLabel}</span>
            </button>
            <div className="min-w-0">
              <div className="font-display text-[11px] sm:text-base font-bold tracking-wider text-[#5F4509] truncate">
                ETEBOX VIP FOR MOVIES
              </div>
              <div className="text-[9px] sm:text-[10px] font-semibold tracking-widest uppercase text-[#9A7B2C] truncate">
                {headerSubLabel}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {subView === 'samples' && sampleRemainingSec > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-[#D4AF37] text-[#5F4509] text-xs font-mono-tabular font-bold">
                <Clock className="w-3.5 h-3.5 text-[#C69316]" />
                <span>{sampleRemainingSec}s</span>
              </span>
            )}
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>
        </div>
      </header>

      {/* ==================== SUB-VIEW: CLOUD STORAGE PAGE ==================== */}
      {subView === 'cloud-storage' && (
        <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-6 pt-5 pb-20 sm:py-8 space-y-4">
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4AF37]/30 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4 text-[#C69316]" />
                </div>
                <div>
                  <h1 className="font-display text-base sm:text-xl font-bold text-[#5F4509]">
                    {lang === 'ar' ? 'التخزين السحابي · CLOUD STORAGE' : 'CLOUD STORAGE'}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#8C6D1F]">
                    {lang === 'ar'
                      ? 'اختر أحد روابط التخزين السحابي المتاحة أدناه.'
                      : lang === 'ru'
                      ? 'Выберите один из доступных облачных разделов ниже.'
                      : 'Select any enabled Cloud Storage destination below.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void fetchLiveCloudButtons()}
                disabled={loadingCloudButtons}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#7A5B11] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingCloudButtons ? 'animate-spin' : ''}`}
                />
                <span>
                  {lang === 'ar' ? 'تحديث' : lang === 'ru' ? 'Обновить' : 'Refresh'}
                </span>
              </button>
            </div>

            {cloudButtons.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {cloudButtons.map((btn) => (
                  <a
                    key={btn.slot}
                    href={btn.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-between gap-2.5 py-3 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-xs sm:text-sm font-bold border border-[#D4AF37] shadow-sm transition-all"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Cloud className="w-4 h-4 shrink-0" />
                      <span className="truncate">{btn.label}</span>
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-[#D4AF37]/40 bg-white text-[#8C6D1F] text-xs text-center">
                {lang === 'ar'
                  ? 'لا توجد روابط تخزين سحابي مفعّلة حالياً.'
                  : lang === 'ru'
                  ? 'Активные ссылки облачного хранилища пока не настроены.'
                  : 'No Cloud Storage destinations are currently enabled.'}
              </div>
            )}

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSubView('portal')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#5F4509] text-xs font-bold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>{backLabel}</span>
              </button>
            </div>
          </section>
        </main>
      )}

      {/* ==================== SUB-VIEW: DEDICATED FREE STORE POINTS SHOP PAGE ==================== */}
      {subView === 'points-shop' && (
        <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 pt-5 pb-20 sm:py-7 space-y-4">
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-6 shadow-md space-y-4">
            <div className="border-b border-[#D4AF37]/30 pb-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-5 h-5 text-[#C69316]" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="font-display text-lg sm:text-2xl font-bold text-[#5F4509]">
                      FREE STORE POINTS SHOP
                    </h1>
                    <p className="text-xs text-[#8C6D1F]">
                      {lang === 'ar'
                        ? 'متجر استبدال النقاط · اختر المنتج المناسب واحصل على رابط التنزيل مباشرة.'
                        : lang === 'ru'
                        ? 'Обменивайте баллы на товары и мгновенно получайте ссылки на скачивание.'
                        : 'Redeem your FREE STORE points for products and unlock immediate downloads.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {currentFreeUser ? (
                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#D4AF37] shadow-xs">
                      <Coins className="w-4 h-4 text-[#C69316] shrink-0" />
                      <div className="text-xs leading-tight">
                        <div className="text-[10px] font-bold uppercase text-[#9A7B2C]">
                          {lang === 'ar' ? 'رصيد نقاطي' : lang === 'ru' ? 'Мой баланс' : 'My Balance'}
                        </div>
                        <div className="font-mono-tabular font-bold text-sm text-[#5F4509]">
                          {currentPointsBalance.toLocaleString()}{' '}
                          {lang === 'ar' ? 'نقطة' : lang === 'ru' ? 'б.' : 'PTS'}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSubView('portal')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#D4AF37] text-[#5F4509] text-xs font-bold cursor-pointer hover:bg-[#FDF2F7]"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#C69316]" />
                      <span>
                        {lang === 'ar'
                          ? 'سجّل الدخول للشراء بالنقاط'
                          : lang === 'ru'
                          ? 'Войдите для покупки'
                          : 'Sign in to Purchase'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      void fetchShopCatalogAndBalance();
                      void fetchSharedSampleInfo();
                    }}
                    disabled={loadingShopProducts}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#7A5B11] text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingShopProducts ? 'animate-spin' : ''}`}
                    />
                    <span>{lang === 'ar' ? 'تحديث' : lang === 'ru' ? 'Обновить' : 'Refresh'}</span>
                  </button>
                </div>
              </div>

              {/* Global Shared Sample Access Password + Copy Bar at Top of FREE STORE POINTS SHOP */}
              <div className="rounded-xl bg-white/95 border border-[#D4AF37]/80 px-3.5 py-2.5 shadow-xs flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-[#C69316] shrink-0" />
                    <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                      {lang === 'ar'
                        ? 'كلمة مرور العينات · SAMPLE ACCESS PASSWORD'
                        : lang === 'ru'
                        ? 'ПАРОЛЬ ДОСТУПА К ОБРАЗЦАМ'
                        : 'SAMPLE ACCESS PASSWORD'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap w-full sm:w-auto justify-between sm:justify-end">
                    <div
                      dir="ltr"
                      aria-label="Sample Access Password"
                      className={`flex-1 sm:flex-initial min-w-[120px] px-3 py-1.5 rounded-lg border font-mono-tabular text-xs sm:text-sm font-bold text-center select-all break-all ${
                        sharedSamplePassword
                          ? 'bg-[#FFF8FB] border-[#D4AF37]/70 text-[#5F4509]'
                          : 'bg-[#FAF7F0] border-[#D4AF37]/40 text-[#9A7B2C]'
                      }`}
                    >
                      {sharedSamplePassword
                        ? sharedSamplePassword
                        : sampleCodeConfigured
                        ? lang === 'ar'
                          ? 'مضبوط من الإدارة'
                          : lang === 'ru'
                          ? 'Задан администратором'
                          : 'Configured by Admin'
                        : lang === 'ar'
                        ? 'لم يتم الضبط بعد'
                        : lang === 'ru'
                        ? 'Не настроен'
                        : 'Not configured yet'}
                    </div>

                    <button
                      type="button"
                      disabled={!sharedSamplePassword}
                      onClick={() => void handleCopySharedSamplePassword()}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-45 text-[#1A1200] text-xs font-bold uppercase border border-[#D4AF37] shadow-xs transition-all cursor-pointer shrink-0"
                    >
                      {copiedSharedSamplePwd ? (
                        <Check className="w-3.5 h-3.5 text-[#1A1200] shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[#1A1200] shrink-0" />
                      )}
                      <span>
                        {lang === 'ar' ? 'نسخ' : lang === 'ru' ? 'КОПИРОВАТЬ' : 'COPY'}
                      </span>
                    </button>
                  </div>
                </div>

                {copiedSharedSamplePwd && (
                  <div
                    role="status"
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 self-start sm:self-end"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'ar'
                        ? 'تم نسخ كلمة المرور بنجاح'
                        : lang === 'ru'
                        ? 'Пароль успешно скопирован'
                        : 'Password copied successfully'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {productSampleExpiredNotice && (
              <div className="p-3 rounded-xl bg-amber-50 border border-[#D4AF37] text-xs font-bold text-[#7A5B11] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#C69316] shrink-0" />
                  <span>{productSampleExpiredNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setProductSampleExpiredNotice(null)}
                  className="p-1 text-[#8C6D1F] hover:text-[#5F4509] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {!currentFreeUser && (
              <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/50 text-xs text-[#7A5B11] flex flex-wrap items-center justify-between gap-2">
                <span>
                  {lang === 'ar'
                    ? 'يمكنك تصفح جميع المنتجات هنا. لإتمام الشراء بالنقاط يرجى تسجيل الدخول إلى حسابك في بوابة المتجر المجاني.'
                    : lang === 'ru'
                    ? 'Вы можете просматривать товары. Для оплаты баллами войдите в свой аккаунт FREE STORE.'
                    : 'Browse available products below. Sign in to your FREE STORE account on the portal to spend points.'}
                </span>
                <button
                  type="button"
                  onClick={() => setSubView('portal')}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] font-bold text-xs cursor-pointer"
                >
                  {lang === 'ar' ? 'تسجيل الدخول' : 'Go to Sign In'}
                </button>
              </div>
            )}

            {loadingShopProducts && pointsProducts.length === 0 ? (
              <div className="p-6 rounded-xl bg-white border border-[#D4AF37]/40 text-center text-xs text-[#8C6D1F]">
                {lang === 'ar' ? 'جارٍ تحميل منتجات متجر النقاط...' : 'Loading FREE STORE POINTS SHOP...'}
              </div>
            ) : pointsProducts.length === 0 ? (
              <div className="p-6 rounded-xl bg-white border border-[#D4AF37]/40 text-center text-xs text-[#8C6D1F]">
                {lang === 'ar'
                  ? 'لا توجد منتجات مضافة في متجر النقاط حالياً.'
                  : lang === 'ru'
                  ? 'Товаров за баллы пока нет.'
                  : 'No products are currently available in FREE STORE POINTS SHOP.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {pointsProducts.map((product) => {
                  const isAvailable = product.is_available === 1;
                  const canAfford =
                    Boolean(currentFreeUser) && currentPointsBalance >= product.points_price;

                  return (
                    <article
                      key={product.id}
                      className="rounded-xl bg-white border border-[#D4AF37] p-4 flex flex-col justify-between gap-3 shadow-xs"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509] leading-snug">
                            {product.name}
                          </h2>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                              isAvailable
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                                : 'bg-neutral-100 text-neutral-500 border border-neutral-300'
                            }`}
                          >
                            {isAvailable
                              ? lang === 'ar'
                                ? 'متاح'
                                : lang === 'ru'
                                ? 'Доступно'
                                : 'Available'
                              : lang === 'ar'
                              ? 'غير متوفر'
                              : lang === 'ru'
                              ? 'Нет в наличии'
                              : 'Out of Stock'}
                          </span>
                        </div>

                        {product.description && (
                          <p className="text-xs text-[#8C6D1F] leading-relaxed">
                            {product.description}
                          </p>
                        )}
                      </div>

                      <div className="pt-3 border-t border-[#D4AF37]/30 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-sm font-bold font-mono-tabular text-[#7A5B11]">
                            <Coins className="w-4 h-4 text-[#C69316] shrink-0" />
                            <span>
                              {product.points_price}{' '}
                              {lang === 'ar' ? 'نقطة' : lang === 'ru' ? 'б.' : 'PTS'}
                            </span>
                          </div>
                          {product.sample_slots.length > 0 && (
                            <span className="text-[10px] font-semibold text-[#9A7B2C]">
                              {lang === 'ar'
                                ? `${product.sample_slots.length} عينات`
                                : lang === 'ru'
                                ? `${product.sample_slots.length} образ.`
                                : `${product.sample_slots.length} sample${
                                    product.sample_slots.length > 1 ? 's' : ''
                                  }`}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => openProductSampleModal(product)}
                            className="w-full min-w-0 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-[#D4AF37] bg-[#FFF8FB] hover:bg-[#FCE7F1] text-[#5F4509] text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#C69316] shrink-0" />
                            <span>SAMPLE</span>
                          </button>

                          {currentFreeUser ? (
                            <button
                              type="button"
                              disabled={!isAvailable || !canAfford}
                              onClick={() => {
                                setPurchaseError(null);
                                setConfirmProduct({
                                  product,
                                  clientRequestId: makeClientRequestId(),
                                });
                              }}
                              className="w-full min-w-0 py-2 px-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-45 text-[#1A1200] text-[11px] sm:text-xs font-bold uppercase leading-tight border border-[#D4AF37] cursor-pointer"
                            >
                              {!isAvailable
                                ? lang === 'ar'
                                  ? 'غير متوفر'
                                  : lang === 'ru'
                                  ? 'Нет'
                                  : 'Out of Stock'
                                : !canAfford
                                ? lang === 'ar'
                                  ? 'نقاط غير كافية'
                                  : lang === 'ru'
                                  ? 'Мало баллов'
                                  : 'Insufficient Points'
                                : lang === 'ar'
                                ? 'شراء بالنقاط'
                                : lang === 'ru'
                                ? 'Купить за баллы'
                                : 'BUY WITH POINTS'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSubView('portal')}
                              className="w-full min-w-0 py-2 px-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[11px] sm:text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer truncate"
                            >
                              {lang === 'ar'
                                ? 'تسجيل الدخول'
                                : lang === 'ru'
                                ? 'Войти'
                                : 'BUY WITH POINTS'}
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}

      {/* ==================== SUB-VIEW: TEMPORARY 15-SECOND SAMPLES PAGE ==================== */}
      {subView === 'samples' && (
        <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-4">
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4AF37]/30 pb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Images className="w-4 h-4 text-[#C69316]" />
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-base sm:text-xl font-bold text-[#5F4509]">
                    {lang === 'ar' ? 'العينات المحمية · SAMPLES' : 'SAMPLES'}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#8C6D1F]">
                    {lang === 'ar'
                      ? 'صفحة عرض مؤقتة تنتهي صلاحيتها تلقائياً خلال 15 ثانية.'
                      : lang === 'ru'
                      ? 'Временный просмотр защищённых образцов (15 секунд).'
                      : 'Temporary protected viewing session — automatically expires after 15 seconds.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-[#D4AF37] text-xs font-mono-tabular font-bold text-[#5F4509]">
                  <Clock className="w-3.5 h-3.5 text-[#C69316]" />
                  <span>
                    {lang === 'ar'
                      ? `ينتهي خلال ${sampleRemainingSec} ث`
                      : `Expires in ${sampleRemainingSec}s`}
                  </span>
                </span>

                {(session.screenProtection.watermark_enabled ||
                  session.screenProtection.capture_detection_enabled ||
                  session.screenProtection.protected_media_enabled) && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#D4AF37]/60 text-[11px] font-bold text-[#7A5B11]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#C69316]" />
                    <span>{lang === 'ar' ? 'حماية شاشة مفعّلة' : 'Screen Shield'}</span>
                  </span>
                )}
              </div>
            </div>

            {loadingSampleUrls && Object.keys(signedSampleUrls).length === 0 ? (
              <div className="p-6 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] text-center">
                {lang === 'ar' ? 'جارٍ تحميل العينات المحمية...' : 'Loading protected samples...'}
              </div>
            ) : productsWithSamples.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {productsWithSamples.flatMap((product) =>
                  product.sample_slots.map((slot) => {
                    const signedUrl = signedSampleUrls[`${product.id}:${slot}`];
                    if (!signedUrl) return null;
                    return (
                      <div
                        key={`${product.id}:${slot}`}
                        className="rounded-xl bg-white border border-[#D4AF37] p-2.5 space-y-2 shadow-xs"
                      >
                        <ProtectedFreeMedia
                          src={signedUrl}
                          alt={`${product.name} ${slot}`}
                          mediaType={detectMediaType(signedUrl)}
                          watermarkText={watermarkText}
                          screenProtection={session.screenProtection}
                          lang={lang}
                          onClick={() =>
                            setSampleLightbox({
                              url: signedUrl,
                              title: product.name,
                            })
                          }
                          className="aspect-video rounded-lg bg-[#FDF2F7]"
                        />
                        <div className="flex items-center justify-between gap-2 px-0.5 text-xs">
                          <span className="font-bold text-[#5F4509] truncate">{product.name}</span>
                          <span className="font-mono-tabular text-[#9A7B2C] shrink-0">
                            {product.points_price} {lang === 'ar' ? 'نقطة' : 'PTS'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="p-6 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] flex items-center justify-center gap-2">
                <Images className="w-4 h-4 text-[#C69316]" />
                <span>
                  {lang === 'ar'
                    ? 'لا توجد عينات مضافة للمنتجات بعد.'
                    : 'No product samples have been uploaded yet.'}
                </span>
              </div>
            )}

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => void expireSampleSession(false, returnViewFromSamples)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#5F4509] text-xs font-bold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'ar' ? 'إغلاق وإنهاء جلسة العينات' : 'Close & End Sample Session'}</span>
              </button>
            </div>
          </section>
        </main>
      )}

      {/* ==================== SUB-VIEW: COMPACT ORGANIZED FREE STORE PORTAL ==================== */}
      {subView === 'portal' && (
        <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 pt-4 pb-20 sm:py-6 space-y-4">
          {sampleExpiredNotice && (
            <div className="p-3 rounded-xl bg-amber-50 border border-[#D4AF37] text-xs font-bold text-[#7A5B11] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#C69316] shrink-0" />
                <span>{sampleExpiredNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setSampleExpiredNotice(null)}
                className="p-1 text-[#8C6D1F] hover:text-[#5F4509] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {sessionExpired && (
            <div className="p-3 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium flex flex-wrap items-center justify-between gap-2">
              <span>
                {lang === 'ar'
                  ? 'انتهت جلسة المتجر المجاني. يرجى العودة وإعادة إدخال رمز الدخول.'
                  : lang === 'ru'
                  ? 'Сессия FREE STORE истекла. Пожалуйста, вернитесь и введите код доступа снова.'
                  : 'Your FREE STORE access session has expired. Please return and re-enter your access code.'}
              </span>
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] text-xs font-bold cursor-pointer"
              >
                <span>
                  {lang === 'ar' ? 'العودة وإعادة إدخال الرمز' : 'Return & Re-enter Access Code'}
                </span>
              </button>
            </div>
          )}

          {/* Area 1 & 2: Channel + Cloud Storage (SAMPLES card removed cleanly) */}
          <section
            className={`grid gap-2.5 sm:gap-3 ${
              showChannelCard ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {showChannelCard && (
              <div className="rounded-xl bg-[#FFF0F6] border border-[#D4AF37] p-3 sm:p-4 shadow-sm flex flex-col items-center justify-between text-center gap-2.5">
                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                    <Send className="w-4 h-4 text-[#C69316]" />
                  </div>
                  <h2 className="font-display text-xs sm:text-base font-bold text-[#5F4509] leading-tight">
                    القناة
                  </h2>
                </div>
                <a
                  href={safeTelegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[10px] sm:text-xs font-bold border border-[#D4AF37] shadow-xs transition-all"
                >
                  <Send className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {lang === 'ar' ? 'فتح' : lang === 'ru' ? 'Канал' : 'OPEN'}
                  </span>
                </a>
              </div>
            )}

            <div className="rounded-xl bg-[#FFF0F6] border border-[#D4AF37] p-3 sm:p-4 shadow-sm flex flex-col items-center justify-between text-center gap-2.5">
              <div className="flex flex-col items-center gap-1.5">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4 text-[#C69316]" />
                </div>
                <h2 className="font-display text-xs sm:text-base font-bold text-[#5F4509] leading-tight">
                  التخزين السحابي
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenCloudStoragePage()}
                className="w-full inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[10px] sm:text-xs font-bold border border-[#D4AF37] shadow-xs transition-all cursor-pointer"
              >
                <Cloud className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {lang === 'ar' ? 'فتح التخزين' : lang === 'ru' ? 'Облако' : 'CLOUD'}
                </span>
              </button>
            </div>
          </section>

          {/* Area 5 & 6: Points & Rewards + ONE LARGE PROMINENT GOLD POINTS SHOP BUTTON */}
          <GetFreeRewardsSection
            lang={lang}
            currentFreeUser={currentFreeUser}
            pendingReferralCode={pendingReferralCode}
            fallbackSupportContactUrl={session.supportContactUrl}
            fallbackRequestAccessEnabled={session.requestAccessEnabled}
            refreshSignal={rewardsRefreshSignal}
            onOpenPointsShop={() => void handleOpenPointsShopPage()}
            onFreeUserAuthenticated={onFreeUserAuthenticated}
            onFreeUserLogout={onFreeUserLogout}
          />
        </main>
      )}

      {/* ==================== COMPACT SAMPLE ACCESS PASSWORD MODAL ==================== */}
      {sampleModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSampleModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-[#FFF0F6] border-2 border-[#D4AF37] p-5 shadow-2xl space-y-4 text-[#5F4509]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#C69316] shrink-0" />
                <h2 className="font-display text-sm font-bold tracking-wide text-[#5F4509]">
                  {lang === 'ar' ? 'دخول العينات · SAMPLES' : 'SAMPLE ACCESS'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSampleModalOpen(false)}
                className="p-1 rounded-lg text-[#8C6D1F] hover:bg-[#FCE7F1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[11px] text-[#8C6D1F] leading-relaxed">
              {lang === 'ar'
                ? 'أدخل كلمة مرور العينات لفتح صفحة العرض المؤقتة لمدة 15 ثانية.'
                : lang === 'ru'
                ? 'Введите пароль образцов для открытия временного просмотра (15 сек).'
                : 'Enter the Sample Access password to open the temporary 15-second samples page.'}
            </p>

            <form onSubmit={handleSubmitSampleModal} className="space-y-3">
              <div className="relative">
                <input
                  type={showSamplePwd ? 'text' : 'password'}
                  required
                  autoFocus
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={samplePassword}
                  onChange={(e) => {
                    setSamplePassword(e.target.value);
                    if (sampleError) setSampleError(null);
                  }}
                  placeholder={
                    lang === 'ar'
                      ? 'كلمة مرور العينات'
                      : lang === 'ru'
                      ? 'Пароль образцов'
                      : 'Sample password'
                  }
                  className="w-full ps-3.5 pe-9 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
                <button
                  type="button"
                  onClick={() => setShowSamplePwd((v) => !v)}
                  aria-label="Toggle sample password"
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[#9A7B2C] hover:text-[#5F4509] cursor-pointer"
                >
                  {showSamplePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {sampleError && (
                <div className="p-2 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium">
                  {sampleError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSampleModalOpen(false)}
                  className="px-3 py-2 rounded-xl border border-[#D4AF37] bg-white text-[#7A5B11] text-xs font-semibold cursor-pointer"
                >
                  {lang === 'ar' ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={verifyingSample}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer"
                >
                  {verifyingSample ? '...' : lang === 'ar' ? 'دخول' : 'ENTER'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== CONFIRM POINTS PURCHASE MODAL ==================== */}
      {confirmProduct && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-[#FFF5F9] border-2 border-[#D4AF37] rounded-2xl w-full max-w-md p-5 shadow-2xl space-y-4 text-[#5F4509]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C69316]" />
                <h3 className="text-base font-bold text-[#7A5B11]">
                  {lang === 'ar'
                    ? 'تأكيد الشراء بالنقاط'
                    : lang === 'ru'
                    ? 'Подтверждение покупки за баллы'
                    : 'Confirm Points Purchase'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmProduct(null)}
                className="p-1 rounded-lg text-[#8C6D1F] hover:bg-[#FCE7F1] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#8C6D1F] leading-relaxed">
              {lang === 'ar'
                ? 'هل تريد خصم النقاط من رصيدك لفتح رابط التنزيل فوراً؟'
                : lang === 'ru'
                ? 'Списать баллы с баланса для немедленного доступа к скачиванию?'
                : 'Spend points from your balance to unlock immediate download access?'}
            </p>
            <div className="p-3.5 rounded-xl bg-white border border-[#D4AF37]/60 space-y-1.5 text-xs">
              <div className="font-bold text-sm text-[#5F4509]">
                {confirmProduct.product.name}
              </div>
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="text-[#8C6D1F]">
                  {lang === 'ar' ? 'السعر:' : 'Price:'}
                </span>
                <span className="font-bold text-[#C69316]">
                  -{confirmProduct.product.points_price} {lang === 'ar' ? 'نقطة' : 'PTS'}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="text-[#8C6D1F]">
                  {lang === 'ar' ? 'الرصيد المتبقي بعد الشراء:' : 'Balance after purchase:'}
                </span>
                <span className="font-bold text-emerald-700">
                  {Math.max(0, currentPointsBalance - confirmProduct.product.points_price)}{' '}
                  {lang === 'ar' ? 'نقطة' : 'PTS'}
                </span>
              </div>
            </div>

            {purchaseError && (
              <div className="p-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs">
                {purchaseError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmProduct(null)}
                className="px-4 py-2 rounded-xl border border-[#D4AF37] bg-white text-[#7A5B11] text-xs font-semibold hover:bg-[#FFF0F6] cursor-pointer"
              >
                {lang === 'ar' ? 'إلغاء' : lang === 'ru' ? 'Отмена' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={purchasing}
                onClick={() => void handleConfirmPointsPurchase()}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] disabled:opacity-60 text-[#1A1200] text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer"
              >
                {purchasing
                  ? '...'
                  : lang === 'ar'
                  ? 'تأكيد الشراء'
                  : lang === 'ru'
                  ? 'ПОДТВЕРДИТЬ'
                  : 'CONFIRM PURCHASE'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== PURCHASE SUCCESS MODAL (PROTECTED DOWNLOAD CODE) ==================== */}
      {purchasedSuccess && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div
            className={`bg-[#FFF5F9] border-2 border-[#D4AF37] rounded-2xl w-full ${
              successVerifiedDelivery?.video ? 'max-w-xl' : 'max-w-md'
            } max-h-[90vh] overflow-y-auto p-5 shadow-2xl space-y-4 text-[#5F4509]`}
          >
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2 text-emerald-700 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5" />
                <span>
                  {lang === 'ar'
                    ? 'تم الشراء بنجاح'
                    : lang === 'ru'
                    ? 'ПОКУПКА ОФОРМЛЕНА'
                    : 'PURCHASE UNLOCKED'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPurchasedSuccess(null)}
                className="p-1 text-[#8C6D1F] hover:text-[#5F4509] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-white border border-[#D4AF37]/60 space-y-2.5 text-xs">
              <div className="text-base font-bold text-[#5F4509]">
                {purchasedSuccess.product_name_snapshot}
              </div>
              <div className="text-[#8C6D1F] font-mono-tabular">
                {purchasedSuccess.order_uid} &bull; -{purchasedSuccess.points_spent}{' '}
                {lang === 'ar' ? 'نقطة' : 'PTS'}
              </div>

              {purchasedSuccess.product_download_code && (
                <div className="pt-2 border-t border-[#D4AF37]/30 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7B2C]">
                      {lang === 'ar' ? 'رمز التنزيل · DOWNLOAD CODE' : 'DOWNLOAD CODE'}
                    </div>
                    <div className="font-mono-tabular text-sm font-bold text-[#5F4509]">
                      {purchasedSuccess.product_download_code}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(purchasedSuccess.product_download_code || '')
                        .then(() => {
                          setSuccessCopiedCode(true);
                          window.setTimeout(() => setSuccessCopiedCode(false), 2000);
                        });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFF0F6] hover:bg-[#FCE7F1] border border-[#D4AF37] text-[#5F4509] text-[11px] font-bold cursor-pointer"
                  >
                    {successCopiedCode ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#C69316]" />
                    )}
                    <span>
                      {successCopiedCode
                        ? lang === 'ar'
                          ? 'تم النسخ'
                          : 'COPIED'
                        : lang === 'ar'
                        ? 'نسخ الرمز'
                        : 'COPY CODE'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={handleVerifySuccessDownload} className="space-y-2.5">
              <label className="block text-xs font-bold text-[#7A5B11]">
                {lang === 'ar'
                  ? 'أدخل رمز التنزيل (Enter Download Code)'
                  : lang === 'ru'
                  ? 'Введите код загрузки (Enter Download Code)'
                  : 'Enter Download Code'}
              </label>
              <input
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={successDlCodeInput}
                onChange={(e) => {
                  setSuccessDlCodeInput(e.target.value);
                  if (successDlError) setSuccessDlError(null);
                }}
                placeholder={
                  lang === 'ar' ? 'أدخل رمز التنزيل هنا' : 'Enter Download Code'
                }
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
              />

              {successDlError && (
                <div className="p-2.5 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium">
                  {successDlError}
                </div>
              )}

              <button
                type="submit"
                disabled={!successDlCodeInput.trim() || verifyingSuccessDl}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] disabled:opacity-45 text-[#1A1200] font-display text-sm font-bold uppercase border border-[#D4AF37] cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {verifyingSuccessDl
                    ? lang === 'ar'
                      ? 'جارٍ التحقق...'
                      : 'VERIFYING...'
                    : lang === 'ar'
                    ? 'تنزيل · DOWNLOAD'
                    : 'DOWNLOAD'}
                </span>
              </button>

              {successVerifiedDelivery && (
                <div className="space-y-3 pt-1">
                  {(() => {
                    const linkBlock = successVerifiedDelivery.downloadUrl ? (
                      <a
                        href={successVerifiedDelivery.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-emerald-400 bg-emerald-50 text-emerald-800 text-xs font-bold"
                      >
                        <span>
                          {lang === 'ar'
                            ? 'فتح رابط التنزيل المباشر'
                            : 'Open Verified Download Link'}
                        </span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : null;

                    const videoBlock = successVerifiedDelivery.video ? (
                      <ProtectedVideoPlayer
                        video={successVerifiedDelivery.video}
                        title={purchasedSuccess.product_name_snapshot}
                        lang={lang}
                      />
                    ) : null;

                    if (successVerifiedDelivery.preferredDelivery === 'link') {
                      return (
                        <>
                          {linkBlock}
                          {videoBlock}
                        </>
                      );
                    }
                    return (
                      <>
                        {videoBlock}
                        {linkBlock}
                      </>
                    );
                  })()}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ==================== PER-PRODUCT SAMPLE ACCESS & VIEWER MODAL (POINTS SHOP) ==================== */}
      {activeSampleProduct && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4"
          onClick={closeProductSampleModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${
              productSampleUnlocked ? 'max-w-lg' : 'max-w-md'
            } rounded-2xl bg-[#FFF0F6] border-2 border-[#D4AF37] p-4 sm:p-5 shadow-2xl space-y-4 text-[#5F4509]`}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#D4AF37]/30 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Images className="w-4 h-4 text-[#C69316]" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7B2C]">
                    {lang === 'ar'
                      ? 'عينة المنتج · SAMPLE'
                      : lang === 'ru'
                      ? 'ОБРАЗЕЦ ТОВАРА · SAMPLE'
                      : 'PRODUCT SAMPLE'}
                  </div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509] truncate">
                    {activeSampleProduct.name}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={closeProductSampleModal}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FCE7F1] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!productSampleUnlocked ? (
              <form onSubmit={handleSubmitProductSamplePassword} className="space-y-3">
                <p className="text-xs text-[#8C6D1F] leading-relaxed">
                  {lang === 'ar'
                    ? 'أدخل كلمة مرور العينات المشتركة المعروضة في أعلى المتجر لعرض عينات هذا المنتج فقط.'
                    : lang === 'ru'
                    ? 'Введите общий пароль доступа к образцам (указан вверху магазина), чтобы открыть образец этого товара.'
                    : 'Enter the shared Sample Access Password shown at the top of the store to view samples for this product.'}
                </p>

                <div className="relative">
                  <Lock className="w-4 h-4 text-[#9A7B2C] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type={showProductSamplePwd ? 'text' : 'password'}
                    autoFocus
                    maxLength={64}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={productSamplePassword}
                    onChange={(e) => {
                      setProductSamplePassword(e.target.value);
                      if (productSampleError) setProductSampleError(null);
                    }}
                    placeholder={
                      lang === 'ar'
                        ? 'أدخل كلمة مرور العينات'
                        : lang === 'ru'
                        ? 'Введите пароль образцов'
                        : 'Enter Sample Access Password'
                    }
                    className="w-full ps-9 pe-9 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowProductSamplePwd((v) => !v)}
                    aria-label="Toggle sample password"
                    className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[#9A7B2C] hover:text-[#5F4509] cursor-pointer"
                  >
                    {showProductSamplePwd ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {productSampleError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium"
                  >
                    {productSampleError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeProductSampleModal}
                    className="px-3.5 py-2 rounded-xl border border-[#D4AF37] bg-white text-[#7A5B11] text-xs font-semibold hover:bg-[#FDF2F7] cursor-pointer"
                  >
                    {lang === 'ar' ? 'إلغاء' : lang === 'ru' ? 'Отмена' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={productSampleVerifying}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs font-bold uppercase border border-[#D4AF37] cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {productSampleVerifying
                        ? '...'
                        : lang === 'ar'
                        ? 'عرض العينة'
                        : lang === 'ru'
                        ? 'ОТКРЫТЬ ОБРАЗЕЦ'
                        : 'VIEW SAMPLE'}
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              (() => {
                const mediaEntries = activeSampleProduct.sample_slots
                  .map((slot) => ({
                    slot,
                    url: productSampleSignedUrls[`${activeSampleProduct.id}:${slot}`] || '',
                  }))
                  .filter((item) => Boolean(item.url));

                if (mediaEntries.length === 0) {
                  return (
                    <div className="space-y-3">
                      <div className="p-5 rounded-xl bg-white border border-[#D4AF37]/50 text-center text-xs text-[#8C6D1F]">
                        {lang === 'ar'
                          ? 'لا توجد ملفات عينات مرفوعة لهذا المنتج حالياً.'
                          : lang === 'ru'
                          ? 'Для этого товара пока не загружены файлы образцов.'
                          : 'No sample files have been uploaded for this product yet.'}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={closeProductSampleModal}
                          className="px-4 py-2 rounded-xl border border-[#D4AF37] bg-white text-[#5F4509] text-xs font-bold cursor-pointer"
                        >
                          {lang === 'ar' ? 'إغلاق' : lang === 'ru' ? 'Закрыть' : 'Close'}
                        </button>
                      </div>
                    </div>
                  );
                }

                const safeIdx = Math.min(productSampleActiveSlotIdx, mediaEntries.length - 1);
                const activeMedia = mediaEntries[safeIdx];

                return (
                  <div className="space-y-3">
                    {productSampleRemainingSec > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-[#D4AF37] text-xs font-bold text-[#7A5B11]">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-[#C69316] shrink-0" />
                            <span>
                              {lang === 'ar'
                                ? 'مدة المعاينة المتبقية (15 ثانية كحد أقصى)'
                                : lang === 'ru'
                                ? 'Оставшееся время просмотра (15 сек.)'
                                : '15-second protected preview'}
                            </span>
                          </span>
                          <span className="font-mono-tabular text-[#5F4509]">
                            {productSampleRemainingSec}s
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#F5E6EC] overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#C69316] to-[#E5B83B] transition-all duration-200"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, (productSampleRemainingSec / 15) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    <ProtectedFreeMedia
                      src={activeMedia.url}
                      alt={`${activeSampleProduct.name} ${activeMedia.slot}`}
                      mediaType={detectMediaType(activeMedia.url)}
                      watermarkText={watermarkText}
                      screenProtection={session.screenProtection}
                      lang={lang}
                      onClick={() =>
                        setSampleLightbox({
                          url: activeMedia.url,
                          title: activeSampleProduct.name,
                        })
                      }
                      className="rounded-xl border border-[#D4AF37] bg-white"
                      imgClassName="w-full max-h-[55vh] object-contain"
                    />

                    {mediaEntries.length > 1 && (
                      <div className="grid grid-cols-3 gap-2">
                        {mediaEntries.map((entry, idx) => (
                          <button
                            key={`${activeSampleProduct.id}:${entry.slot}`}
                            type="button"
                            onClick={() => setProductSampleActiveSlotIdx(idx)}
                            className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                              idx === safeIdx
                                ? 'border-[#C69316] ring-2 ring-[#D4AF37]/50'
                                : 'border-[#D4AF37]/40 opacity-80 hover:opacity-100'
                            }`}
                          >
                            <ProtectedFreeMedia
                              src={entry.url}
                              alt={`${activeSampleProduct.name} ${entry.slot}`}
                              mediaType={detectMediaType(entry.url)}
                              watermarkText={watermarkText}
                              screenProtection={session.screenProtection}
                              lang={lang}
                              className="aspect-video bg-[#FDF2F7]"
                            />
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-[#8C6D1F]">
                        {detectMediaType(activeMedia.url) === 'image'
                          ? lang === 'ar'
                            ? 'اضغط على الصورة للتكبير'
                            : lang === 'ru'
                            ? 'Нажмите на изображение для увеличения'
                            : 'Click image to enlarge'
                          : activeSampleProduct.name}
                      </span>
                      <button
                        type="button"
                        onClick={closeProductSampleModal}
                        className="px-4 py-2 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#5F4509] text-xs font-bold cursor-pointer"
                      >
                        {lang === 'ar' ? 'إغلاق' : lang === 'ru' ? 'Закрыть' : 'Close'}
                      </button>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* ==================== PROTECTED SAMPLE LIGHTBOX ==================== */}
      {sampleLightbox &&
        ((subView === 'samples' && sampleSessionToken) ||
          (subView === 'points-shop' && productSampleUnlocked && activeSampleProduct)) && (
          <div
            className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
            onClick={() => setSampleLightbox(null)}
          >
            <div className="relative max-w-2xl w-full space-y-2" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between text-white text-xs">
                <span className="font-bold truncate">{sampleLightbox.title}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {((subView === 'samples' && sampleRemainingSec > 0) ||
                    (subView === 'points-shop' && productSampleRemainingSec > 0)) && (
                    <span className="px-2 py-1 rounded bg-amber-500/20 border border-[#D4AF37] font-mono-tabular font-bold">
                      {subView === 'points-shop' ? productSampleRemainingSec : sampleRemainingSec}s
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setSampleLightbox(null)}
                    aria-label="Close"
                    className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <ProtectedFreeMedia
                src={sampleLightbox.url}
                alt={sampleLightbox.title}
                mediaType={detectMediaType(sampleLightbox.url)}
                watermarkText={watermarkText}
                screenProtection={session.screenProtection}
                lang={lang}
                className="rounded-2xl border-2 border-[#D4AF37] bg-[#FFF0F6]"
                imgClassName="w-full max-h-[78vh] object-contain"
              />
            </div>
          </div>
        )}

      <footer className="border-t border-[#D4AF37]/30 bg-white px-4 py-3 text-center text-[11px] text-[#9A7B2C]">
        ETEBOX VIP FOR MOVIES &mdash; FREE STORE
      </footer>
      </div>
    </ScreenProtectionGuard>
  );
}

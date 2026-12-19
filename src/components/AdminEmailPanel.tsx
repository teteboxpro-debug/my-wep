import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language } from '../types';

interface AdminEmailPanelProps {
  lang: Language;
}

type AnnouncementType = 'SERVICE' | 'PROMOTIONAL';

interface SmtpSettingsPublic {
  senderEmail: string;
  smtpHost: string;
  smtpPort: number;
  senderName: string;
  testEmail: string;
  hasPassword: boolean;
  configured: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'OK' | 'FAILED' | null;
  lastTestError: string | null;
  updatedAt: string | null;
}

interface AccountCodeStats {
  available: number;
  reserved: number;
  used: number;
  total: number;
  reservationMinutes: number;
}

interface EligibleSummary {
  announcementType: AnnouncementType;
  totalEligible: number;
  vipCount: number;
  freeCount: number;
  overlapCount: number;
  optedOutExcluded: number;
  invalidSkipped: number;
}

interface EmailCampaign {
  id: number;
  campaignUid: string;
  announcementType: AnnouncementType;
  subject: string;
  messagePreview: string;
  status: 'QUEUED' | 'SENDING' | 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED';
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  sendingCount: number;
  createdByUsername: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `camp_${crypto.randomUUID()}`;
  }
  return `camp_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function formatDateTime(raw: string | null): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString();
}

export function AdminEmailPanel({ lang }: AdminEmailPanelProps) {
  const tr = useCallback(
    (en: string, ar: string) => (lang === 'ar' ? ar : en),
    [lang]
  );

  // 1. EMAIL SETTINGS state
  const [senderEmail, setSenderEmail] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [senderName, setSenderName] = useState('ETEBOX FREE STORE');
  const [testEmail, setTestEmail] = useState('');
  const [hasPassword, setHasPassword] = useState(false);
  const [lastTestedAt, setLastTestedAt] = useState<string | null>(null);
  const [lastTestStatus, setLastTestStatus] = useState<'OK' | 'FAILED' | null>(null);
  const [lastTestError, setLastTestError] = useState<string | null>(null);
  const [smtpSaving, setSmtpSaving] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpMessage, setSmtpMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // 2. ACCOUNT CODES state (stats ONLY — never actual codes)
  const [codeStats, setCodeStats] = useState<AccountCodeStats>({
    available: 0,
    reserved: 0,
    used: 0,
    total: 0,
    reservationMinutes: 30,
  });
  const [codesLoading, setCodesLoading] = useState(false);
  const [codesGenerating, setCodesGenerating] = useState(false);
  const [codesMessage, setCodesMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // 3. EMAIL ANNOUNCEMENT state
  const [announcementType, setAnnouncementType] = useState<AnnouncementType>('SERVICE');
  const [subject, setSubject] = useState('');
  const [messageText, setMessageText] = useState('');
  const [previewSummary, setPreviewSummary] = useState<EligibleSummary | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState('');
  const [campaignSending, setCampaignSending] = useState(false);
  const [campaignError, setCampaignError] = useState('');
  const [activeCampaign, setActiveCampaign] = useState<EmailCampaign | null>(null);
  const [campaigns, setCampaigns] = useState<EmailCampaign[]>([]);
  const [campaignsLoading, setCampaignsLoading] = useState(false);

  const applySettings = (s: SmtpSettingsPublic) => {
    setSenderEmail(s.senderEmail || '');
    setSmtpHost(s.smtpHost || 'smtp.gmail.com');
    setSmtpPort(String(s.smtpPort || 587));
    setSenderName(s.senderName || 'ETEBOX FREE STORE');
    setTestEmail(s.testEmail || '');
    setHasPassword(Boolean(s.hasPassword));
    setLastTestedAt(s.lastTestedAt);
    setLastTestStatus(s.lastTestStatus);
    setLastTestError(s.lastTestError);
  };

  const loadAll = useCallback(async () => {
    try {
      const [settingsRes, statsRes, campaignsRes] = await Promise.all([
        apiRequest<{ ok: boolean; settings: SmtpSettingsPublic }>('/api/admin/email/settings'),
        apiRequest<{ ok: boolean; stats: AccountCodeStats }>('/api/admin/email/codes/stats'),
        apiRequest<{ ok: boolean; campaigns: EmailCampaign[] }>('/api/admin/email/announcements?limit=15'),
      ]);
      if (settingsRes.settings) applySettings(settingsRes.settings);
      if (statsRes.stats) setCodeStats(statsRes.stats);
      if (Array.isArray(campaignsRes.campaigns)) {
        setCampaigns(campaignsRes.campaigns);
        const latestActive = campaignsRes.campaigns.find(
          (c) => c.status === 'QUEUED' || c.status === 'SENDING'
        );
        if (latestActive) setActiveCampaign(latestActive);
      }
    } catch (err) {
      setSmtpMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Failed to load email settings.', 'تعذر تحميل إعدادات البريد.'),
      });
    }
  }, [tr]);

  const loadPreviewCount = useCallback(async (type: AnnouncementType) => {
    try {
      const res = await apiRequest<{ ok: boolean; summary: EligibleSummary }>(
        `/api/admin/email/announcements/preview-count?type=${encodeURIComponent(type)}`
      );
      if (res.summary) setPreviewSummary(res.summary);
    } catch {
      setPreviewSummary(null);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    void loadPreviewCount(announcementType);
  }, [announcementType, loadPreviewCount]);

  // Poll active campaign while sending
  useEffect(() => {
    if (!activeCampaign || (activeCampaign.status !== 'QUEUED' && activeCampaign.status !== 'SENDING')) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiRequest<{ ok: boolean; campaign: EmailCampaign }>(
          `/api/admin/email/announcements/${encodeURIComponent(activeCampaign.campaignUid)}`
        );
        if (cancelled || !res.campaign) return;
        setActiveCampaign(res.campaign);
        setCampaigns((prev) => {
          const exists = prev.some((c) => c.campaignUid === res.campaign.campaignUid);
          if (!exists) return [res.campaign, ...prev];
          return prev.map((c) => (c.campaignUid === res.campaign.campaignUid ? res.campaign : c));
        });
      } catch {
        // retry on next tick
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCampaign?.campaignUid, activeCampaign?.status]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpMessage(null);
    setSmtpSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; settings: SmtpSettingsPublic }>(
        '/api/admin/email/settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            senderEmail: senderEmail.trim(),
            smtpPassword: smtpPassword.trim(),
            smtpHost: smtpHost.trim(),
            smtpPort: Number(smtpPort),
            senderName: senderName.trim(),
            testEmail: testEmail.trim(),
          }),
        }
      );
      applySettings(res.settings);
      setSmtpPassword('');
      setSmtpMessage({
        kind: 'ok',
        text: tr('SMTP settings saved securely.', 'تم حفظ إعدادات SMTP بشكل آمن.'),
      });
    } catch (err) {
      setSmtpMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Failed to save settings.', 'فشل حفظ الإعدادات.'),
      });
    } finally {
      setSmtpSaving(false);
    }
  };

  const handleTestEmail = async () => {
    setSmtpMessage(null);
    setSmtpTesting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sentTo: string;
        settings: SmtpSettingsPublic;
      }>('/api/admin/email/settings/test', {
        method: 'POST',
        body: JSON.stringify({ testEmail: testEmail.trim() }),
      });
      if (res.settings) applySettings(res.settings);
      setSmtpMessage({
        kind: 'ok',
        text: tr(
          `Test email accepted by SMTP server for ${res.sentTo}.`,
          `قبل خادم SMTP رسالة الاختبار إلى ${res.sentTo}.`
        ),
      });
    } catch (err) {
      if (err instanceof ApiError && err.data?.settings) {
        applySettings(err.data.settings as SmtpSettingsPublic);
      }
      setSmtpMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('SMTP test failed.', 'فشل اختبار SMTP.'),
      });
    } finally {
      setSmtpTesting(false);
    }
  };

  const handleRefreshCodeStats = async () => {
    setCodesLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; stats: AccountCodeStats }>(
        '/api/admin/email/codes/stats'
      );
      if (res.stats) setCodeStats(res.stats);
    } catch (err) {
      setCodesMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Failed to load code stats.', 'تعذر تحديث إحصائيات الأكواد.'),
      });
    } finally {
      setCodesLoading(false);
    }
  };

  const handleGenerateCodes = async () => {
    setCodesMessage(null);
    setCodesGenerating(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        generatedCount: number;
        stats: AccountCodeStats;
      }>('/api/admin/email/codes/generate', {
        method: 'POST',
        body: JSON.stringify({ count: 10 }),
      });
      if (res.stats) setCodeStats(res.stats);
      setCodesMessage({
        kind: 'ok',
        text: tr(
          `Generated ${res.generatedCount} new independent account codes. Actual codes are kept hidden for security.`,
          `تم توليد ${res.generatedCount} أكواد حساب مستقلة جديدة. الأكواد الفعلية مخفية للأمان.`
        ),
      });
    } catch (err) {
      setCodesMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Failed to generate codes.', 'فشل توليد الأكواد.'),
      });
    } finally {
      setCodesGenerating(false);
    }
  };

  const handleOpenConfirm = () => {
    setCampaignError('');
    if (messageText.trim().length < 5) {
      setCampaignError(
        tr('Please write an announcement message first.', 'يرجى كتابة نص الإعلان أولاً.')
      );
      return;
    }
    setPendingIdempotencyKey(makeIdempotencyKey());
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    setCampaignError('');
    setCampaignSending(true);
    try {
      const res = await apiRequest<{ ok: boolean; campaign: EmailCampaign }>(
        '/api/admin/email/announcements',
        {
          method: 'POST',
          body: JSON.stringify({
            announcementType,
            subject: subject.trim(),
            message: messageText,
            idempotencyKey: pendingIdempotencyKey || makeIdempotencyKey(),
            confirm: true,
          }),
        }
      );
      setConfirmOpen(false);
      setActiveCampaign(res.campaign);
      setCampaigns((prev) => [res.campaign, ...prev.filter((c) => c.id !== res.campaign.id)]);
      setMessageText('');
      setSubject('');
      setPendingIdempotencyKey('');
    } catch (err) {
      setConfirmOpen(false);
      if (err instanceof ApiError && err.status === 409 && err.data?.campaign) {
        setActiveCampaign(err.data.campaign as EmailCampaign);
      }
      setCampaignError(
        err instanceof Error
          ? err.message
          : tr('Failed to create announcement campaign.', 'فشل إنشاء حملة الإعلان.')
      );
    } finally {
      setCampaignSending(false);
    }
  };

  const handleRefreshCampaigns = async () => {
    setCampaignsLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; campaigns: EmailCampaign[] }>(
        '/api/admin/email/announcements?limit=15'
      );
      if (Array.isArray(res.campaigns)) {
        setCampaigns(res.campaigns);
        if (activeCampaign) {
          const match = res.campaigns.find((c) => c.campaignUid === activeCampaign.campaignUid);
          if (match) setActiveCampaign(match);
        }
      }
    } catch {
      // ignore
    } finally {
      setCampaignsLoading(false);
    }
  };

  const isActiveRunning =
    activeCampaign &&
    (activeCampaign.status === 'QUEUED' || activeCampaign.status === 'SENDING');

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* ================= 1. EMAIL SETTINGS ================= */}
      <section className="rounded-2xl border border-[#DFD2B2] bg-white p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#9E7618]/15 border border-[#DFD2B2] flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5 text-[#7A5B11]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#3D2E0A]">
                {tr('EMAIL SETTINGS', 'إعدادات البريد الإلكتروني')}
              </h2>
              <p className="text-xs text-[#7A5B11]">
                {tr(
                  'Gmail SMTP with STARTTLS. Passwords are encrypted server-side and never returned.',
                  'إعدادات Gmail SMTP عبر STARTTLS. كلمات المرور مشفرة على الخادم ولا يتم إرجاعها.'
                )}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-bold self-start sm:self-center ${
              hasPassword
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            {hasPassword
              ? tr('SMTP Password Configured', 'كلمة مرور SMTP مُعَدّة')
              : tr('SMTP Password Not Set', 'كلمة مرور SMTP غير مُعَدّة')}
          </span>
        </div>

        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('Sender Email', 'البريد المرسل')}
            </label>
            <input
              type="email"
              required
              value={senderEmail}
              onChange={(e) => setSenderEmail(e.target.value)}
              placeholder="example@gmail.com"
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('Email Password (SMTP App Password)', 'كلمة مرور البريد (App Password)')}
            </label>
            <input
              type="password"
              value={smtpPassword}
              onChange={(e) => setSmtpPassword(e.target.value)}
              autoComplete="new-password"
              placeholder={
                hasPassword
                  ? tr('Leave blank to keep existing password', 'اتركه فارغاً للاحتفاظ بكلمة المرور الحالية')
                  : tr('Enter Gmail 16-character App Password', 'أدخل كلمة مرور التطبيق')
              }
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('SMTP Host', 'مضيف SMTP')}
            </label>
            <input
              type="text"
              required
              value={smtpHost}
              onChange={(e) => setSmtpHost(e.target.value)}
              placeholder="smtp.gmail.com"
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('SMTP Port', 'منفذ SMTP')}
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              required
              value={smtpPort}
              onChange={(e) => setSmtpPort(e.target.value)}
              placeholder="587"
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('Sender Name', 'اسم المرسل')}
            </label>
            <input
              type="text"
              required
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
              placeholder="ETEBOX FREE STORE"
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('Test Email', 'بريد الاختبار')}
            </label>
            <input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="test@example.com"
              className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>

          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="text-[11px] text-[#7A5B11]">
              {lastTestedAt ? (
                <span>
                  {tr('Last test:', 'آخر اختبار:')} {formatDateTime(lastTestedAt)} —{' '}
                  <strong
                    className={lastTestStatus === 'OK' ? 'text-emerald-700' : 'text-rose-700'}
                  >
                    {lastTestStatus}
                  </strong>
                  {lastTestError ? ` (${lastTestError})` : ''}
                </span>
              ) : (
                tr('No SMTP connectivity test recorded yet.', 'لم يتم إجراء اختبار اتصال SMTP بعد.')
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={smtpTesting || smtpSaving}
                onClick={() => void handleTestEmail()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-xs font-bold text-[#7A5B11] disabled:opacity-50"
              >
                {smtpTesting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {tr('TEST EMAIL', 'اختبار البريد')}
              </button>

              <button
                type="submit"
                disabled={smtpSaving || smtpTesting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold disabled:opacity-50"
              >
                {smtpSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                {tr('SAVE SETTINGS', 'حفظ الإعدادات')}
              </button>
            </div>
          </div>
        </form>

        {smtpMessage && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
              smtpMessage.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {smtpMessage.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{smtpMessage.text}</span>
          </div>
        )}
      </section>

      {/* ================= 2. ACCOUNT CODES (STATS ONLY) ================= */}
      <section className="rounded-2xl border border-[#DFD2B2] bg-white p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#9E7618]/15 border border-[#DFD2B2] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-[#7A5B11]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#3D2E0A]">
                {tr('ACCOUNT CODES', 'أكواد الحساب')}
              </h2>
              <p className="text-xs text-[#7A5B11]">
                {tr(
                  `Independent pool (${codeStats.reservationMinutes}-minute reservation expiry). Actual codes are never displayed.`,
                  `مجموعة مستقلة تماماً (مدة الحجز ${codeStats.reservationMinutes} دقيقة). لا يتم عرض الأكواد الفعلية أبداً.`
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={codesLoading}
              onClick={() => void handleRefreshCodeStats()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-xs font-semibold text-[#7A5B11] disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${codesLoading ? 'animate-spin' : ''}`} />
              {tr('Refresh', 'تحديث')}
            </button>

            <button
              type="button"
              disabled={codesGenerating}
              onClick={() => void handleGenerateCodes()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold disabled:opacity-50"
            >
              {codesGenerating && <Loader2 className="w-4 h-4 animate-spin" />}
              {tr('GENERATE CODES [10]', 'توليد أكواد [10]')}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-[11px] font-bold text-emerald-800">
              {tr('AVAILABLE CODES', 'الأكواد المتاحة')}
            </p>
            <p className="text-2xl font-bold text-emerald-900 mt-1">
              {codeStats.available.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <p className="text-[11px] font-bold text-amber-800">
              {tr('RESERVED CODES', 'الأكواد المحجوزة')}
            </p>
            <p className="text-2xl font-bold text-amber-900 mt-1">
              {codeStats.reserved.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-[#DFD2B2] bg-[#FCFBF7] p-4">
            <p className="text-[11px] font-bold text-[#7A5B11]">
              {tr('USED CODES', 'الأكواد المستخدمة')}
            </p>
            <p className="text-2xl font-bold text-[#3D2E0A] mt-1">
              {codeStats.used.toLocaleString()}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-[#EFE7D4] bg-[#FCFBF7] px-3 py-2 text-[11px] text-[#7A5B11] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#9E7618] shrink-0" />
          <span>
            {tr(
              'Completely separate from VIP access codes, FREE STORE shared access codes, activation codes, payment codes, and download codes.',
              'مستقلة تماماً عن أكواد دخول VIP، أكواد FREE STORE المشتركة، أكواد التفعيل، أكواد الدفع، وأكواد التحميل.'
            )}
          </span>
        </div>

        {codesMessage && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
              codesMessage.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {codesMessage.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{codesMessage.text}</span>
          </div>
        )}
      </section>

      {/* ================= 3. EMAIL ANNOUNCEMENT ================= */}
      <section className="rounded-2xl border border-[#DFD2B2] bg-white p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#9E7618]/15 border border-[#DFD2B2] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5 text-[#7A5B11]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#3D2E0A]">
                {tr('EMAIL ANNOUNCEMENT', 'إعلان عبر البريد الإلكتروني')}
              </h2>
              <p className="text-xs text-[#7A5B11]">
                {tr(
                  'Deduplicated persistent background queue across VIP STORE and FREE STORE users with valid email addresses.',
                  'قائمة إرسال خلفية مستمرة مع منع التكرار للمستخدمين المسجلين ببريد إلكتروني صالح في متجري VIP وFREE.'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={campaignsLoading}
            onClick={() => void handleRefreshCampaigns()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-xs font-semibold text-[#7A5B11] self-start sm:self-center disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${campaignsLoading ? 'animate-spin' : ''}`} />
            {tr('Refresh Status', 'تحديث الحالة')}
          </button>
        </div>

        {/* Announcement Type */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-[#7A5B11]">
            {tr('ANNOUNCEMENT TYPE', 'نوع الإعلان')}
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                {
                  id: 'SERVICE',
                  label: tr('SERVICE ANNOUNCEMENT', 'إعلان خدمة مهم'),
                  desc: tr(
                    'Important account, maintenance, or migration notices.',
                    'إشعارات الصيانة أو الانتقال أو الحسابات المهمة.'
                  ),
                },
                {
                  id: 'PROMOTIONAL',
                  label: tr('PROMOTIONAL ANNOUNCEMENT', 'إعلان ترويجي'),
                  desc: tr(
                    'Respects user promotional unsubscribe preferences.',
                    'يحترم تفضيلات إلغاء الاشتراك من الرسائل الترويجية.'
                  ),
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAnnouncementType(opt.id)}
                className={`p-3 rounded-xl border text-start transition-colors ${
                  announcementType === opt.id
                    ? 'bg-amber-50 border-[#9E7618] ring-2 ring-[#9E7618]/20'
                    : 'bg-[#FCFBF7] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                }`}
              >
                <p className="text-xs font-bold text-[#3D2E0A]">{opt.label}</p>
                <p className="text-[11px] text-[#7A5B11] mt-0.5">{opt.desc}</p>
              </button>
            ))}
          </div>
          {previewSummary && (
            <p className="text-[11px] text-[#7A5B11]">
              {tr(
                `Eligible unique recipients: ${previewSummary.totalEligible.toLocaleString()} (VIP: ${previewSummary.vipCount}, FREE: ${previewSummary.freeCount}, Overlap deduplicated: ${previewSummary.overlapCount}${announcementType === 'PROMOTIONAL' ? `, Opted out excluded: ${previewSummary.optedOutExcluded}` : ''})`,
                `المستلمون المؤهلون الفريدون: ${previewSummary.totalEligible.toLocaleString()} (VIP: ${previewSummary.vipCount}، FREE: ${previewSummary.freeCount}، مكرر تم دمجه: ${previewSummary.overlapCount}${announcementType === 'PROMOTIONAL' ? `، مستبعدون لإلغاء الاشتراك: ${previewSummary.optedOutExcluded}` : ''})`
              )}
            </p>
          )}
        </div>

        {/* Subject */}
        <div className="space-y-1">
          <label className="block text-xs font-bold text-[#7A5B11]">
            {tr('SUBJECT (OPTIONAL)', 'عنوان الرسالة (اختياري)')}
          </label>
          <input
            type="text"
            maxLength={160}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={
              announcementType === 'PROMOTIONAL'
                ? 'ETEBOX Announcement'
                : 'Important ETEBOX Service Notice'
            }
            className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
          />
        </div>

        {/* Announcement Message */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-bold text-[#7A5B11]">
              {tr('ANNOUNCEMENT MESSAGE', 'نص الإعلان')}
            </label>
            <span className="text-[10px] text-[#7A5B11]">{messageText.length} / 5000</span>
          </div>
          <textarea
            rows={6}
            maxLength={5000}
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            placeholder={tr(
              'Write your announcement here. You may include a new website URL directly inside the message if needed. HTML/scripts are safely escaped.',
              'اكتب نص الإعلان هنا. يمكنك تضمين رابط الموقع الجديد داخل الرسالة إذا لزم الأمر. يتم تأمين أي أكواد HTML أو نصوص برمجية تلقائياً.'
            )}
            className="w-full px-3 py-2.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40 resize-y"
          />
        </div>

        {campaignError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{campaignError}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={campaignSending || !messageText.trim()}
            onClick={handleOpenConfirm}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            {tr('CONFIRM & SEND', 'تأكيد وإرسال')}
          </button>
        </div>

        {/* Active / Latest Campaign Status Card */}
        {activeCampaign && (
          <div className="rounded-xl border border-[#DFD2B2] bg-[#FAF7F0] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#3D2E0A] inline-flex items-center gap-2">
                {isActiveRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 text-[#9E7618] animate-spin" />
                    {tr('SENDING ANNOUNCEMENT...', 'جاري إرسال الإعلان...')}
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    {tr('ANNOUNCEMENT COMPLETED', 'اكتمل إرسال الإعلان')}
                  </>
                )}
              </span>
              <span className="text-[11px] font-mono text-[#7A5B11]">
                {activeCampaign.campaignUid}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg border border-[#DFD2B2] bg-white p-3">
                <p className="text-[10px] font-bold text-[#7A5B11]">
                  {tr('TOTAL RECIPIENTS', 'إجمالي المستلمين')}
                </p>
                <p className="text-lg font-bold text-[#3D2E0A]">
                  {activeCampaign.totalRecipients.toLocaleString()}
                </p>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                <p className="text-[10px] font-bold text-emerald-800">
                  {tr('SUCCESSFULLY SENT', 'تم الإرسال بنجاح')}
                </p>
                <p className="text-lg font-bold text-emerald-900">
                  {activeCampaign.sentCount.toLocaleString()}
                </p>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                <p className="text-[10px] font-bold text-rose-800">
                  {tr('FAILED', 'فشل')}
                </p>
                <p className="text-lg font-bold text-rose-900">
                  {activeCampaign.failedCount.toLocaleString()}
                </p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                <p className="text-[10px] font-bold text-amber-800">
                  {tr('PENDING', 'قيد الانتظار')}
                </p>
                <p className="text-lg font-bold text-amber-900">
                  {(activeCampaign.pendingCount + activeCampaign.sendingCount).toLocaleString()}
                </p>
              </div>
            </div>
            <p className="text-[10px] text-[#7A5B11]">
              {tr(
                'SENT means the SMTP server accepted the message for delivery; final inbox placement depends on the recipient mail provider.',
                'تعني حالة "تم الإرسال" أن خادم SMTP قبل الرسالة؛ ويعتمد الوصول النهائي لصندوق الوارد على مزود بريد المستلم.'
              )}
            </p>
          </div>
        )}

        {/* Campaign History */}
        {campaigns.length > 0 && (
          <div className="space-y-2 pt-2">
            <h3 className="text-xs font-bold text-[#7A5B11]">
              {tr('CAMPAIGN HISTORY', 'سجل الحملات')}
            </h3>
            <div className="overflow-x-auto rounded-xl border border-[#EFE7D4]">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF7F0] border-b border-[#EFE7D4] text-[10px] font-bold text-[#7A5B11]">
                    <th className="py-2.5 px-3 text-start">{tr('Type', 'النوع')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Subject / Preview', 'العنوان')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Status', 'الحالة')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Total', 'الإجمالي')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Sent', 'تم')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Failed', 'فشل')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Pending', 'معلق')}</th>
                    <th className="py-2.5 px-3 text-start">{tr('Created', 'التاريخ')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {campaigns.map((c) => (
                    <tr
                      key={c.campaignUid}
                      onClick={() => setActiveCampaign(c)}
                      className="hover:bg-[#FCFBF7] cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-bold text-[10px] text-[#7A5B11] whitespace-nowrap">
                        {c.announcementType}
                      </td>
                      <td className="py-2.5 px-3 max-w-[220px] truncate text-[#3D2E0A]">
                        {c.subject || c.messagePreview}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded border border-[#DFD2B2] bg-[#FAF7F0] text-[10px] font-bold text-[#7A5B11]">
                          {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">{c.totalRecipients}</td>
                      <td className="py-2.5 px-3 text-emerald-700 font-semibold">{c.sentCount}</td>
                      <td className="py-2.5 px-3 text-rose-700 font-semibold">{c.failedCount}</td>
                      <td className="py-2.5 px-3 text-amber-700 font-semibold">
                        {c.pendingCount + c.sendingCount}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-[#7A5B11]">
                        {formatDateTime(c.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/65 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !campaignSending) setConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#DFD2B2] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-bold text-[#3D2E0A]">
                {tr(
                  'SEND THIS ANNOUNCEMENT TO ALL REGISTERED USERS?',
                  'هل تريد إرسال هذا الإعلان إلى جميع المستخدمين المسجلين؟'
                )}
              </h3>
              <button
                type="button"
                disabled={campaignSending}
                onClick={() => setConfirmOpen(false)}
                className="p-1 rounded hover:bg-[#FAF7F0] text-[#7A5B11]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg border border-[#EFE7D4] bg-[#FCFBF7] p-3 text-xs text-[#7A5B11] space-y-1">
              <p>
                <strong>{tr('Type:', 'النوع:')}</strong> {announcementType}
              </p>
              <p>
                <strong>{tr('Eligible Recipients:', 'المستلمون المؤهلون:')}</strong>{' '}
                {previewSummary ? previewSummary.totalEligible.toLocaleString() : '—'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={campaignSending}
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] bg-white text-xs font-semibold text-[#7A5B11]"
              >
                {tr('CANCEL', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={campaignSending}
                onClick={() => void handleConfirmSend()}
                className="px-4 py-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {campaignSending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {tr('CONFIRM & SEND', 'تأكيد وإرسال')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

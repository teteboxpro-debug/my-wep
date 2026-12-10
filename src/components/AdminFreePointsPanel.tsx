import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  History,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { Language } from '../types';

interface LookedUpFreeUser {
  id: number;
  user_code: string;
  username: string | null;
  contact_type: string;
  contact_value: string;
  points_balance: number;
  status: 'active' | 'blocked';
  created_at: string;
  last_login: string | null;
}

interface ManualPointsHistoryRow {
  id: number;
  tx_uid: string;
  user_id: number;
  user_code: string;
  username: string | null;
  points_delta: number;
  balance_after: number;
  admin_username: string | null;
  reason: string | null;
  created_at: string;
}

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `adm_pts_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function AdminFreePointsPanel({
  lang = 'en',
  onPointsUpdated,
}: {
  lang?: Language;
  onPointsUpdated?: () => void;
}) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [searchCode, setSearchCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [matchedUser, setMatchedUser] = useState<LookedUpFreeUser | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [pointsAmount, setPointsAmount] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const [clientRequestId, setClientRequestId] = useState(() => makeClientRequestId());
  const [confirmReady, setConfirmReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [history, setHistory] = useState<ManualPointsHistoryRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyFilterCode, setHistoryFilterCode] = useState('');

  const loadHistory = useCallback(async (filterCode?: string) => {
    setLoadingHistory(true);
    try {
      const q = (filterCode ?? '').trim();
      const url = q
        ? `/api/admin/get-free/rewards/points-management/history?userCode=${encodeURIComponent(q)}`
        : '/api/admin/get-free/rewards/points-management/history';
      const res = await apiRequest<{ ok: boolean; history: ManualPointsHistoryRow[] }>(url);
      setHistory(res.history || []);
    } catch {
      // keep previous history
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function handleLookupUser(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = searchCode.trim().toUpperCase();
    setLookupError(null);
    setBanner(null);
    setMatchedUser(null);
    setConfirmReady(false);

    if (!cleaned) {
      setLookupError(
        tr(
          'Please enter a FREE STORE User ID (e.g. FS1234567).',
          'يرجى إدخال معرّف مستخدم المتجر المجاني (مثال: FS1234567).'
        )
      );
      return;
    }

    setSearching(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: LookedUpFreeUser }>(
        `/api/admin/get-free/rewards/points-management/lookup?userCode=${encodeURIComponent(cleaned)}`
      );
      setMatchedUser(res.user);
      setClientRequestId(makeClientRequestId());
    } catch (err) {
      setLookupError(
        err instanceof Error
          ? err.message
          : tr('FREE STORE user not found.', 'لم يتم العثور على مستخدم المتجر المجاني.')
      );
    } finally {
      setSearching(false);
    }
  }

  const parsedAmount = Number(pointsAmount);
  const isValidAmount =
    Number.isInteger(parsedAmount) && parsedAmount > 0 && parsedAmount <= 100_000;

  async function handleSubmitAddPoints(e: React.FormEvent) {
    e.preventDefault();
    if (!matchedUser || submitting) return;

    if (!isValidAmount) {
      setBanner({
        type: 'err',
        text: tr(
          'Please enter a positive whole number of points (1 to 100,000).',
          'يرجى إدخال عدد نقاط صحيح موجب (من 1 إلى 100,000).'
        ),
      });
      return;
    }

    if (!confirmReady) {
      setConfirmReady(true);
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        alreadyProcessed: boolean;
        user: LookedUpFreeUser;
        previousBalance: number;
        pointsAdded: number;
        newBalance: number;
      }>('/api/admin/get-free/rewards/points-management/add', {
        method: 'POST',
        body: {
          userCode: matchedUser.user_code,
          amount: parsedAmount,
          reason: reasonNote.trim(),
          clientRequestId,
        },
      });

      setMatchedUser(res.user);
      setPointsAmount('');
      setReasonNote('');
      setConfirmReady(false);
      setClientRequestId(makeClientRequestId());

      setBanner({
        type: 'ok',
        text: isAr
          ? `تمت إضافة +${res.pointsAdded} نقطة إلى حساب ${res.user.user_code} (الرصيد: ${res.previousBalance} ← ${res.newBalance}).`
          : `Added +${res.pointsAdded} points to ${res.user.user_code} (Balance: ${res.previousBalance} -> ${res.newBalance}).`,
      });

      await loadHistory(historyFilterCode);
      onPointsUpdated?.();
    } catch (err) {
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Failed to add points.', 'فشلت عملية إضافة النقاط.'),
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFE7D4] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FCFBF7] border border-[#E8DFC8] flex items-center justify-center shrink-0">
              <Coins className="w-5 h-5 text-[#C69316]" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-[#7A5B11]">
                {tr(
                  'FREE STORE POINTS MANAGEMENT',
                  'إدارة نقاط المتجر المجاني (FREE STORE POINTS MANAGEMENT)'
                )}
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                {tr(
                  'Search any FREE STORE user by FS User ID, verify their current balance, and manually add FREE STORE points.',
                  'ابحث عن أي مستخدم في المتجر المجاني عبر معرّف FS، وتحقق من رصيده الحالي ثم أضف النقاط يدوياً.'
                )}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>
              {tr('FREE STORE ONLY · VIP IDs Rejected', 'للمتجر المجاني فقط · يرفض معرّفات VIP')}
            </span>
          </span>
        </div>

        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
              banner.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Step 1: Search FREE STORE User by FS User ID */}
        <form onSubmit={handleLookupUser} className="space-y-3">
          <label
            htmlFor="fs-points-lookup-input"
            className="block text-xs font-bold uppercase tracking-wider text-[#7A5B11]"
          >
            {tr('1. Find FREE STORE User ID', '1. البحث عن معرّف مستخدم المتجر المجاني')}
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#9A7B2C] absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                id="fs-points-lookup-input"
                type="text"
                dir="ltr"
                value={searchCode}
                onChange={(e) => {
                  setSearchCode(e.target.value);
                  if (lookupError) setLookupError(null);
                }}
                placeholder="FS1234567"
                className="w-full ps-9 pe-3 py-2.5 text-sm font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold uppercase cursor-pointer shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{searching ? tr('SEARCHING...', 'جارٍ البحث...') : tr('LOOKUP USER', 'بحث')}</span>
            </button>
          </div>
        </form>

        {lookupError && (
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold flex items-center gap-2 max-w-xl">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{lookupError}</span>
          </div>
        )}

        {/* Step 2: Matched User Card + Confirmation & Add Points Form */}
        {matchedUser && (
          <div className="rounded-xl border border-[#DFD2B2] bg-[#FCFBF7] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E8DFC8] flex items-center justify-center shrink-0">
                  <UserCheck className="w-5 h-5 text-[#1D4ED8]" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-base font-bold text-[#5F4509]">
                      {matchedUser.user_code}
                    </span>
                    {matchedUser.username && (
                      <span className="text-sm font-semibold text-[#7A5B11]">
                        ({matchedUser.username})
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                        matchedUser.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {matchedUser.status}
                    </span>
                  </div>
                  <div className="text-xs text-[#9A7B2C]">
                    {matchedUser.contact_type}: {matchedUser.contact_value}
                  </div>
                </div>
              </div>

              <div className="px-4 py-2 rounded-xl bg-white border border-[#E8DFC8] text-end">
                <div className="text-[10px] uppercase tracking-wider font-bold text-[#9A7B2C]">
                  {tr('Current Points Balance', 'الرصيد الحالي')}
                </div>
                <div className="font-mono-tabular text-2xl font-bold text-[#1D4ED8]">
                  {matchedUser.points_balance.toLocaleString()}
                </div>
              </div>
            </div>

            <form onSubmit={handleSubmitAddPoints} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="fs-add-points-amount"
                    className="block text-xs font-bold text-[#7A5B11] mb-1"
                  >
                    {tr('Points Amount to Add (Positive Whole Number)', 'عدد النقاط المراد إضافتها')}
                  </label>
                  <input
                    id="fs-add-points-amount"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    required
                    value={pointsAmount}
                    onChange={(e) => {
                      setPointsAmount(e.target.value);
                      setConfirmReady(false);
                      setClientRequestId(makeClientRequestId());
                    }}
                    placeholder="e.g. 50"
                    className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="fs-add-points-reason"
                    className="block text-xs font-bold text-[#7A5B11] mb-1"
                  >
                    {tr('Admin Note / Reason (Optional)', 'ملاحظة أو سبب الإضافة (اختياري)')}
                  </label>
                  <input
                    id="fs-add-points-reason"
                    type="text"
                    maxLength={250}
                    value={reasonNote}
                    onChange={(e) => {
                      setReasonNote(e.target.value);
                      setConfirmReady(false);
                    }}
                    placeholder={tr('Manual bonus / reward compensation', 'مكافأة يدوية / تعويض نقاط')}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
              </div>

              {confirmReady && isValidAmount && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
                  <div className="font-bold">
                    {tr('Confirm Manual Points Addition', 'تأكيد إضافة النقاط يدوياً')}
                  </div>
                  <div>
                    {isAr
                      ? `سيتم إضافة +${parsedAmount} نقطة إلى الحساب ${matchedUser.user_code}: الرصيد (${matchedUser.points_balance}) ← (${matchedUser.points_balance + parsedAmount}).`
                      : `Adding +${parsedAmount} points to ${matchedUser.user_code}: Balance ${matchedUser.points_balance} -> ${matchedUser.points_balance + parsedAmount}.`}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={submitting || !isValidAmount}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-55 text-white text-xs sm:text-sm font-bold uppercase cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {submitting
                      ? tr('PROCESSING...', 'جارٍ التنفيذ...')
                      : confirmReady
                      ? tr('CONFIRM & ADD POINTS', 'تأكيد وإضافة النقاط')
                      : tr('ADD POINTS', 'إضافة النقاط')}
                  </span>
                </button>

                {confirmReady && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmReady(false)}
                    className="px-4 py-2.5 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-bold cursor-pointer"
                  >
                    {tr('Cancel Confirmation', 'إلغاء التأكيد')}
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Dedicated Manual Points Addition History */}
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3.5">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-[#C69316]" />
            <h3 className="font-display text-base font-bold text-[#7A5B11]">
              {tr('MANUAL POINTS ADDITIONS HISTORY', 'سجل إضافات النقاط اليدوية')}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={historyFilterCode}
              onChange={(e) => setHistoryFilterCode(e.target.value)}
              placeholder={tr('Filter FS User ID...', 'تصفية حسب FS...')}
              className="px-3 py-1.5 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509] w-36 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <button
              type="button"
              onClick={() => void loadHistory(historyFilterCode)}
              disabled={loadingHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              <span>{tr('Refresh', 'تحديث')}</span>
            </button>
          </div>
        </div>

        {loadingHistory ? (
          <div className="p-6 text-center text-xs text-[#9A7B2C]">
            {tr('Loading manual points history...', 'جارٍ تحميل سجل الإضافات...')}
          </div>
        ) : history.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#9A7B2C] bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl">
            {tr(
              'No manual FREE STORE points additions recorded yet.',
              'لا توجد إضافات نقاط يدوية مسجلة بعد.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-[#FCFBF7] text-[#7A5B11] border-b border-[#EFE7D4]">
                  <th className="py-2.5 px-3 text-start">{tr('TX ID', 'رقم العملية')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('FREE STORE User', 'المستخدم')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('Points Added', 'النقاط المضافة')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('Balance After', 'الرصيد بعد')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('Admin', 'المدير')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('Reason / Note', 'السبب / الملاحظة')}</th>
                  <th className="py-2.5 px-3 text-start">{tr('Timestamp', 'التاريخ والوقت')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4] text-[#5F4509]">
                {history.map((row) => (
                  <tr key={row.id} className="hover:bg-[#FCFBF7]">
                    <td className="py-2.5 px-3 font-mono-tabular text-[#8C6D1F] whitespace-nowrap">
                      {row.tx_uid}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-mono-tabular font-bold text-[#1D4ED8]">
                        {row.user_code}
                      </span>
                      {row.username && (
                        <span className="ms-1.5 text-[#8C6D1F]">({row.username})</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                      +{row.points_delta}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular font-semibold whitespace-nowrap">
                      {row.balance_after}
                    </td>
                    <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                      {row.admin_username || 'admin'}
                    </td>
                    <td className="py-2.5 px-3 text-[#8C6D1F] max-w-xs truncate">
                      {row.reason || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-[#8C6D1F] whitespace-nowrap">
                      {new Date(row.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

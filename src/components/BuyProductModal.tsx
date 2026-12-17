import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Wallet,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language, StoreFile } from '../types';

interface BuyProductModalProps {
  file: StoreFile;
  lang?: Language;
  onClose: () => void;
  onGoToTopUp: () => void;
  onOpenDownload?: (file: StoreFile) => void;
  onBalanceUpdated?: (newBalance: number) => void;
}

function parsePriceNumber(rawPrice: string): number {
  const cleaned = String(rawPrice || '')
    .replace(/[^0-9.]/g, '')
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

function formatPoints(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

function getSafeHttpUrl(raw?: string): string {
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

export function BuyProductModal({
  file,
  lang = 'en',
  onClose,
  onGoToTopUp,
  onOpenDownload,
  onBalanceUpdated,
}: BuyProductModalProps) {
  const [step, setStep] = useState<'checking' | 'confirm-balance' | 'insufficient' | 'success'>(
    'checking'
  );
  const [loadingBalance, setLoadingBalance] = useState(true);
  const [currentBalance, setCurrentBalance] = useState<number>(0);
  const [requiredPrice, setRequiredPrice] = useState<number>(parsePriceNumber(file.price));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientRequestId] = useState<string>(
    () => `buy-${file.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const [purchaseResult, setPurchaseResult] = useState<{
    productName: string;
    amountDeducted: number;
    remainingBalance: number;
    productCode: string;
    downloadUrl: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const tr = (en: string, ar: string, ru: string) =>
    lang === 'ar' ? ar : lang === 'ru' ? ru : en;

  const checkBalanceForPurchase = useCallback(async () => {
    setError(null);
    setLoadingBalance(true);
    try {
      const res = await apiRequest<{ balance: number }>('/api/balance/summary');
      const bal = res.balance ?? 0;
      setCurrentBalance(bal);
      const price = parsePriceNumber(file.price);
      setRequiredPrice(price);
      if (bal < price) {
        setStep('insufficient');
      } else {
        setStep('confirm-balance');
      }
    } catch (err) {
      setStep('checking');
      setError(
        err instanceof Error
          ? err.message
          : tr(
              'Unable to load current balance.',
              'تعذر تحميل الرصيد الحالي.',
              'Не удалось загрузить текущий баланс.'
            )
      );
    } finally {
      setLoadingBalance(false);
    }
  }, [file.price, lang]);

  useEffect(() => {
    setRequiredPrice(parsePriceNumber(file.price));
    void checkBalanceForPurchase();
  }, [file.id, file.price, checkBalanceForPurchase]);

  async function handleConfirmPurchase() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        productName: string;
        amountDeducted: number;
        remainingBalance: number;
        productCode: string;
        downloadUrl: string;
      }>('/api/balance/purchase', {
        method: 'POST',
        body: {
          fileId: file.id,
          clientRequestId,
        },
      });

      setPurchaseResult({
        productName: res.productName,
        amountDeducted: res.amountDeducted,
        remainingBalance: res.remainingBalance,
        productCode: res.productCode,
        downloadUrl: res.downloadUrl,
      });
      setCurrentBalance(res.remainingBalance);
      if (onBalanceUpdated) {
        onBalanceUpdated(res.remainingBalance);
      }
      setStep('success');
    } catch (err) {
      if (err instanceof ApiError && err.data.code === 'INSUFFICIENT_BALANCE') {
        if (typeof err.data.currentBalance === 'number') {
          setCurrentBalance(err.data.currentBalance);
        }
        if (typeof err.data.requiredPrice === 'number') {
          setRequiredPrice(err.data.requiredPrice);
        }
        setStep('insufficient');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : tr(
                'Purchase could not be completed.',
                'تعذر إتمام عملية الشراء.',
                'Не удалось завершить покупку.'
              )
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const el = document.createElement('textarea');
      el.value = code;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 2000);
  }

  const remainingAfter = Math.max(0, Math.round((currentBalance - requiredPrice) * 100) / 100);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-lg font-bold text-[#7A5B11]">
              {step === 'checking'
                ? tr('BUY WITH BALANCE', 'اشترِ بالرصيد', 'КУПИТЬ С БАЛАНСА')
                : step === 'confirm-balance'
                ? tr('Confirm Balance Purchase', 'تأكيد الشراء بالرصيد', 'Подтверждение покупки с баланса')
                : step === 'insufficient'
                ? tr('INSUFFICIENT BALANCE', 'الرصيد غير كافٍ', 'НЕДОСТАТОЧНО СРЕДСТВ')
                : tr('PURCHASE SUCCESSFUL', 'تم الشراء بنجاح', 'ПОКУПКА УСПЕШНА')}
            </h3>
            <p className="mt-1 text-xs text-[#9A7B2C] break-words">{file.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close', 'إغلاق', 'Закрыть')}
            className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* STEP 1: Checking Account Balance */}
        {step === 'checking' && (
          <div className="space-y-3">
            {error && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={loadingBalance}
              onClick={() => void checkBalanceForPurchase()}
              className="w-full inline-flex items-center justify-center gap-2.5 py-3 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
            >
              <Wallet className="w-4 h-4 shrink-0" />
              <span>
                {loadingBalance
                  ? tr('CHECKING BALANCE...', 'جارٍ التحقق من الرصيد...', 'ПРОВЕРКА БАЛАНСА...')
                  : tr('BUY WITH BALANCE', 'اشترِ بالرصيد', 'КУПИТЬ С БАЛАНСА')}
              </span>
            </button>
          </div>
        )}

        {/* STEP 2A: Confirm Purchase with Balance */}
        {step === 'confirm-balance' && (
          <div className="space-y-4">
            <dl className="rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] p-4 space-y-2.5 text-xs sm:text-sm">
              <div className="flex justify-between items-start gap-3">
                <dt className="text-[#9A7B2C] shrink-0">{tr('Product', 'المنتج', 'Товар')}</dt>
                <dd className="font-bold text-[#5F4509] text-end min-w-0 break-words">{file.name}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Product Price', 'سعر المنتج', 'Цена товара')}</dt>
                <dd className="font-mono-tabular font-bold text-[#7A5B11]">
                  {formatPoints(requiredPrice)} pts
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Current Balance', 'الرصيد الحالي', 'Текущий баланс')}</dt>
                <dd className="font-mono-tabular font-bold text-emerald-700">
                  {formatPoints(currentBalance)} pts
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2 border-t border-[#E8DFC8]">
                <dt className="font-semibold text-[#7A5B11]">
                  {tr('Remaining Balance After Purchase', 'الرصيد المتبقي بعد الشراء', 'Остаток после покупки')}
                </dt>
                <dd className="font-mono-tabular font-bold text-[#5F4509]">
                  {formatPoints(remainingAfter)} pts
                </dd>
              </div>
            </dl>

            {error && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmPurchase()}
                className="flex-1 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs sm:text-sm font-bold tracking-wide uppercase cursor-pointer"
              >
                {submitting
                  ? tr('PROCESSING...', 'جارٍ المعالجة...', 'ОБРАБОТКА...')
                  : tr('CONFIRM PURCHASE', 'تأكيد الشراء', 'ПОДТВЕРДИТЬ ПОКУПКУ')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="py-2.5 px-4 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] text-xs sm:text-sm font-semibold cursor-pointer"
              >
                {tr('Cancel', 'إلغاء', 'Отмена')}
              </button>
            </div>
          </div>
        )}

        {/* STEP 2B: Insufficient Balance */}
        {step === 'insufficient' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 space-y-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <span>{tr('INSUFFICIENT BALANCE', 'الرصيد غير كافٍ', 'НЕДОСТАТОЧНО СРЕДСТВ')}</span>
              </div>
              <p className="text-xs leading-relaxed">
                {tr(
                  'Your account balance is insufficient to purchase this product. Please visit the BALANCE page to recharge your balance.',
                  'رصيد حسابك غير كافٍ لشراء هذا المنتج. يرجى التوجه إلى صفحة الرصيد (BALANCE) لشحن رصيدك.',
                  'На вашем балансе недостаточно средств для покупки этого товара. Перейдите на страницу БАЛАНС для пополнения.'
                )}
              </p>
            </div>

            <dl className="rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] p-4 space-y-2 text-xs sm:text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Current Balance', 'الرصيد الحالي', 'Текущий баланс')}</dt>
                <dd className="font-mono-tabular font-bold text-[#5F4509]">
                  {formatPoints(currentBalance)} pts
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Required Product Price', 'سعر المنتج المطلوب', 'Необходимая сумма')}</dt>
                <dd className="font-mono-tabular font-bold text-red-700">
                  {formatPoints(requiredPrice)} pts
                </dd>
              </div>
            </dl>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToTopUp();
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-bold tracking-wide uppercase cursor-pointer"
              >
                <Coins className="w-4 h-4 shrink-0" />
                <span>{tr('GO TO BALANCE', 'الانتقال إلى الرصيد (BALANCE)', 'ПЕРЕЙТИ В БАЛАНС')}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-4 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] text-xs sm:text-sm font-semibold cursor-pointer"
              >
                {tr('Close', 'إغلاق', 'Закрыть')}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Purchase Successful */}
        {step === 'success' && purchaseResult && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>{tr('PURCHASE SUCCESSFUL', 'تم الشراء بنجاح', 'ПОКУПКА УСПЕШНА')}</span>
              </div>
              <p className="text-xs leading-relaxed">
                {tr(
                  'Copy your download code below and click DOWNLOAD NOW to open the protected download window, or view it anytime in Purchase History.',
                  'انسخ كود التنزيل أدناه واضغط على تنزيل الآن لفتح نافذة التحميل المحمية، أو اعرضه في أي وقت من سجل المشتريات.',
                  'Скопируйте код загрузки ниже и нажмите СКАЧАТЬ СЕЙЧАС, чтобы открыть окно защищённой загрузки (код также сохранён в истории покупок).'
                )}
              </p>
            </div>

            <dl className="rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] p-4 space-y-2.5 text-xs sm:text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Product Name', 'اسم المنتج', 'Название товара')}</dt>
                <dd className="font-bold text-[#5F4509] text-end">
                  {purchaseResult.productName}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Amount Deducted', 'المبلغ المخصوم', 'Списано')}</dt>
                <dd className="font-mono-tabular font-bold text-red-700">
                  -{formatPoints(purchaseResult.amountDeducted)} pts
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#9A7B2C]">{tr('Remaining Balance', 'الرصيد المتبقي', 'Остаток баланса')}</dt>
                <dd className="font-mono-tabular font-bold text-emerald-700">
                  {formatPoints(purchaseResult.remainingBalance)} pts
                </dd>
              </div>
              <div className="pt-2 border-t border-[#E8DFC8] space-y-2">
                <dt className="text-xs font-semibold text-[#7A5B11]">
                  {tr('Product Download Code', 'كود تنزيل المنتج', 'Код загрузки товара')}
                </dt>
                <dd className="flex items-center justify-between gap-2 bg-white border border-[#DFD2B2] rounded-lg px-3 py-2">
                  <code className="font-mono-tabular text-sm font-bold text-[#5F4509] tracking-wider break-all">
                    {purchaseResult.productCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(purchaseResult.productCode)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer shrink-0"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{tr('COPIED', 'تم النسخ', 'СКОПИРОВАНО')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{tr('COPY CODE', 'نسخ الكود', 'КОПИРОВАТЬ')}</span>
                      </>
                    )}
                  </button>
                </dd>
              </div>
            </dl>

            <div className="space-y-2.5">
              {onOpenDownload ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDownload(file);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{tr('DOWNLOAD NOW', 'تنزيل الآن', 'СКАЧАТЬ СЕЙЧАС')}</span>
                </button>
              ) : (
                getSafeHttpUrl(purchaseResult.downloadUrl) && (
                  <a
                    href={getSafeHttpUrl(purchaseResult.downloadUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-bold tracking-wide uppercase transition-colors"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{tr('DOWNLOAD NOW', 'تنزيل الآن', 'СКАЧАТЬ СЕЙЧАС')}</span>
                    <ExternalLink className="w-4 h-4 shrink-0" />
                  </a>
                )
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] text-xs font-semibold cursor-pointer"
              >
                {tr('Close', 'إغلاق', 'Закрыть')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

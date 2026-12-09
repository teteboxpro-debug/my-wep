import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  ExternalLink,
  History,
  Package,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { AdminManagedUser, Language } from '../types';

interface AdminTopupPackage {
  id: number;
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  is_active: number;
  sort_order: number;
  usage_count: number;
  completed_count: number;
  created_at: string;
}

interface AdminTopupOrder {
  id: number;
  order_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
  package_id: number | null;
  package_code_snapshot: string;
  package_name_snapshot: string;
  stars_amount_snapshot: number;
  credited_balance_snapshot: number;
  payment_url: string | null;
  payment_link_sent_at: string | null;
  payment_status: 'UNPAID' | 'PAID' | 'CANCELLED';
  status: 'PENDING' | 'PAYMENT_LINK_SENT' | 'PAID' | 'CODE_SENT' | 'COMPLETED' | 'CANCELLED';
  recharge_code_status: 'NOT_ISSUED' | 'ISSUED' | 'USED';
  recharge_code: string | null;
  recharge_code_state: string | null;
  paid_confirmed_at: string | null;
  credited_at: string | null;
  created_at: string;
}

interface AdminBalanceTx {
  id: number;
  tx_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
  tx_type: 'TOP-UP CREDIT' | 'PRODUCT PURCHASE' | 'ADMIN ADJUSTMENT';
  amount_added: number;
  amount_deducted: number;
  balance_after: number;
  related_order_id: string | null;
  note: string | null;
  status: string;
  created_at: string;
}

function formatPoints(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

// ============================================================
// 1. TOP-UP PACKAGES MANAGEMENT
// ============================================================
export function AdminTopupPackagesPanel({ lang = 'en' }: { lang?: Language }) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [packages, setPackages] = useState<AdminTopupPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Add package form
  const [name, setName] = useState('');
  const [packageCode, setPackageCode] = useState('');
  const [starsAmount, setStarsAmount] = useState('');
  const [creditedBalance, setCreditedBalance] = useState('');
  const [sortOrder, setSortOrder] = useState('0');

  // Edit / Usage History / Delete modals
  const [editModal, setEditModal] = useState<{
    id: number;
    name: string;
    package_code: string;
    stars_amount: string;
    credited_balance: string;
    sort_order: string;
    is_active: boolean;
  } | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    pkg: AdminTopupPackage;
    orders: AdminTopupOrder[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminTopupPackage | null>(null);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }, []);

  const loadPackages = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ packages: AdminTopupPackage[] }>(
        '/api/admin/balance/packages'
      );
      setPackages(res.packages || []);
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load packages.', 'فشل تحميل الباقات.')
      );
    } finally {
      setLoading(false);
    }
  }, [notify, tr]);

  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

  async function handleAddPackage(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      await apiRequest('/api/admin/balance/packages', {
        method: 'POST',
        body: {
          name: name.trim(),
          package_code: packageCode.trim().toUpperCase(),
          stars_amount: Number(starsAmount),
          credited_balance: Number(creditedBalance),
          sort_order: Number(sortOrder) || 0,
          is_active: 1,
        },
      });
      setName('');
      setPackageCode('');
      setStarsAmount('');
      setCreditedBalance('');
      setSortOrder('0');
      notify('ok', tr('Top-up package created successfully.', 'تم إنشاء باقة الشحن بنجاح.'));
      await loadPackages();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to create package.', 'فشل إنشاء الباقة.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editModal) return;
    setBusy(true);
    setBanner(null);
    try {
      await apiRequest(`/api/admin/balance/packages/${editModal.id}`, {
        method: 'PUT',
        body: {
          name: editModal.name.trim(),
          package_code: editModal.package_code.trim().toUpperCase(),
          stars_amount: Number(editModal.stars_amount),
          credited_balance: Number(editModal.credited_balance),
          sort_order: Number(editModal.sort_order) || 0,
          is_active: editModal.is_active ? 1 : 0,
        },
      });
      setEditModal(null);
      notify(
        'ok',
        tr('Package updated. Historical orders remain intact.', 'تم تحديث الباقة مع بقاء الطلبات السابقة سليمة.')
      );
      await loadPackages();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to update package.', 'فشل تحديث الباقة.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(pkg: AdminTopupPackage) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/balance/packages/${pkg.id}/toggle`, { method: 'PATCH' });
      notify('ok', isAr ? `تم تحديث الباقة "${pkg.name}".` : `Package "${pkg.name}" updated.`);
      await loadPackages();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to toggle package.', 'فشل تغيير حالة الباقة.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenHistory(pkg: AdminTopupPackage) {
    try {
      const res = await apiRequest<{ orders: AdminTopupOrder[] }>(
        `/api/admin/balance/packages/${pkg.id}/history`
      );
      setHistoryModal({ pkg, orders: res.orders || [] });
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load package history.', 'فشل تحميل سجل الباقة.')
      );
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/balance/packages/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      notify(
        'ok',
        isAr ? `تم حذف الباقة "${deleteTarget.name}".` : `Unused package "${deleteTarget.name}" deleted.`
      );
      await loadPackages();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Unable to delete package.', 'تعذر حذف الباقة.')
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2.5">
          <Package className="w-6 h-6 text-[#C69316]" />
          <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
            {tr('TOP-UP PACKAGES MANAGEMENT', 'إدارة باقات الشحن')}
          </h1>
        </div>
        <p className="mt-1 text-xs text-[#9A7B2C]">
          {tr(
            'Manage balance recharge packages. Package identification codes are internal identifiers only and can never credit customer accounts. Editing or deactivating a package preserves all historical orders.',
            'إدارة باقات شحن الرصيد. رموز الباقات هي معرفات داخلية فقط، وتعديل أو تعطيل الباقة يحافظ على جميع الطلبات السابقة.'
          )}
        </p>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Add Package Form */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-bold text-[#7A5B11]">{tr('Add New Package', 'إضافة باقة جديدة')}</h2>
        <form onSubmit={handleAddPackage} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Package Name', 'اسم الباقة')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="PACKAGE 5"
              className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Internal Package ID', 'المعرف الداخلي للباقة')}
            </label>
            <input
              type="text"
              required
              value={packageCode}
              onChange={(e) => setPackageCode(e.target.value.toUpperCase())}
              placeholder="PKG-2000"
              className="w-full px-3 py-2 text-xs sm:text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Telegram Stars', 'نجوم تيليجرام')}
            </label>
            <input
              type="number"
              required
              min={1}
              step={1}
              value={starsAmount}
              onChange={(e) => setStarsAmount(e.target.value)}
              placeholder="2000"
              className="w-full px-3 py-2 text-xs sm:text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Credited Balance', 'الرصيد المضاف')}
            </label>
            <input
              type="number"
              required
              min={0.01}
              step="0.01"
              value={creditedBalance}
              onChange={(e) => setCreditedBalance(e.target.value)}
              placeholder="2250"
              className="w-full px-3 py-2 text-xs sm:text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Sort Order', 'الترتيب')}
            </label>
            <input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-full px-3 py-2 text-xs sm:text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-bold uppercase cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{tr('ADD', 'إضافة')}</span>
          </button>
        </form>
      </section>

      {/* Packages Table */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                <th className="py-3 px-4 text-start font-bold">{tr('Internal Code', 'الرمز الداخلي')}</th>
                <th className="py-3 px-4 text-start font-bold">{tr('Package Name', 'اسم الباقة')}</th>
                <th className="py-3 px-4 text-start font-bold">{tr('Telegram Stars', 'نجوم تيليجرام')}</th>
                <th className="py-3 px-4 text-start font-bold">{tr('Credited Balance', 'الرصيد المضاف')}</th>
                <th className="py-3 px-4 text-start font-bold">{tr('Orders', 'الطلبات')}</th>
                <th className="py-3 px-4 text-start font-bold">{tr('Status', 'الحالة')}</th>
                <th className="py-3 px-4 text-end font-bold">{tr('Actions', 'الإجراءات')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D4]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#9A7B2C]">
                    {tr('Loading packages...', 'جارٍ تحميل الباقات...')}
                  </td>
                </tr>
              ) : (
                packages.map((pkg) => (
                  <tr key={pkg.id} className="hover:bg-[#FCFBF7]/70">
                    <td className="py-3 px-4 font-mono-tabular font-bold text-[#5F4509]">
                      {pkg.package_code}
                    </td>
                    <td className="py-3 px-4 font-bold text-[#7A5B11]">{pkg.name}</td>
                    <td className="py-3 px-4 font-mono-tabular">
                      {pkg.stars_amount} {tr('Stars', 'نجمة')}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-bold text-emerald-700">
                      {formatPoints(pkg.credited_balance)} {tr('pts', 'نقطة')}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs">
                      <button
                        type="button"
                        onClick={() => void handleOpenHistory(pkg)}
                        className="text-[#1D4ED8] hover:underline font-semibold cursor-pointer"
                      >
                        {isAr
                          ? `${pkg.usage_count} طلب (${pkg.completed_count || 0} مكتمل)`
                          : `${pkg.usage_count} orders (${pkg.completed_count || 0} completed)`}
                      </button>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-xs font-bold ${
                          pkg.is_active === 1
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-neutral-100 text-neutral-600'
                        }`}
                      >
                        {pkg.is_active === 1 ? tr('Active', 'نشط') : tr('Inactive', 'غير نشط')}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditModal({
                              id: pkg.id,
                              name: pkg.name,
                              package_code: pkg.package_code,
                              stars_amount: String(pkg.stars_amount),
                              credited_balance: String(pkg.credited_balance),
                              sort_order: String(pkg.sort_order),
                              is_active: pkg.is_active === 1,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{tr('Edit', 'تعديل')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggle(pkg)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold cursor-pointer"
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>
                            {pkg.is_active === 1 ? tr('Deactivate', 'تعطيل') : tr('Activate', 'تفعيل')}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || pkg.usage_count > 0}
                          title={
                            pkg.usage_count > 0
                              ? tr(
                                  'Packages with order history cannot be deleted; deactivate instead.',
                                  'لا يمكن حذف الباقات المرتبطة بطلبات؛ قم بتعطيلها بدلاً من ذلك.'
                                )
                              : tr('Delete unused package', 'حذف باقة غير مستخدمة')
                          }
                          onClick={() => setDeleteTarget(pkg)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{tr('Delete', 'حذف')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Edit Package Modal */}
      {editModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">
                {tr('Edit Top-Up Package', 'تعديل باقة الشحن')}
              </h3>
              <button
                type="button"
                onClick={() => setEditModal(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {tr('Package Name', 'اسم الباقة')}
                </label>
                <input
                  type="text"
                  required
                  value={editModal.name}
                  onChange={(e) =>
                    setEditModal((p) => (p ? { ...p, name: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {tr('Internal Package ID', 'المعرف الداخلي للباقة')}
                </label>
                <input
                  type="text"
                  required
                  value={editModal.package_code}
                  onChange={(e) =>
                    setEditModal((p) =>
                      p ? { ...p, package_code: e.target.value.toUpperCase() } : null
                    )
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {tr('Telegram Stars', 'نجوم تيليجرام')}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={editModal.stars_amount}
                    onChange={(e) =>
                      setEditModal((p) => (p ? { ...p, stars_amount: e.target.value } : null))
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    {tr('Credited Balance', 'الرصيد المضاف')}
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="0.01"
                    value={editModal.credited_balance}
                    onChange={(e) =>
                      setEditModal((p) =>
                        p ? { ...p, credited_balance: e.target.value } : null
                      )
                    }
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editModal.is_active}
                  onChange={(e) =>
                    setEditModal((p) => (p ? { ...p, is_active: e.target.checked } : null))
                  }
                />
                <span>{tr('Active (visible to customers)', 'نشط (يظهر للعملاء)')}</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModal(null)}
                  className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-xs font-semibold cursor-pointer"
                >
                  {tr('Cancel', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  {tr('Save Changes', 'حفظ التغييرات')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Usage History Modal */}
      {historyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-2xl p-6 shadow-xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">
                {tr('Usage History', 'سجل الاستخدام')} — {historyModal.pkg.name} ({historyModal.pkg.package_code})
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {historyModal.orders.length === 0 ? (
              <p className="text-xs text-[#9A7B2C] py-6 text-center">
                {tr('No customer requests have used this package yet.', 'لم تُستخدم هذه الباقة في أي طلب بعد.')}
              </p>
            ) : (
              <div className="overflow-x-auto border border-[#EFE7D4] rounded-lg">
                <table className="w-full text-start text-xs">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                      <th className="py-2 px-3 text-start">{tr('Order ID', 'رقم الطلب')}</th>
                      <th className="py-2 px-3 text-start">{tr('Customer', 'العميل')}</th>
                      <th className="py-2 px-3 text-start">{tr('Snapshot', 'التفاصيل')}</th>
                      <th className="py-2 px-3 text-start">{tr('Status', 'الحالة')}</th>
                      <th className="py-2 px-3 text-start">{tr('Date', 'التاريخ')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {historyModal.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2 px-3 font-mono-tabular font-bold">{o.order_uid}</td>
                        <td className="py-2 px-3">
                          {o.username_snapshot} ({o.user_code_snapshot})
                        </td>
                        <td className="py-2 px-3 font-mono-tabular">
                          {o.stars_amount_snapshot} {tr('Stars', 'نجمة')} &rarr;{' '}
                          {formatPoints(o.credited_balance_snapshot)} {tr('pts', 'نقطة')}
                        </td>
                        <td className="py-2 px-3 font-bold">{o.status}</td>
                        <td className="py-2 px-3 font-mono-tabular">
                          {new Date(o.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-sm p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#7A5B11]">
              {tr('Delete Unused Package?', 'حذف الباقة غير المستخدمة؟')}
            </h3>
            <p className="text-xs text-[#8C6D1F]">
              {tr('Delete', 'حذف')} <strong>{deleteTarget.name}</strong> ({deleteTarget.package_code})?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-xs font-semibold cursor-pointer"
              >
                {tr('Cancel', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
              >
                {tr('Delete', 'حذف')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 2. MANUAL TOP-UP REQUEST MANAGEMENT
// ============================================================
export function AdminTopupRequestsPanel({ lang = 'en' }: { lang?: Language }) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [orders, setOrders] = useState<AdminTopupOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<AdminTopupOrder | null>(null);
  const [paymentUrlInput, setPaymentUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }, []);

  async function copyCode(code: string, key: string) {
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
    setCopiedCodeKey(key);
    window.setTimeout(() => {
      setCopiedCodeKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ orders: AdminTopupOrder[] }>('/api/admin/balance/orders');
      const list = res.orders || [];
      setOrders(list);
      setSelectedOrder((prev) =>
        prev ? list.find((item) => item.id === prev.id) || null : null
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load top-up requests.', 'فشل تحميل طلبات الشحن.')
      );
    } finally {
      setLoading(false);
    }
  }, [notify, tr]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  function openOrderManager(ord: AdminTopupOrder) {
    setSelectedOrder(ord);
    setPaymentUrlInput(ord.payment_url || '');
    setBanner(null);
  }

  async function handleSaveAndSendPaymentLink(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrder) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ order: AdminTopupOrder }>(
        `/api/admin/balance/orders/${selectedOrder.id}/payment-link`,
        {
          method: 'PUT',
          body: { payment_url: paymentUrlInput.trim() },
        }
      );
      setSelectedOrder(res.order);
      notify(
        'ok',
        isAr
          ? `تم حفظ رابط الدفع وإرساله إلى ${res.order.username_snapshot} للطلب ${res.order.order_uid}.`
          : `Payment link saved and sent to ${res.order.username_snapshot} for order ${res.order.order_uid}.`
      );
      await loadOrders();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to save payment link.', 'فشل حفظ رابط الدفع.')
      );
    } finally {
      setBusy(false);
    }
  }

  const filteredOrders = orders.filter((ord) => {
    if (statusFilter !== 'ALL' && ord.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      ord.order_uid.toLowerCase().includes(q) ||
      ord.username_snapshot.toLowerCase().includes(q) ||
      ord.user_code_snapshot.toLowerCase().includes(q) ||
      (ord.recharge_code || '').toLowerCase().includes(q)
    );
  });

  const statusLabels: Record<string, string> = {
    ALL: tr('ALL', 'الكل'),
    PENDING: tr('PENDING', 'معلق'),
    PAYMENT_LINK_SENT: tr('PAYMENT_LINK_SENT', 'تم إرسال الرابط'),
    PAID: tr('PAID', 'مدفوع'),
    COMPLETED: tr('COMPLETED', 'مكتمل'),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <Coins className="w-6 h-6 text-[#C69316]" />
            <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
              {tr('MANUAL TOP-UP REQUEST MANAGEMENT', 'إدارة طلبات شحن الرصيد اليدوية')}
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#9A7B2C]">
            {tr(
              "Copy each order's website-generated package code into your Telegram payment bot, create the Telegram Stars payment link, and send the link to the customer.",
              'انسخ رمز الباقة المنشأ للطلب إلى بوت الدفع في تيليجرام لإنشاء رابط دفع النجوم، ثم أرسله للعميل.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{tr('Refresh', 'تحديث')}</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['ALL', 'PENDING', 'PAYMENT_LINK_SENT', 'PAID', 'COMPLETED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-white border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0]'
              }`}
            >
              {statusLabels[st] || st}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('Search order, customer, code...', 'بحث برقم الطلب، العميل، الرمز...')}
            className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
          />
        </div>
      </div>

      {/* Orders Table */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Order ID', 'رقم الطلب')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Customer', 'العميل')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Package', 'الباقة')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Stars / Credit', 'النجوم / الرصيد')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Payment', 'الدفع')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Recharge Code', 'رمز الشحن')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Status', 'الحالة')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Date', 'التاريخ')}</th>
                <th className="py-3 px-3 text-end font-bold">{tr('Manage', 'إدارة')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D4]">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[#9A7B2C]">
                    {tr('Loading top-up requests...', 'جارٍ تحميل طلبات الشحن...')}
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[#9A7B2C]">
                    {tr('No top-up requests found.', 'لا توجد طلبات شحن.')}
                  </td>
                </tr>
              ) : (
                filteredOrders.map((ord) => (
                  <tr
                    key={ord.id}
                    className={`hover:bg-[#FCFBF7] ${
                      selectedOrder?.id === ord.id ? 'bg-[#FCFBF7]' : ''
                    }`}
                  >
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                      {ord.order_uid}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-bold text-[#7A5B11]">{ord.username_snapshot}</div>
                      <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                        ID: {ord.user_code_snapshot}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-semibold">{ord.package_name_snapshot}</div>
                      <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                        {ord.package_code_snapshot}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                      <div>
                        {ord.stars_amount_snapshot} {tr('Stars', 'نجمة')}
                      </div>
                      <div className="font-bold text-emerald-700">
                        +{formatPoints(ord.credited_balance_snapshot)} {tr('pts', 'نقطة')}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${
                          ord.payment_status === 'PAID'
                            ? 'bg-emerald-100 text-emerald-800'
                            : ord.payment_status === 'CANCELLED'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {ord.payment_status}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                      {ord.recharge_code ? (
                        <div className="flex items-center gap-2">
                          <div>
                            <div className="font-bold text-[#5F4509]">{ord.recharge_code}</div>
                            <div className="text-[11px] text-[#9A7B2C]">
                              {ord.recharge_code_status}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void copyCode(ord.recharge_code!, `tbl-code-${ord.id}`)
                            }
                            title={tr('Copy package code', 'نسخ رمز الباقة')}
                            className="p-1.5 rounded-md border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] cursor-pointer"
                          >
                            {copiedCodeKey === `tbl-code-${ord.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[#9A7B2C]">{ord.recharge_code_status}</span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-bold bg-blue-50 text-blue-900 border border-blue-200">
                        {ord.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono-tabular text-[11px] text-[#9A7B2C] whitespace-nowrap">
                      {new Date(ord.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-end whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openOrderManager(ord)}
                        className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                      >
                        {tr('Open', 'فتح')}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manage Order Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-2xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-[#EFE7D4] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#7A5B11]">
                  {tr('Manage Order', 'إدارة الطلب')} {selectedOrder.order_uid}
                </h3>
                <p className="text-xs text-[#9A7B2C]">
                  {selectedOrder.username_snapshot} (ID: {selectedOrder.user_code_snapshot}) &middot;{' '}
                  {selectedOrder.package_name_snapshot} &middot; {selectedOrder.stars_amount_snapshot}{' '}
                  {tr('Stars', 'نجمة')} &rarr; +{formatPoints(selectedOrder.credited_balance_snapshot)}{' '}
                  {tr('Stars', 'نجمة')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Order Snapshot Fields */}
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4 text-xs">
              <div>
                <dt className="text-[#9A7B2C]">{tr('Associated Order ID', 'رقم الطلب المرتبط')}</dt>
                <dd className="font-mono-tabular font-bold text-[#5F4509]">
                  {selectedOrder.order_uid}
                </dd>
              </div>
              <div>
                <dt className="text-[#9A7B2C]">{tr('Customer ID', 'معرف العميل')}</dt>
                <dd className="font-mono-tabular font-bold text-[#5F4509]">
                  {selectedOrder.user_code_snapshot}
                </dd>
              </div>
              <div>
                <dt className="text-[#9A7B2C]">{tr('Package', 'الباقة')}</dt>
                <dd className="font-bold text-[#7A5B11]">
                  {selectedOrder.package_name_snapshot}
                </dd>
              </div>
              <div>
                <dt className="text-[#9A7B2C]">{tr('Credited Balance', 'الرصيد المضاف')}</dt>
                <dd className="font-mono-tabular font-bold text-emerald-700">
                  {formatPoints(selectedOrder.credited_balance_snapshot)} {tr('Stars', 'نجمة')}
                </dd>
              </div>
              <div>
                <dt className="text-[#9A7B2C]">{tr('Payment Status', 'حالة الدفع')}</dt>
                <dd className="font-bold text-[#5F4509]">{selectedOrder.payment_status}</dd>
              </div>
              <div>
                <dt className="text-[#9A7B2C]">{tr('Order Status', 'حالة الطلب')}</dt>
                <dd className="font-bold text-[#5F4509]">{selectedOrder.status}</dd>
              </div>
            </dl>

            {/* Step 1: Website-Generated Package Code */}
            <div className="border-2 border-[#D4AF37]/70 bg-[#FCFBF7] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#7A5B11]">
                  {tr('Website-Generated Package Code (Admin Only)', 'رمز الباقة المنشأ (للمدير فقط)')}
                </h4>
                <span className="px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                  {selectedOrder.recharge_code_status}
                </span>
              </div>
              <p className="text-xs text-[#8C6D1F]">
                {tr(
                  'Copy this exact code and paste it into your Telegram payment bot when generating the Telegram Stars payment link. This code is hidden from the customer until the bot delivers it after successful payment.',
                  'انسخ هذا الرمز والصقه في بوت الدفع عند إنشاء رابط الدفع بنجوم تيليجرام.'
                )}
              </p>
              {selectedOrder.recharge_code ? (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#DFD2B2] rounded-lg px-4 py-3">
                  <code className="font-mono-tabular text-base sm:text-lg font-bold text-[#5F4509] tracking-widest">
                    {selectedOrder.recharge_code}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      void copyCode(selectedOrder.recharge_code!, `modal-code-${selectedOrder.id}`)
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer shrink-0"
                  >
                    {copiedCodeKey === `modal-code-${selectedOrder.id}` ? (
                      <>
                        <Check className="w-4 h-4" />
                        <span>{tr('COPIED', 'تم النسخ')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>{tr('COPY CODE', 'نسخ الرمز')}</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-[#9A7B2C]">
                  {tr('Legacy order created prior to automatic code generation.', 'طلب قديم تم إنشاؤه قبل التوليد التلقائي للرمز.')}
                </p>
              )}
            </div>

            {/* Step 2: Telegram Stars Payment Link */}
            <form
              onSubmit={handleSaveAndSendPaymentLink}
              className="border border-[#E8DFC8] rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#7A5B11]">
                  {tr('Telegram Stars Payment Link', 'رابط الدفع بنجوم تيليجرام')}
                </h4>
                {selectedOrder.payment_url && (
                  <a
                    href={selectedOrder.payment_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] hover:underline"
                  >
                    <span>{tr('Open Link', 'فتح الرابط')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <p className="text-xs text-[#9A7B2C]">
                {tr(
                  'Paste the Telegram Stars payment link generated by your bot for this order, then click SAVE AND SEND PAYMENT LINK.',
                  'الصق رابط الدفع بنجوم تيليجرام الذي أنشأه البوت لهذا الطلب ثم اضغط حفظ وإرسال.'
                )}
              </p>
              <input
                type="url"
                required
                disabled={
                  selectedOrder.status === 'COMPLETED' || selectedOrder.status === 'CANCELLED'
                }
                value={paymentUrlInput}
                onChange={(e) => setPaymentUrlInput(e.target.value)}
                placeholder="https://t.me/$unique_invoice_link"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg"
              />
              <button
                type="submit"
                disabled={
                  busy ||
                  selectedOrder.status === 'COMPLETED' ||
                  selectedOrder.status === 'CANCELLED'
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-bold uppercase cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{tr('SAVE AND SEND PAYMENT LINK', 'حفظ وإرسال رابط الدفع')}</span>
              </button>
            </form>

            {selectedOrder.status === 'COMPLETED' && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {isAr
                    ? `اكتمل الطلب — قام العميل باستخدام الرمز وحصل على +${formatPoints(
                        selectedOrder.credited_balance_snapshot
                      )} نجمة.`
                    : `Order completed — customer redeemed code and received +${formatPoints(
                        selectedOrder.credited_balance_snapshot
                      )} Stars.`}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 3. BALANCE TRANSACTION HISTORY (+ AUDITED ADMIN ADJUSTMENT)
// ============================================================
export function AdminBalanceHistoryPanel({
  users,
  lang = 'en',
}: {
  users: AdminManagedUser[];
  lang?: Language;
}) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [transactions, setTransactions] = useState<AdminBalanceTx[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Audited Admin Adjustment form
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjUserId, setAdjUserId] = useState('');
  const [adjDirection, setAdjDirection] = useState<'add' | 'deduct'>('add');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ transactions: AdminBalanceTx[] }>(
        '/api/admin/balance/transactions'
      );
      setTransactions(res.transactions || []);
    } catch (err) {
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Failed to load transactions.', 'فشل تحميل سجل المعاملات.'),
      });
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions]);

  async function handleAdminAdjust(e: React.FormEvent) {
    e.preventDefault();
    setAdjBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; newBalance: number }>(
        '/api/admin/balance/adjust',
        {
          method: 'POST',
          body: {
            userId: Number(adjUserId),
            direction: adjDirection,
            amount: Number(adjAmount),
            note: adjNote.trim(),
          },
        }
      );
      setShowAdjust(false);
      setAdjAmount('');
      setAdjNote('');
      setBanner({
        type: 'ok',
        text: isAr
          ? `تم حفظ التعديل الإداري. رصيد العميل الجديد: ${formatPoints(res.newBalance)} نقطة.`
          : `Audited ADMIN ADJUSTMENT saved. Customer new balance: ${formatPoints(
              res.newBalance
            )} pts.`,
      });
      await loadTransactions();
    } catch (err) {
      setBanner({
        type: 'err',
        text:
          err instanceof Error ? err.message : tr('Failed to adjust balance.', 'فشل تعديل الرصيد.'),
      });
    } finally {
      setAdjBusy(false);
    }
  }

  const filtered = transactions.filter((tx) => {
    if (typeFilter !== 'ALL' && tx.tx_type !== typeFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      tx.tx_uid.toLowerCase().includes(q) ||
      tx.username_snapshot.toLowerCase().includes(q) ||
      tx.user_code_snapshot.toLowerCase().includes(q) ||
      (tx.related_order_id || '').toLowerCase().includes(q)
    );
  });

  const typeLabels: Record<string, string> = {
    ALL: tr('ALL', 'الكل'),
    'TOP-UP CREDIT': tr('TOP-UP CREDIT', 'شحن رصيد'),
    'PRODUCT PURCHASE': tr('PRODUCT PURCHASE', 'شراء منتج'),
    'ADMIN ADJUSTMENT': tr('ADMIN ADJUSTMENT', 'تعديل إداري'),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <History className="w-6 h-6 text-[#C69316]" />
            <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
              {tr('BALANCE TRANSACTION HISTORY', 'سجل عمليات الرصيد')}
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#9A7B2C]">
            {tr(
              'Complete immutable audit ledger of every TOP-UP CREDIT, PRODUCT PURCHASE, and ADMIN ADJUSTMENT.',
              'سجل تدقيق كامل لجميع عمليات شحن الرصيد، شراء المنتجات، والتعديلات الإدارية.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => setShowAdjust((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{tr('Admin Adjustment', 'تعديل إداري')}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadTransactions()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E8DFC8] bg-white text-[#7A5B11] text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showAdjust && (
        <form
          onSubmit={handleAdminAdjust}
          className="bg-white border border-[#E8DFC8] rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Customer', 'العميل')}
            </label>
            <select
              required
              value={adjUserId}
              onChange={(e) => setAdjUserId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
            >
              <option value="">{tr('Select customer...', 'اختر عميلاً...')}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username} (ID: {u.user_code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Action', 'الإجراء')}
            </label>
            <select
              value={adjDirection}
              onChange={(e) => setAdjDirection(e.target.value as 'add' | 'deduct')}
              className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
            >
              <option value="add">{tr('Add Balance (+)', 'إضافة رصيد (+)')}</option>
              <option value="deduct">{tr('Deduct Balance (-)', 'خصم رصيد (-)')}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Amount', 'المبلغ')}
            </label>
            <input
              type="number"
              required
              min={0.01}
              step="0.01"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              placeholder="50"
              className="w-full px-3 py-2 text-xs font-mono-tabular border border-[#DFD2B2] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
              {tr('Reason / Note', 'السبب / ملاحظة')}
            </label>
            <input
              type="text"
              required
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder={tr('Support credit / correction', 'إضافة دعم / تصحيح')}
              className="w-full px-3 py-2 text-xs border border-[#DFD2B2] rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={adjBusy}
            className="py-2 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-bold uppercase cursor-pointer"
          >
            {adjBusy ? tr('Saving...', 'جارٍ الحفظ...') : tr('Record Adjustment', 'تسجيل التعديل')}
          </button>
        </form>
      )}

      {/* Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['ALL', 'TOP-UP CREDIT', 'PRODUCT PURCHASE', 'ADMIN ADJUSTMENT'].map((tp) => (
            <button
              key={tp}
              type="button"
              onClick={() => setTypeFilter(tp)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                typeFilter === tp
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-white border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0]'
              }`}
            >
              {typeLabels[tp] || tp}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('Search tx, customer, order...', 'بحث بالعملية، العميل، الطلب...')}
            className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
          />
        </div>
      </div>

      {/* Transactions Table */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Transaction ID', 'رقم العملية')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Customer', 'العميل')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Type', 'النوع')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Added', 'مضاف')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Deducted', 'مخصوم')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Balance After', 'الرصيد بعد')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Related Order', 'الطلب المرتبط')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Status', 'الحالة')}</th>
                <th className="py-3 px-3 text-start font-bold whitespace-nowrap">{tr('Date', 'التاريخ')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D4]">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[#9A7B2C]">
                    {tr('Loading transaction history...', 'جارٍ تحميل سجل المعاملات...')}
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[#9A7B2C]">
                    {tr('No balance transactions recorded yet.', 'لا توجد معاملات رصيد مسجلة حتى الآن.')}
                  </td>
                </tr>
              ) : (
                filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#FCFBF7]/70">
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                      {tx.tx_uid}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-bold text-[#7A5B11]">{tx.username_snapshot}</div>
                      <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                        ID: {tx.user_code_snapshot}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${
                          tx.tx_type === 'TOP-UP CREDIT'
                            ? 'bg-emerald-100 text-emerald-800'
                            : tx.tx_type === 'PRODUCT PURCHASE'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {typeLabels[tx.tx_type] || tx.tx_type}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                      {tx.amount_added > 0 ? `+${formatPoints(tx.amount_added)}` : '—'}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular font-bold text-red-700 whitespace-nowrap">
                      {tx.amount_deducted > 0 ? `-${formatPoints(tx.amount_deducted)}` : '—'}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11] whitespace-nowrap">
                      {formatPoints(tx.balance_after)} {tr('pts', 'نقطة')}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular text-xs whitespace-nowrap">
                      {tx.related_order_id || '—'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-800">
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono-tabular text-[11px] text-[#9A7B2C] whitespace-nowrap">
                      {new Date(tx.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

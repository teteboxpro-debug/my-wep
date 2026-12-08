import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Pencil,
  Plus,
  Power,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import {
  AdminGetFreeRewardsTabs,
  type RewardsAdminSubTab,
} from './AdminGetFreeRewardsTabs';

interface GetFreeSettings {
  id: number;
  access_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  updated_at: string;
}

interface GetFreeVideoCode {
  id: number;
  code: string;
  video_url: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export function AdminGetFreePanel() {
  const [subTab, setSubTab] = useState<'access_codes' | RewardsAdminSubTab>('access_codes');
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [addingCode, setAddingCode] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Section A: General Settings
  const [accessCode, setAccessCode] = useState('00000');
  const [telegramChannelUrl, setTelegramChannelUrl] = useState('');
  const [freeStorageUrl, setFreeStorageUrl] = useState('');

  // Section B: Video Codes
  const [videoCodes, setVideoCodes] = useState<GetFreeVideoCode[]>([]);
  const [newCode, setNewCode] = useState('');
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Edit & Delete Modals
  const [editModal, setEditModal] = useState<{
    id: number;
    code: string;
    video_url: string;
    is_active: boolean;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GetFreeVideoCode | null>(null);

  function notify(type: 'ok' | 'err', text: string) {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, codesRes] = await Promise.all([
        apiRequest<{ settings: GetFreeSettings }>('/api/admin/get-free/settings'),
        apiRequest<{ codes: GetFreeVideoCode[] }>('/api/admin/get-free/video-codes'),
      ]);
      setAccessCode(settingsRes.settings.access_code || '00000');
      setTelegramChannelUrl(settingsRes.settings.telegram_channel_url || '');
      setFreeStorageUrl(settingsRes.settings.free_storage_url || '');
      setVideoCodes(codesRes.codes || []);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load GET FREE configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; settings: GetFreeSettings }>(
        '/api/admin/get-free/settings',
        {
          method: 'PUT',
          body: {
            access_code: accessCode.trim(),
            telegram_channel_url: telegramChannelUrl.trim(),
            free_storage_url: freeStorageUrl.trim(),
          },
        }
      );
      setAccessCode(res.settings.access_code);
      setTelegramChannelUrl(res.settings.telegram_channel_url);
      setFreeStorageUrl(res.settings.free_storage_url);
      notify('ok', 'GET FREE general settings saved successfully.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save GET FREE settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleAddVideoCode(e: React.FormEvent) {
    e.preventDefault();
    setAddingCode(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        '/api/admin/get-free/video-codes',
        {
          method: 'POST',
          body: {
            code: newCode.trim(),
            video_url: newVideoUrl.trim(),
            is_active: 1,
          },
        }
      );
      setVideoCodes((prev) => [res.videoCode, ...prev]);
      setNewCode('');
      setNewVideoUrl('');
      notify('ok', `Video code "${res.videoCode.code}" added.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to add video code.');
    } finally {
      setAddingCode(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editModal) return;
    setSavingEdit(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        `/api/admin/get-free/video-codes/${editModal.id}`,
        {
          method: 'PUT',
          body: {
            code: editModal.code.trim(),
            video_url: editModal.video_url.trim(),
            is_active: editModal.is_active ? 1 : 0,
          },
        }
      );
      setVideoCodes((prev) =>
        prev.map((item) => (item.id === res.videoCode.id ? res.videoCode : item))
      );
      setEditModal(null);
      notify('ok', `Video code "${res.videoCode.code}" updated.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update video code.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleCode(item: GetFreeVideoCode) {
    setBusyId(item.id);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        `/api/admin/get-free/video-codes/${item.id}/toggle`,
        { method: 'PATCH' }
      );
      setVideoCodes((prev) =>
        prev.map((row) => (row.id === res.videoCode.id ? res.videoCode : row))
      );
      notify(
        'ok',
        `Video code "${res.videoCode.code}" is now ${
          res.videoCode.is_active === 1 ? 'Active' : 'Inactive'
        }.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to toggle status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setBanner(null);
    try {
      await apiRequest(`/api/admin/get-free/video-codes/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setVideoCodes((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      notify('ok', `Video code "${deleteTarget.code}" deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to delete video code.');
    } finally {
      setBusyId(null);
    }
  }

  const filteredCodes = videoCodes.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.code.toLowerCase().includes(q) || item.video_url.toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-8 text-center text-sm text-[#9A7B2C]">
        Loading GET FREE MANAGEMENT...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-6 h-6 text-[#C69316]" />
          <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
            GET FREE MANAGEMENT
          </h1>
        </div>
        <p className="mt-1 text-xs text-[#9A7B2C]">
          Manage the independent GET FREE access code, Telegram channel link, Free Storage Cloud URL, and unlimited unique Free Video download codes.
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
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* GET FREE MANAGEMENT Sub-Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E8DFC8] pb-3">
        {(
          [
            { id: 'access_codes', label: 'Access Code & Video Codes' },
            { id: 'store', label: 'Points Store Management' },
            { id: 'ads', label: 'Advertisement Management' },
            { id: 'users', label: 'User & Points Management' },
            { id: 'referrals', label: 'Referral Management' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              subTab === tab.id
                ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                : 'bg-white text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FCFBF7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab !== 'access_codes' && (
        <AdminGetFreeRewardsTabs activeTab={subTab} notify={notify} />
      )}

      {subTab === 'access_codes' && (
        <>
          {/* A. General Settings */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5 max-w-3xl">
        <div className="border-b border-[#EFE7D4] pb-3">
          <h2 className="text-base font-bold text-[#7A5B11]">General Settings</h2>
          <p className="text-xs text-[#9A7B2C] mt-0.5">
            Configure the general access code required to unlock the GET FREE page and the public links shown to visitors.
          </p>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <label
              htmlFor="gf-general-access-code"
              className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
            >
              General Access Code (default: 00000)
            </label>
            <input
              id="gf-general-access-code"
              type="text"
              required
              maxLength={64}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              placeholder="00000"
              className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div>
            <label
              htmlFor="gf-telegram-url"
              className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
            >
              Telegram Channel URL
            </label>
            <input
              id="gf-telegram-url"
              type="url"
              value={telegramChannelUrl}
              onChange={(e) => setTelegramChannelUrl(e.target.value)}
              placeholder="https://t.me/your_channel"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div>
            <label
              htmlFor="gf-storage-url"
              className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
            >
              Free Storage Cloud URL
            </label>
            <input
              id="gf-storage-url"
              type="url"
              value={freeStorageUrl}
              onChange={(e) => setFreeStorageUrl(e.target.value)}
              placeholder="https://mega.nz/folder/... or https://drive.google.com/..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{savingSettings ? 'SAVING...' : 'SAVE SETTINGS'}</span>
          </button>
        </form>
      </section>

      {/* B. VIDEO CODES */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3">
          <div>
            <h2 className="text-base font-bold text-[#7A5B11]">VIDEO CODES</h2>
            <p className="text-xs text-[#9A7B2C] mt-0.5">
              Add unlimited unique video codes (e.g. 0200, 0300, 0400) mapped to exact video download URLs.
            </p>
          </div>
          <div className="text-xs font-semibold text-[#7A5B11] bg-[#FCFBF7] border border-[#E8DFC8] px-3 py-1.5 rounded-lg self-start sm:self-auto">
            Total Codes: <span className="font-mono-tabular font-bold">{videoCodes.length}</span>
          </div>
        </div>

        {/* Add Video Code Form */}
        <form
          onSubmit={handleAddVideoCode}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4"
        >
          <div className="md:col-span-3">
            <label
              htmlFor="gf-new-video-code"
              className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
            >
              Video Code
            </label>
            <input
              id="gf-new-video-code"
              type="text"
              required
              maxLength={64}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="e.g. 0200"
              className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div className="md:col-span-7">
            <label
              htmlFor="gf-new-video-url"
              className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
            >
              Video URL
            </label>
            <input
              id="gf-new-video-url"
              type="url"
              required
              value={newVideoUrl}
              onChange={(e) => setNewVideoUrl(e.target.value)}
              placeholder="https://example.com/video-download-link"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={addingCode}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{addingCode ? 'ADDING...' : 'ADD'}</span>
            </button>
          </div>
        </form>

        {/* Search Filter */}
        {videoCodes.length > 0 && (
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search video code or URL..."
              className="w-full ps-9 pe-3.5 py-2 text-xs sm:text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                <th className="py-3 px-4 font-bold whitespace-nowrap">Video Code</th>
                <th className="py-3 px-4 font-bold">Video URL</th>
                <th className="py-3 px-4 font-bold whitespace-nowrap">Status</th>
                <th className="py-3 px-4 font-bold whitespace-nowrap text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D4]">
              {filteredCodes.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-[#9A7B2C] text-xs sm:text-sm">
                    {videoCodes.length === 0
                      ? 'No video codes added yet. Add your first code above.'
                      : 'No matching video codes found.'}
                  </td>
                </tr>
              ) : (
                filteredCodes.map((item) => {
                  const isActive = item.is_active === 1;
                  const rowBusy = busyId === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-[#FCFBF7]/70">
                      <td className="py-3 px-4 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                        {item.code}
                      </td>
                      <td className="py-3 px-4 max-w-xs sm:max-w-md">
                        <a
                          href={item.video_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[#1D4ED8] hover:underline break-all"
                        >
                          <span className="truncate max-w-[240px] sm:max-w-[360px]">
                            {item.video_url}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold ${
                            isActive
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-neutral-100 text-neutral-600 border border-neutral-200'
                          }`}
                        >
                          {isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() =>
                              setEditModal({
                                id: item.id,
                                code: item.code,
                                video_url: item.video_url,
                                is_active: isActive,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>EDIT</span>
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleToggleCode(item)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                              isActive
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{isActive ? 'Deactivate' : 'Activate'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => setDeleteTarget(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>DELETE</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
        </>
      )}

      {/* Edit Video Code Modal */}
      {editModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">Edit Video Code</h3>
              <button
                type="button"
                onClick={() => setEditModal(null)}
                aria-label="Close"
                className="p-1 text-[#8C6D1F] hover:bg-[#FAF7F0] rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  Video Code
                </label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={editModal.code}
                  onChange={(e) =>
                    setEditModal((prev) => (prev ? { ...prev, code: e.target.value } : null))
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  Video URL
                </label>
                <input
                  type="url"
                  required
                  value={editModal.video_url}
                  onChange={(e) =>
                    setEditModal((prev) =>
                      prev ? { ...prev, video_url: e.target.value } : null
                    )
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editModal.is_active}
                  onChange={(e) =>
                    setEditModal((prev) =>
                      prev ? { ...prev, is_active: e.target.checked } : null
                    )
                  }
                  className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span>Active (visitors can unlock and download this code)</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModal(null)}
                  className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] text-xs font-semibold hover:bg-[#FAF7F0] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-sm p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#7A5B11]">Delete Video Code?</h3>
            <p className="text-xs text-[#8C6D1F] leading-relaxed">
              Are you sure you want to permanently delete video code{' '}
              <span className="font-mono-tabular font-bold text-[#5F4509]">
                {deleteTarget.code}
              </span>
              ? Visitors will no longer be able to use this code.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] text-xs font-semibold hover:bg-[#FAF7F0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {busyId === deleteTarget.id ? 'Deleting...' : 'DELETE'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

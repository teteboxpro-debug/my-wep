import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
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
  support_contact_url: string;
  request_access_enabled: number;
  entry_get_code_enabled?: number;
  entry_get_code_url?: string;
  updated_at: string;
}

interface FreeStoreActivationCode {
  id: number;
  code: string;
  is_active: number;
  single_use: number;
  used_count: number;
  used_at: string | null;
  used_by_free_user_id: number | null;
  used_by_user_code?: string | null;
  used_by_username?: string | null;
  expires_at: string | null;
  note: string;
  created_at: string;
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

interface CloudStorageButtonAdmin {
  slot: number;
  label: string;
  url: string;
  is_enabled: number;
  updated_at?: string;
}

const DEFAULT_CLOUD_BUTTONS: CloudStorageButtonAdmin[] = [1, 2, 3, 4, 5].map((slot) => ({
  slot,
  label: `Cloud Storage ${slot}`,
  url: '',
  is_enabled: 0,
}));

export function AdminGetFreePanel() {
  const [subTab, setSubTab] = useState<
    'access_codes' | 'fs_activation_codes' | 'cloud_storage' | RewardsAdminSubTab
  >('access_codes');
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingCloudButtons, setSavingCloudButtons] = useState(false);
  const [addingCode, setAddingCode] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Section A: General Settings
  const [accessCode, setAccessCode] = useState('00000');
  const [telegramChannelUrl, setTelegramChannelUrl] = useState('');
  const [freeStorageUrl, setFreeStorageUrl] = useState('');
  const [supportContactUrl, setSupportContactUrl] = useState('');
  const [requestAccessEnabled, setRequestAccessEnabled] = useState(true);
  const [entryGetCodeEnabled, setEntryGetCodeEnabled] = useState(false);
  const [entryGetCodeUrl, setEntryGetCodeUrl] = useState('');

  // Section A1: FREE STORE Registration Activation Codes (Admin-Created Only)
  const [activationCodes, setActivationCodes] = useState<FreeStoreActivationCode[]>([]);
  const [newActCode, setNewActCode] = useState('');
  const [newActSingleUse, setNewActSingleUse] = useState(true);
  const [newActExpiresAt, setNewActExpiresAt] = useState('');
  const [newActNote, setNewActNote] = useState('');
  const [addingActCode, setAddingActCode] = useState(false);
  const [busyActId, setBusyActId] = useState<number | null>(null);

  // Section A2: 5 Cloud Storage Buttons
  const [cloudButtons, setCloudButtons] =
    useState<CloudStorageButtonAdmin[]>(DEFAULT_CLOUD_BUTTONS);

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
      const [settingsRes, codesRes, cloudRes, actRes] = await Promise.all([
        apiRequest<{ settings: GetFreeSettings }>('/api/admin/get-free/settings'),
        apiRequest<{ codes: GetFreeVideoCode[] }>('/api/admin/get-free/video-codes'),
        apiRequest<{ buttons: CloudStorageButtonAdmin[] }>('/api/admin/get-free/cloud-buttons'),
        apiRequest<{ ok: boolean; codes: FreeStoreActivationCode[] }>(
          '/api/admin/get-free/rewards/activation-codes'
        ),
      ]);
      setAccessCode(settingsRes.settings.access_code || '00000');
      setTelegramChannelUrl(settingsRes.settings.telegram_channel_url || '');
      setFreeStorageUrl(settingsRes.settings.free_storage_url || '');
      setSupportContactUrl(settingsRes.settings.support_contact_url || '');
      setRequestAccessEnabled(settingsRes.settings.request_access_enabled !== 0);
      setEntryGetCodeEnabled(settingsRes.settings.entry_get_code_enabled === 1);
      setEntryGetCodeUrl(settingsRes.settings.entry_get_code_url || '');
      setVideoCodes(codesRes.codes || []);
      setActivationCodes(actRes.codes || []);
      if (Array.isArray(cloudRes.buttons) && cloudRes.buttons.length === 5) {
        setCloudButtons(cloudRes.buttons);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load FREE STORE configuration.');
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
            support_contact_url: supportContactUrl.trim(),
            request_access_enabled: requestAccessEnabled ? 1 : 0,
            entry_get_code_enabled: entryGetCodeEnabled ? 1 : 0,
            entry_get_code_url: entryGetCodeUrl.trim(),
          },
        }
      );
      setAccessCode(res.settings.access_code);
      setTelegramChannelUrl(res.settings.telegram_channel_url);
      setFreeStorageUrl(res.settings.free_storage_url);
      setSupportContactUrl(res.settings.support_contact_url || '');
      setRequestAccessEnabled(res.settings.request_access_enabled === 1);
      setEntryGetCodeEnabled(res.settings.entry_get_code_enabled === 1);
      setEntryGetCodeUrl(res.settings.entry_get_code_url || '');
      notify('ok', 'FREE STORE settings saved successfully.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save FREE STORE settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateActivationCode(e: React.FormEvent) {
    e.preventDefault();
    setAddingActCode(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; code: FreeStoreActivationCode }>(
        '/api/admin/get-free/rewards/activation-codes',
        {
          method: 'POST',
          body: {
            code: newActCode.trim(),
            single_use: newActSingleUse ? 1 : 0,
            is_active: 1,
            expires_at: newActExpiresAt.trim() || null,
            note: newActNote.trim(),
          },
        }
      );
      setActivationCodes((prev) => [res.code, ...prev]);
      setNewActCode('');
      setNewActExpiresAt('');
      setNewActNote('');
      notify('ok', `FREE STORE activation code "${res.code.code}" created.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create activation code.');
    } finally {
      setAddingActCode(false);
    }
  }

  async function handleToggleActivationCode(item: FreeStoreActivationCode) {
    setBusyActId(item.id);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; code: FreeStoreActivationCode }>(
        `/api/admin/get-free/rewards/activation-codes/${item.id}/toggle`,
        { method: 'PATCH' }
      );
      setActivationCodes((prev) =>
        prev.map((row) => (row.id === res.code.id ? res.code : row))
      );
      notify(
        'ok',
        `Activation code "${res.code.code}" is now ${
          res.code.is_active === 1 ? 'Enabled' : 'Disabled'
        }.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update activation code.');
    } finally {
      setBusyActId(null);
    }
  }

  async function handleDeleteActivationCode(item: FreeStoreActivationCode) {
    setBusyActId(item.id);
    setBanner(null);
    try {
      await apiRequest(`/api/admin/get-free/rewards/activation-codes/${item.id}`, {
        method: 'DELETE',
      });
      setActivationCodes((prev) => prev.filter((row) => row.id !== item.id));
      notify('ok', `Activation code "${item.code}" deleted.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to delete activation code.');
    } finally {
      setBusyActId(null);
    }
  }

  async function handleSaveCloudButtons(e: React.FormEvent) {
    e.preventDefault();
    setSavingCloudButtons(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; buttons: CloudStorageButtonAdmin[] }>(
        '/api/admin/get-free/cloud-buttons',
        {
          method: 'PUT',
          body: {
            buttons: cloudButtons.map((btn) => ({
              slot: btn.slot,
              label: btn.label.trim(),
              url: btn.url.trim(),
              is_enabled: btn.is_enabled === 1 ? 1 : 0,
            })),
          },
        }
      );
      if (Array.isArray(res.buttons)) {
        setCloudButtons(res.buttons);
      }
      notify('ok', 'Cloud Storage Settings (5 buttons) saved successfully.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save Cloud Storage settings.');
    } finally {
      setSavingCloudButtons(false);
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
            FREE STORE SETTINGS &amp; MANAGEMENT
          </h1>
        </div>
        <p className="mt-1 text-xs text-[#9A7B2C]">
          Manage the FREE STORE shared entry code, 5 configurable Cloud Storage buttons, Video Download codes, and Points &amp; Rewards.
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

      {/* FREE STORE MANAGEMENT Sub-Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E8DFC8] pb-3">
        {(
          [
            { id: 'access_codes', label: 'FREE STORE SETTINGS & Video Codes' },
            { id: 'fs_activation_codes', label: 'FREE STORE ACTIVATION CODES' },
            { id: 'cloud_storage', label: 'CLOUD STORAGE SETTINGS' },
            { id: 'store', label: 'Points Store Management' },
            { id: 'ads', label: 'Advertisement Management' },
            { id: 'users', label: 'FREE STORE USERS' },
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

      {subTab === 'cloud_storage' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5 max-w-3xl">
          <div className="flex items-start gap-3 border-b border-[#EFE7D4] pb-3">
            <Cloud className="w-5 h-5 text-[#C69316] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-[#7A5B11]">
                CLOUD STORAGE SETTINGS (5 Configurable Buttons)
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                Configure up to 5 buttons displayed on the separate FREE STORE Cloud Storage page. Only enabled buttons with valid URLs appear to visitors.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveCloudButtons} className="space-y-4">
            {cloudButtons.map((btn) => {
              const enabled = btn.is_enabled === 1;
              return (
                <div
                  key={btn.slot}
                  className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                      Button {btn.slot}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() =>
                        setCloudButtons((prev) =>
                          prev.map((row) =>
                            row.slot === btn.slot
                              ? { ...row, is_enabled: row.is_enabled === 1 ? 0 : 1 }
                              : row
                          )
                        )
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        enabled
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-[#9A7B2C] border-[#DFD2B2]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          enabled ? 'bg-emerald-600' : 'bg-[#C7B484]'
                        }`}
                      />
                      <span>{enabled ? 'Enabled' : 'Disabled'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`cloud-btn-label-${btn.slot}`}
                        className="block text-xs font-semibold text-[#7A5B11] mb-1"
                      >
                        Button {btn.slot} Name
                      </label>
                      <input
                        id={`cloud-btn-label-${btn.slot}`}
                        type="text"
                        required
                        maxLength={60}
                        value={btn.label}
                        onChange={(e) =>
                          setCloudButtons((prev) =>
                            prev.map((row) =>
                              row.slot === btn.slot ? { ...row, label: e.target.value } : row
                            )
                          )
                        }
                        placeholder={`Cloud Storage ${btn.slot}`}
                        className="w-full px-3 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`cloud-btn-url-${btn.slot}`}
                        className="block text-xs font-semibold text-[#7A5B11] mb-1"
                      >
                        Destination URL (http:// or https://)
                      </label>
                      <input
                        id={`cloud-btn-url-${btn.slot}`}
                        type="url"
                        required={enabled}
                        value={btn.url}
                        onChange={(e) =>
                          setCloudButtons((prev) =>
                            prev.map((row) =>
                              row.slot === btn.slot ? { ...row, url: e.target.value } : row
                            )
                          )
                        }
                        placeholder="https://mega.nz/folder/..."
                        className="w-full px-3 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            <button
              type="submit"
              disabled={savingCloudButtons}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {savingCloudButtons ? 'SAVING...' : 'SAVE CLOUD STORAGE SETTINGS'}
              </span>
            </button>
          </form>
        </section>
      )}

      {subTab === 'fs_activation_codes' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#7A5B11]">
                FREE STORE ACCOUNT ACTIVATION CODES
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                Manually create activation codes required for FREE STORE account registration. Codes are never generated automatically and are strictly separate from VIP codes, entry passwords, and video download codes.
              </p>
            </div>
            <div className="text-xs font-semibold text-[#7A5B11] bg-[#FCFBF7] border border-[#E8DFC8] px-3 py-1.5 rounded-lg self-start sm:self-auto">
              Total Codes: <span className="font-mono-tabular font-bold">{activationCodes.length}</span>
            </div>
          </div>

          <form
            onSubmit={handleCreateActivationCode}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4"
          >
            <div className="md:col-span-3">
              <label
                htmlFor="fs-new-activation-code"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                Activation Code (Manual Entry)
              </label>
              <input
                id="fs-new-activation-code"
                type="text"
                required
                minLength={3}
                maxLength={64}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={newActCode}
                onChange={(e) => setNewActCode(e.target.value)}
                placeholder="e.g. FREE2026JOIN"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                Usage Mode
              </label>
              <select
                value={newActSingleUse ? 'single' : 'multi'}
                onChange={(e) => setNewActSingleUse(e.target.value === 'single')}
                className="w-full px-3 py-2.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                <option value="single">Single-Use (1 account)</option>
                <option value="multi">Multi-Use (reusable)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="fs-new-activation-expiry"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                Expires At (Optional)
              </label>
              <input
                id="fs-new-activation-expiry"
                type="date"
                value={newActExpiresAt}
                onChange={(e) => setNewActExpiresAt(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="fs-new-activation-note"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                Note (Optional)
              </label>
              <input
                id="fs-new-activation-note"
                type="text"
                maxLength={200}
                value={newActNote}
                onChange={(e) => setNewActNote(e.target.value)}
                placeholder="e.g. Telegram channel batch"
                className="w-full px-3 py-2.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={addingActCode}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold tracking-wide uppercase cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{addingActCode ? 'CREATING...' : 'CREATE'}</span>
              </button>
            </div>
          </form>

          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-3 px-4 font-bold">Activation Code</th>
                  <th className="py-3 px-4 font-bold">Type</th>
                  <th className="py-3 px-4 font-bold">Status</th>
                  <th className="py-3 px-4 font-bold">Used By / Count</th>
                  <th className="py-3 px-4 font-bold">Expires</th>
                  <th className="py-3 px-4 font-bold">Note</th>
                  <th className="py-3 px-4 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {activationCodes.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 px-4 text-center text-[#9A7B2C] text-xs">
                      No FREE STORE activation codes created yet. Create your first code above.
                    </td>
                  </tr>
                ) : (
                  activationCodes.map((item) => {
                    const isExpired =
                      Boolean(item.expires_at) &&
                      !Number.isNaN(Date.parse(item.expires_at!)) &&
                      Date.parse(item.expires_at!) <= Date.now();
                    const isConsumed = item.single_use === 1 && item.used_count > 0;
                    const rowBusy = busyActId === item.id;
                    const statusBadge =
                      item.is_active !== 1
                        ? { text: 'Disabled', cls: 'bg-neutral-100 text-neutral-600 border-neutral-200' }
                        : isConsumed
                        ? { text: 'Used', cls: 'bg-amber-100 text-amber-800 border-amber-200' }
                        : isExpired
                        ? { text: 'Expired', cls: 'bg-red-100 text-red-700 border-red-200' }
                        : { text: 'Active', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };

                    return (
                      <tr key={item.id} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-3 px-4 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                          {item.code}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          {item.single_use === 1 ? 'Single-Use' : 'Multi-Use'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold border ${statusBadge.cls}`}
                          >
                            {statusBadge.text}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono-tabular text-[#8C6D1F]">
                          {item.used_by_user_code
                            ? `${item.used_by_user_code} (${item.used_by_username || '-'})`
                            : `${item.used_count} uses`}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#8C6D1F] whitespace-nowrap">
                          {item.expires_at ? new Date(item.expires_at).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#8C6D1F] max-w-xs truncate">
                          {item.note || '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleToggleActivationCode(item)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                                item.is_active === 1
                                  ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                  : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{item.is_active === 1 ? 'Disable' : 'Enable'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleDeleteActivationCode(item)}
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
      )}

      {subTab !== 'access_codes' &&
        subTab !== 'fs_activation_codes' &&
        subTab !== 'cloud_storage' && (
          <AdminGetFreeRewardsTabs activeTab={subTab} notify={notify} />
        )}

      {subTab === 'access_codes' && (
        <>
          {/* A. FREE STORE SETTINGS */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5 max-w-3xl">
        <div className="border-b border-[#EFE7D4] pb-3">
          <h2 className="text-base font-bold text-[#7A5B11]">FREE STORE SETTINGS</h2>
          <p className="text-xs text-[#9A7B2C] mt-0.5">
            Set the private shared entry code required to unlock the FREE STORE button (never revealed publicly on the homepage).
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

          <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="gf-support-contact-url"
                className="block text-xs font-bold text-[#7A5B11]"
              >
                GET FREE SUPPORT CONTACT LINK
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={requestAccessEnabled}
                  onChange={(e) => setRequestAccessEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span>Enable REQUEST ACCESS CODE button</span>
              </label>
            </div>
            <input
              id="gf-support-contact-url"
              type="url"
              value={supportContactUrl}
              onChange={(e) => setSupportContactUrl(e.target.value)}
              placeholder="https://t.me/your_support or https://wa.me/15551234567"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <p className="text-[11px] text-[#9A7B2C]">
              When enabled with a valid link, signed-in GET FREE users see a REQUEST ACCESS CODE button beside their User ID that opens this contact link with their User ID prefilled.
            </p>
          </div>

          <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="gf-entry-get-code-url"
                className="block text-xs font-bold text-[#7A5B11]"
              >
                ENTRY MODAL &ldquo;GET ACCESS CODE&rdquo; BUTTON
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={entryGetCodeEnabled}
                  onChange={(e) => setEntryGetCodeEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span>Show GET ACCESS CODE button in FREE STORE entry modal</span>
              </label>
            </div>
            <input
              id="gf-entry-get-code-url"
              type="url"
              value={entryGetCodeUrl}
              onChange={(e) => setEntryGetCodeUrl(e.target.value)}
              placeholder="https://t.me/your_channel or external URL"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <p className="text-[11px] text-[#9A7B2C]">
              When enabled with a valid URL, the FREE STORE entry modal shows &ldquo;GET FREE STORE ACCESS CODE&rdquo; and a &ldquo;GET ACCESS CODE&rdquo; link button above the password input. Hidden when disabled.
            </p>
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

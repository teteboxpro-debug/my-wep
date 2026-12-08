import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Copy,
  Eye,
  ImagePlus,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';

export type RewardsAdminSubTab = 'store' | 'ads' | 'users' | 'referrals';

interface AdminRewardsSummary {
  total_orders: number;
  total_points_spent: number;
  total_completed_ads: number;
  total_ad_points: number;
  total_referrals: number;
  total_referral_points: number;
}

interface AdminPointsProduct {
  id: number;
  name: string;
  description: string;
  points_price: number;
  download_url: string;
  is_available: number;
  is_enabled: number;
  sample_slots: number[];
  created_at: string;
  updated_at: string;
}

interface AdminPointsPurchase {
  id: number;
  order_uid: string;
  user_id: number;
  user_code: string;
  username: string | null;
  contact_value: string | null;
  product_id: number;
  product_name_snapshot: string;
  points_spent: number;
  status: string;
  created_at: string;
}

interface AdminAdSettings {
  provider_name: string;
  ads_enabled: number;
  video_only_confirmed: number;
  allowed_countries: string;
  provider_publisher_id: string;
  provider_placement_id: string;
  provider_video_player_url: string;
  has_api_key: boolean;
  api_key_hint: string;
  has_postback_secret: boolean;
  postback_secret_hint: string;
  is_configured: boolean;
  updated_at: string;
}

interface AdminAdSlot {
  id: number;
  slot_number: number;
  title: string;
  provider_ad_unit_id: string;
  video_embed_url: string;
  is_active: number;
  updated_at: string;
}

interface AdminAdCompletion {
  id: number;
  user_code: string;
  username: string | null;
  slot_number: number;
  provider_name: string;
  external_tx_id: string;
  points_awarded: number;
  status: string;
  completed_at: string;
}

interface AdminReferralRow {
  id: number;
  referrer_user_code: string;
  referrer_username: string | null;
  referred_user_code: string;
  referred_username: string | null;
  points_awarded: number;
  status: string;
  rejection_reason: string | null;
  created_at: string;
}

interface AdminRewardUserRow {
  user_id: number;
  user_code: string;
  username: string;
  contact_type: string;
  contact_value: string;
  status: 'active' | 'blocked';
  activation_code_used: string | null;
  points_balance: number;
  total_referral_count: number;
  total_referral_points: number;
  total_ads_watched: number;
  total_ad_points: number;
  referral_code: string | null;
  last_login: string | null;
  created_at: string;
}

interface AdminUserDetail {
  user: {
    id: number;
    user_code: string;
    username: string;
    contact_type: string;
    contact_value: string;
    status: 'active' | 'blocked';
    activation_code_used: string | null;
    last_login: string | null;
    created_at: string;
  };
  profile: {
    points_balance: number;
    referral_code: string;
    total_referral_count: number;
    total_referral_points: number;
    total_ads_watched: number;
    total_ad_points: number;
  };
  referrals: AdminReferralRow[];
  adCompletions: AdminAdCompletion[];
  purchases: AdminPointsPurchase[];
  transactions: {
    id: number;
    tx_uid: string;
    tx_type: string;
    points_delta: number;
    balance_after: number;
    status: string;
    admin_username: string | null;
    reason: string | null;
    created_at: string;
  }[];
}

interface AdminRewardsOverviewResponse {
  ok: boolean;
  summary: AdminRewardsSummary;
  products: AdminPointsProduct[];
  purchases: AdminPointsPurchase[];
  adSettings: AdminAdSettings;
  adSlots: AdminAdSlot[];
  adCompletions: AdminAdCompletion[];
  referrals: AdminReferralRow[];
  users: AdminRewardUserRow[];
}

export function AdminGetFreeRewardsTabs({
  activeTab,
  notify,
}: {
  activeTab: RewardsAdminSubTab;
  notify: (type: 'ok' | 'err', text: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdminRewardsOverviewResponse | null>(null);

  // Points Store form & edit state
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPrice, setNewPrice] = useState('10');
  const [newDownloadUrl, setNewDownloadUrl] = useState('');
  const [newAvailable, setNewAvailable] = useState(true);
  const [newEnabled, setNewEnabled] = useState(true);
  const [newSlotFiles, setNewSlotFiles] = useState<{
    slot1: File | null;
    slot2: File | null;
    slot3: File | null;
  }>({ slot1: null, slot2: null, slot3: null });
  const [creatingProduct, setCreatingProduct] = useState(false);

  const [editProduct, setEditProduct] = useState<AdminPointsProduct | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [uploadingSlotId, setUploadingSlotId] = useState<number | null>(null);

  // Ad Settings & Slots state
  const [providerName, setProviderName] = useState('none');
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [videoOnlyConfirmed, setVideoOnlyConfirmed] = useState(false);
  const [allowedCountries, setAllowedCountries] = useState('');
  const [publisherId, setPublisherId] = useState('');
  const [placementId, setPlacementId] = useState('');
  const [playerUrl, setPlayerUrl] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [postbackSecretInput, setPostbackSecretInput] = useState('');
  const [savingAdSettings, setSavingAdSettings] = useState(false);
  const [copiedPostback, setCopiedPostback] = useState(false);

  const [editingSlot, setEditingSlot] = useState<AdminAdSlot | null>(null);
  const [savingSlot, setSavingSlot] = useState(false);

  // Users search, detail & manual adjust
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserDetail, setSelectedUserDetail] = useState<AdminUserDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AdminRewardsOverviewResponse>(
        '/api/admin/get-free/rewards/overview'
      );
      setData(res);
      setProviderName(res.adSettings.provider_name || 'none');
      setAdsEnabled(res.adSettings.ads_enabled === 1);
      setVideoOnlyConfirmed(res.adSettings.video_only_confirmed === 1);
      setAllowedCountries(res.adSettings.allowed_countries || '');
      setPublisherId(res.adSettings.provider_publisher_id || '');
      setPlacementId(res.adSettings.provider_placement_id || '');
      setPlayerUrl(res.adSettings.provider_video_player_url || '');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load rewards management.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setCreatingProduct(true);
    try {
      const res = await apiRequest<{ ok: boolean; product: { id: number } }>(
        '/api/admin/get-free/rewards/products',
        {
          method: 'POST',
          body: {
            name: newName.trim(),
            description: newDesc.trim(),
            points_price: Number(newPrice),
            download_url: newDownloadUrl.trim(),
            is_available: newAvailable ? 1 : 0,
            is_enabled: newEnabled ? 1 : 0,
          },
        }
      );

      if (newSlotFiles.slot1 || newSlotFiles.slot2 || newSlotFiles.slot3) {
        const fd = new FormData();
        if (newSlotFiles.slot1) fd.append('slot1', newSlotFiles.slot1);
        if (newSlotFiles.slot2) fd.append('slot2', newSlotFiles.slot2);
        if (newSlotFiles.slot3) fd.append('slot3', newSlotFiles.slot3);
        await apiRequest(`/api/admin/get-free/rewards/products/${res.product.id}/sample-images`, {
          method: 'POST',
          formData: fd,
        });
      }

      setNewName('');
      setNewDesc('');
      setNewPrice('10');
      setNewDownloadUrl('');
      setNewAvailable(true);
      setNewEnabled(true);
      setNewSlotFiles({ slot1: null, slot2: null, slot3: null });
      notify('ok', 'Points store product created.');
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create points product.');
    } finally {
      setCreatingProduct(false);
    }
  }

  async function handleSaveEditProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!editProduct) return;
    setSavingProduct(true);
    try {
      await apiRequest(`/api/admin/get-free/rewards/products/${editProduct.id}`, {
        method: 'PUT',
        body: {
          name: editProduct.name.trim(),
          description: editProduct.description.trim(),
          points_price: Number(editProduct.points_price),
          download_url: editProduct.download_url.trim(),
          is_available: editProduct.is_available === 1 ? 1 : 0,
          is_enabled: editProduct.is_enabled === 1 ? 1 : 0,
        },
      });
      setEditProduct(null);
      notify('ok', 'Points store product updated.');
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update product.');
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleUploadSampleSlot(productId: number, slot: 1 | 2 | 3, file: File) {
    setUploadingSlotId(productId);
    try {
      const fd = new FormData();
      fd.append(`slot${slot}`, file);
      await apiRequest(`/api/admin/get-free/rewards/products/${productId}/sample-images`, {
        method: 'POST',
        formData: fd,
      });
      notify('ok', `Uploaded sample image ${slot}.`);
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to upload sample image.');
    } finally {
      setUploadingSlotId(null);
    }
  }

  async function handleRemoveSampleSlot(productId: number, slot: number) {
    setUploadingSlotId(productId);
    try {
      await apiRequest(
        `/api/admin/get-free/rewards/products/${productId}/sample-image?slot=${slot}`,
        { method: 'DELETE' }
      );
      notify('ok', `Removed sample image ${slot}.`);
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to remove sample image.');
    } finally {
      setUploadingSlotId(null);
    }
  }

  async function handleDeleteProduct(product: AdminPointsProduct) {
    try {
      await apiRequest(`/api/admin/get-free/rewards/products/${product.id}`, {
        method: 'DELETE',
      });
      notify('ok', `Deleted "${product.name}".`);
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Cannot delete product.');
    }
  }

  async function handleSaveAdSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingAdSettings(true);
    try {
      await apiRequest('/api/admin/get-free/rewards/ad-settings', {
        method: 'PUT',
        body: {
          provider_name: providerName,
          ads_enabled: adsEnabled,
          video_only_confirmed: videoOnlyConfirmed,
          allowed_countries: allowedCountries.trim(),
          provider_publisher_id: publisherId.trim(),
          provider_placement_id: placementId.trim(),
          provider_video_player_url: playerUrl.trim(),
          ...(apiKeyInput.trim() ? { provider_api_key: apiKeyInput.trim() } : {}),
          ...(postbackSecretInput.trim()
            ? { postback_secret: postbackSecretInput.trim() }
            : {}),
        },
      });
      setApiKeyInput('');
      setPostbackSecretInput('');
      notify('ok', 'Advertisement settings saved securely.');
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save advertisement settings.');
    } finally {
      setSavingAdSettings(false);
    }
  }

  async function handleSaveSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSlot) return;
    setSavingSlot(true);
    try {
      await apiRequest(`/api/admin/get-free/rewards/ad-slots/${editingSlot.slot_number}`, {
        method: 'PUT',
        body: {
          title: editingSlot.title,
          provider_ad_unit_id: editingSlot.provider_ad_unit_id,
          video_embed_url: editingSlot.video_embed_url,
          is_active: editingSlot.is_active === 1,
        },
      });
      setEditingSlot(null);
      notify('ok', `Ad slot #${editingSlot.slot_number} updated.`);
      await loadOverview();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update ad slot.');
    } finally {
      setSavingSlot(false);
    }
  }

  async function openUserDetail(userId: number) {
    setLoadingDetail(true);
    setAdjustDelta('');
    setAdjustReason('');
    try {
      const res = await apiRequest<{ ok: boolean } & AdminUserDetail>(
        `/api/admin/get-free/rewards/users/${userId}`
      );
      setSelectedUserDetail(res);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load user details.');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleAdjustPoints(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserDetail) return;
    const deltaNum = Number(adjustDelta);
    setAdjusting(true);
    try {
      await apiRequest(
        `/api/admin/get-free/rewards/users/${selectedUserDetail.user.id}/adjust-points`,
        {
          method: 'POST',
          body: {
            delta: deltaNum,
            reason: adjustReason.trim(),
          },
        }
      );
      notify('ok', `Adjusted points for User ID ${selectedUserDetail.user.user_code}.`);
      setAdjustDelta('');
      setAdjustReason('');
      await Promise.all([openUserDetail(selectedUserDetail.user.id), loadOverview()]);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to adjust user points.');
    } finally {
      setAdjusting(false);
    }
  }

  async function handleToggleFreeUserStatus(userId: number, currentStatus: 'active' | 'blocked') {
    const nextStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
    try {
      const res = await apiRequest<{
        ok: boolean;
        user: { id: number; user_code: string; status: 'active' | 'blocked' };
      }>(`/api/admin/get-free/rewards/users/${userId}/status`, {
        method: 'POST',
        body: { status: nextStatus },
      });
      notify(
        'ok',
        `FREE STORE User ${res.user.user_code} is now ${
          res.user.status === 'blocked' ? 'Blocked' : 'Active'
        }.`
      );
      await loadOverview();
      if (selectedUserDetail && selectedUserDetail.user.id === userId) {
        await openUserDetail(userId);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update FREE STORE user status.');
    }
  }

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-8 text-center text-sm text-[#9A7B2C]">
        Loading GET FREE Rewards &amp; Store Management...
      </div>
    );
  }

  if (!data) return null;

  const postbackCallbackUrl = `${window.location.origin}/api/get-free/ads/postback`;

  const filteredUsers = data.users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.user_code.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      u.contact_value.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* POINTS STORE MANAGEMENT */}
      {activeTab === 'store' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Points Products</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-[#7A5B11]">
                {data.products.length}
              </div>
            </div>
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Completed Orders</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-[#7A5B11]">
                {data.summary.total_orders}
              </div>
            </div>
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Total Points Spent</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-[#1D4ED8]">
                {data.summary.total_points_spent} pts
              </div>
            </div>
          </div>

          {/* Add Product Form */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11] flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#C69316]" />
              <span>Add PAY WITH POINTS Product</span>
            </h2>

            <form onSubmit={handleCreateProduct} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Product Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. VIP Bonus Pack"
                    className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Points Price
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Download URL or Bot Ref
                  </label>
                  <input
                    type="text"
                    required
                    value={newDownloadUrl}
                    onChange={(e) => setNewDownloadUrl(e.target.value)}
                    placeholder="https://... or short delivery ref"
                    className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-3">
                {(['slot1', 'slot2', 'slot3'] as const).map((slotKey, i) => (
                  <div key={slotKey}>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                      Sample Image {i + 1} (Optional)
                    </label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) =>
                        setNewSlotFiles((prev) => ({
                          ...prev,
                          [slotKey]: e.target.files?.[0] || null,
                        }))
                      }
                      className="w-full text-xs text-[#7A5B11]"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-5 text-xs font-semibold text-[#7A5B11]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAvailable}
                      onChange={(e) => setNewAvailable(e.target.checked)}
                    />
                    <span>Available in Stock</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newEnabled}
                      onChange={(e) => setNewEnabled(e.target.checked)}
                    />
                    <span>Enabled in Store</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={creatingProduct}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold uppercase cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{creatingProduct ? 'Creating...' : 'Create Product'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Products List */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11]">
              Points Store Products ({data.products.length})
            </h2>
            <div className="space-y-3">
              {data.products.map((prod) => (
                <div
                  key={prod.id}
                  className="border border-[#EFE7D4] rounded-xl p-4 bg-[#FCFBF7] space-y-3"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-[#5F4509]">{prod.name}</span>
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 font-mono-tabular text-xs font-bold">
                          {prod.points_price} pts
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            prod.is_enabled === 1
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-neutral-200 text-neutral-700'
                          }`}
                        >
                          {prod.is_enabled === 1 ? 'Enabled' : 'Disabled'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            prod.is_available === 1
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {prod.is_available === 1 ? 'Available' : 'Out of Stock'}
                        </span>
                      </div>
                      {prod.description && (
                        <p className="text-xs text-[#8C6D1F] mt-1">{prod.description}</p>
                      )}
                      <p className="text-[11px] text-[#9A7B2C] font-mono-tabular mt-1 break-all">
                        Download: {prod.download_url}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setEditProduct({ ...prod })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProduct(prod)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>

                  {/* Up to 3 sample images uploader/preview */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#EFE7D4]">
                    {([1, 2, 3] as const).map((slot) => {
                      const hasSlot = prod.sample_slots.includes(slot);
                      return (
                        <div
                          key={slot}
                          className="p-2.5 rounded-lg border border-[#E8DFC8] bg-white flex items-center justify-between gap-2 text-xs"
                        >
                          {hasSlot ? (
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={`/api/get-free/points-store/products/${prod.id}/sample-image/${slot}?v=${encodeURIComponent(
                                  prod.updated_at
                                )}`}
                                alt={`Slot ${slot}`}
                                className="w-10 h-10 object-cover rounded border border-[#DFD2B2] shrink-0"
                              />
                              <button
                                type="button"
                                disabled={uploadingSlotId === prod.id}
                                onClick={() => void handleRemoveSampleSlot(prod.id, slot)}
                                className="text-red-700 hover:underline font-semibold cursor-pointer"
                              >
                                Remove #{slot}
                              </button>
                            </div>
                          ) : (
                            <label className="inline-flex items-center gap-1.5 text-[#7A5B11] font-semibold cursor-pointer">
                              <ImagePlus className="w-4 h-4 text-[#1D4ED8]" />
                              <span>Upload Image #{slot}</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/gif"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleUploadSampleSlot(prod.id, slot, f);
                                }}
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Points Purchase History */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11]">Points Store Purchase History</h2>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2.5 px-3">Order</th>
                    <th className="py-2.5 px-3">User ID</th>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Points</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {data.purchases.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#9A7B2C]">
                        No points purchases yet.
                      </td>
                    </tr>
                  ) : (
                    data.purchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold">{p.order_uid}</td>
                        <td className="py-2.5 px-3 font-mono-tabular">
                          {p.user_code} ({p.username || '-'})
                        </td>
                        <td className="py-2.5 px-3 font-semibold">{p.product_name_snapshot}</td>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#1D4ED8]">
                          {p.points_spent} pts
                        </td>
                        <td className="py-2.5 px-3">{p.status}</td>
                        <td className="py-2.5 px-3 text-[#8C6D1F]">
                          {new Date(p.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ADVERTISEMENT MANAGEMENT */}
      {activeTab === 'ads' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Provider Status</div>
              <div className="mt-1 text-base font-bold text-[#7A5B11]">
                {data.adSettings.is_configured
                  ? `Active (${data.adSettings.provider_name})`
                  : 'Not Configured / Disabled'}
              </div>
            </div>
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Verified Video Ads Watched</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-[#7A5B11]">
                {data.summary.total_completed_ads}
              </div>
            </div>
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Total Ad Points Awarded</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700">
                +{data.summary.total_ad_points} pts
              </div>
            </div>
          </div>

          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
            <div className="border-b border-[#EFE7D4] pb-3">
              <h2 className="text-base font-bold text-[#7A5B11] flex items-center gap-2">
                <Play className="w-4 h-4 text-[#C69316]" />
                <span>Rewarded Video Ad Network Configuration (Video-Only S2S)</span>
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-1">
                Points (+2 per ad, max 10 ads / 20 points every 12h) are credited strictly when your approved video ad network sends a signed Server-to-Server (S2S) postback. Secrets are AES-256-GCM encrypted and never exposed to visitors.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#E8DFC8] space-y-2 text-xs">
              <div className="font-bold text-[#7A5B11]">S2S Postback Callback Endpoint:</div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={postbackCallbackUrl}
                  className="flex-1 px-3 py-1.5 font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(postbackCallbackUrl);
                    setCopiedPostback(true);
                    window.setTimeout(() => setCopiedPostback(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white font-semibold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedPostback ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveAdSettings} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Approved Video Ad Provider
                  </label>
                  <select
                    value={providerName}
                    onChange={(e) => setProviderName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  >
                    <option value="none">None (Disabled)</option>
                    <option value="lootably">Lootably (Rewarded Video S2S)</option>
                    <option value="custom_video_postback">Custom Video Network S2S</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Allowed Countries (ISO2 comma-separated, blank = all)
                  </label>
                  <input
                    type="text"
                    value={allowedCountries}
                    onChange={(e) => setAllowedCountries(e.target.value)}
                    placeholder="e.g. US,GB,SA,AE,RU"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Publisher ID
                  </label>
                  <input
                    type="text"
                    value={publisherId}
                    onChange={(e) => setPublisherId(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Placement ID
                  </label>
                  <input
                    type="text"
                    value={placementId}
                    onChange={(e) => setPlacementId(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Provider Video Ad Player URL Template
                </label>
                <input
                  type="url"
                  value={playerUrl}
                  onChange={(e) => setPlayerUrl(e.target.value)}
                  placeholder="https://wall.provider.com/video?pub={publisherId}&uid={userId}&subid={sessionToken}"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    Provider API Key{' '}
                    {data.adSettings.has_api_key && (
                      <span className="text-emerald-700 font-mono-tabular">
                        (Saved: {data.adSettings.api_key_hint})
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="Leave blank to keep existing key"
                    className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                    S2S Postback Secret{' '}
                    {data.adSettings.has_postback_secret && (
                      <span className="text-emerald-700 font-mono-tabular">
                        (Saved: {data.adSettings.postback_secret_hint})
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={postbackSecretInput}
                    onChange={(e) => setPostbackSecretInput(e.target.value)}
                    placeholder="Leave blank to keep existing secret"
                    className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                </div>
              </div>

              <div className="space-y-2 text-xs font-semibold text-[#7A5B11]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adsEnabled}
                    onChange={(e) => setAdsEnabled(e.target.checked)}
                  />
                  <span>Enable Rewarded Video Ads in GET FREE</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={videoOnlyConfirmed}
                    onChange={(e) => setVideoOnlyConfirmed(e.target.checked)}
                  />
                  <span>
                    Confirm this placement serves VIDEO ADS ONLY (surveys, app installs, and CPA tasks disabled)
                  </span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingAdSettings}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{savingAdSettings ? 'Saving...' : 'Save Advertisement Settings'}</span>
              </button>
            </form>
          </section>

          {/* 10 Video Ad Slots */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11]">
              Manage Up to 10 Video Ad Slots (2 pts each, max 20 pts / 12h)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.adSlots.map((slot) => (
                <div
                  key={slot.slot_number}
                  className="p-3.5 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#5F4509]">
                      #{slot.slot_number} &mdash; {slot.title}
                    </div>
                    <div className="text-[#9A7B2C] truncate">
                      Unit: {slot.provider_ad_unit_id || '(uses global placement)'} &bull;{' '}
                      <span className={slot.is_active === 1 ? 'text-emerald-700 font-bold' : 'text-red-700'}>
                        {slot.is_active === 1 ? 'Active' : 'Disabled'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingSlot({ ...slot })}
                    className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white font-semibold shrink-0 cursor-pointer"
                  >
                    Configure
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Recent Ad Completion Logs */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11]">Verified Video Ad Completions</h2>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2.5 px-3">User ID</th>
                    <th className="py-2.5 px-3">Slot</th>
                    <th className="py-2.5 px-3">Provider</th>
                    <th className="py-2.5 px-3">External Tx ID</th>
                    <th className="py-2.5 px-3">Points</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {data.adCompletions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#9A7B2C]">
                        No verified ad completions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    data.adCompletions.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold">{c.user_code}</td>
                        <td className="py-2.5 px-3">#{c.slot_number}</td>
                        <td className="py-2.5 px-3">{c.provider_name}</td>
                        <td className="py-2.5 px-3 font-mono-tabular">{c.external_tx_id}</td>
                        <td className="py-2.5 px-3 font-mono-tabular text-emerald-700 font-bold">
                          +{c.points_awarded}
                        </td>
                        <td className="py-2.5 px-3">{c.status}</td>
                        <td className="py-2.5 px-3 text-[#8C6D1F]">
                          {new Date(c.completed_at).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* FREE STORE USERS MANAGEMENT */}
      {activeTab === 'users' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#7A5B11] flex items-center gap-2">
                <Coins className="w-4 h-4 text-[#C69316]" />
                <span>FREE STORE USERS ({data.users.length})</span>
              </h2>
              <p className="text-[11px] text-[#9A7B2C] mt-0.5">
                Isolated FREE STORE accounts (FS User IDs). Completely separate from VIP USERS.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search FS User ID, name, contact..."
                  className="ps-9 pe-3 py-2 text-xs border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="p-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] hover:bg-[#FCFBF7] cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-2.5 px-3">FREE STORE ID</th>
                  <th className="py-2.5 px-3">Username / Contact</th>
                  <th className="py-2.5 px-3">Activation Code</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Balance</th>
                  <th className="py-2.5 px-3">Referrals</th>
                  <th className="py-2.5 px-3">Ads</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#9A7B2C]">
                      No FREE STORE accounts registered yet.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={u.user_id}>
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#5F4509]">
                        {u.user_code}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold">{u.username}</div>
                        <div className="text-[11px] text-[#8C6D1F]">{u.contact_value}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-[#7A5B11]">
                        {u.activation_code_used || '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-bold ${
                            u.status === 'blocked'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {u.status === 'blocked' ? 'Blocked' : 'Active'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#1D4ED8]">
                        {u.points_balance} pts
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular">
                        {u.total_referral_count} (+{u.total_referral_points})
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular">
                        {u.total_ads_watched} (+{u.total_ad_points})
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleFreeUserStatus(u.user_id, u.status)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                              u.status === 'blocked'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                            }`}
                          >
                            {u.status === 'blocked' ? 'Unblock' : 'Block'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void openUserDetail(u.user_id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Manage</span>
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
      )}

      {/* REFERRAL MANAGEMENT */}
      {activeTab === 'referrals' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Total Credited Referrals</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-[#7A5B11]">
                {data.summary.total_referrals}
              </div>
            </div>
            <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
              <div className="text-xs text-[#9A7B2C]">Total Referral Points Awarded</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700">
                +{data.summary.total_referral_points} pts
              </div>
            </div>
          </div>

          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#7A5B11] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#C69316]" />
              <span>Referral History &amp; Anti-Abuse Audit Log</span>
            </h2>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2.5 px-3">Referring User ID</th>
                    <th className="py-2.5 px-3">Referred User ID</th>
                    <th className="py-2.5 px-3">Registration Date</th>
                    <th className="py-2.5 px-3">Reward</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {data.referrals.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#9A7B2C]">
                        No referrals recorded yet.
                      </td>
                    </tr>
                  ) : (
                    data.referrals.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold">
                          {r.referrer_user_code} ({r.referrer_username || '-'})
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular">
                          {r.referred_user_code} ({r.referred_username || '-'})
                        </td>
                        <td className="py-2.5 px-3 text-[#8C6D1F]">
                          {new Date(r.created_at).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700">
                          +{r.points_awarded} pts
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded font-bold ${
                              r.status === 'CREDITED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {r.status}
                          </span>
                          {r.rejection_reason && (
                            <div className="text-[11px] text-red-700 mt-0.5">
                              {r.rejection_reason}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Edit Product Modal */}
      {editProduct && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-lg p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">Edit Points Product</h3>
              <button
                type="button"
                onClick={() => setEditProduct(null)}
                className="p-1 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditProduct} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={editProduct.name}
                  onChange={(e) =>
                    setEditProduct((p) => (p ? { ...p, name: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Points Price
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={editProduct.points_price}
                  onChange={(e) =>
                    setEditProduct((p) =>
                      p ? { ...p, points_price: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Download URL / Delivery Ref
                </label>
                <input
                  type="text"
                  required
                  value={editProduct.download_url}
                  onChange={(e) =>
                    setEditProduct((p) => (p ? { ...p, download_url: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={editProduct.description}
                  onChange={(e) =>
                    setEditProduct((p) => (p ? { ...p, description: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div className="flex items-center gap-4 text-xs font-semibold text-[#7A5B11]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editProduct.is_available === 1}
                    onChange={(e) =>
                      setEditProduct((p) =>
                        p ? { ...p, is_available: e.target.checked ? 1 : 0 } : null
                      )
                    }
                  />
                  <span>Available</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editProduct.is_enabled === 1}
                    onChange={(e) =>
                      setEditProduct((p) =>
                        p ? { ...p, is_enabled: e.target.checked ? 1 : 0 } : null
                      )
                    }
                  />
                  <span>Enabled</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditProduct(null)}
                  className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  {savingProduct ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Ad Slot Modal */}
      {editingSlot && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">
                Configure Video Ad Slot #{editingSlot.slot_number}
              </h3>
              <button
                type="button"
                onClick={() => setEditingSlot(null)}
                className="p-1 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSlot} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Slot Title
                </label>
                <input
                  type="text"
                  required
                  value={editingSlot.title}
                  onChange={(e) =>
                    setEditingSlot((s) => (s ? { ...s, title: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Provider Ad Unit / Placement Override
                </label>
                <input
                  type="text"
                  value={editingSlot.provider_ad_unit_id}
                  onChange={(e) =>
                    setEditingSlot((s) =>
                      s ? { ...s, provider_ad_unit_id: e.target.value } : null
                    )
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  Optional Custom Video Player URL Override
                </label>
                <input
                  type="url"
                  value={editingSlot.video_embed_url}
                  onChange={(e) =>
                    setEditingSlot((s) => (s ? { ...s, video_embed_url: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 text-sm border border-[#DFD2B2] rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingSlot.is_active === 1}
                  onChange={(e) =>
                    setEditingSlot((s) =>
                      s ? { ...s, is_active: e.target.checked ? 1 : 0 } : null
                    )
                  }
                />
                <span>Slot Active</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSlot}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  {savingSlot ? 'Saving...' : 'Save Slot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* User Rewards Detail & Manual Adjustment Modal */}
      {(selectedUserDetail || loadingDetail) && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-5">
            {loadingDetail && !selectedUserDetail ? (
              <div className="py-10 text-center text-sm text-[#9A7B2C]">Loading user details...</div>
            ) : selectedUserDetail ? (
              <>
                <div className="flex items-start justify-between gap-4 border-b border-[#EFE7D4] pb-3">
                  <div>
                    <h3 className="text-lg font-bold text-[#7A5B11]">
                      FREE STORE ID {selectedUserDetail.user.user_code} ({selectedUserDetail.user.username})
                    </h3>
                    <p className="text-xs text-[#8C6D1F]">
                      {selectedUserDetail.user.contact_value} &bull; Referral Code:{' '}
                      <span className="font-mono-tabular font-bold">
                        {selectedUserDetail.profile.referral_code}
                      </span>{' '}
                      &bull; Activation Code:{' '}
                      <span className="font-mono-tabular font-bold">
                        {selectedUserDetail.user.activation_code_used || '—'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void handleToggleFreeUserStatus(
                          selectedUserDetail.user.id,
                          selectedUserDetail.user.status
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        selectedUserDetail.user.status === 'blocked'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                      }`}
                    >
                      {selectedUserDetail.user.status === 'blocked'
                        ? 'Unblock Account'
                        : 'Block Account'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedUserDetail(null)}
                      className="p-1 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#FCFBF7] border border-[#EFE7D4]">
                    <div className="text-[#9A7B2C]">Current Balance</div>
                    <div className="mt-1 text-xl font-bold font-mono-tabular text-[#1D4ED8]">
                      {selectedUserDetail.profile.points_balance} pts
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FCFBF7] border border-[#EFE7D4]">
                    <div className="text-[#9A7B2C]">Referrals</div>
                    <div className="mt-1 text-xl font-bold font-mono-tabular text-[#7A5B11]">
                      {selectedUserDetail.profile.total_referral_count} (+
                      {selectedUserDetail.profile.total_referral_points})
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FCFBF7] border border-[#EFE7D4]">
                    <div className="text-[#9A7B2C]">Video Ads Watched</div>
                    <div className="mt-1 text-xl font-bold font-mono-tabular text-[#7A5B11]">
                      {selectedUserDetail.profile.total_ads_watched} (+
                      {selectedUserDetail.profile.total_ad_points})
                    </div>
                  </div>
                </div>

                {/* Manual Add/Deduct Form */}
                <form
                  onSubmit={handleAdjustPoints}
                  className="p-4 rounded-xl bg-[#FCFBF7] border border-[#E8DFC8] space-y-3"
                >
                  <div className="text-xs font-bold text-[#7A5B11] flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-[#1D4ED8]" />
                    <span>Manual Points Adjustment (Audited with Admin Identity)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="number"
                      required
                      value={adjustDelta}
                      onChange={(e) => setAdjustDelta(e.target.value)}
                      placeholder="e.g. 10 or -5"
                      className="px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                    />
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      placeholder="Reason (required)"
                      className="sm:col-span-2 px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={adjusting}
                    className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold uppercase cursor-pointer"
                  >
                    {adjusting ? 'Applying...' : 'Apply Points Adjustment'}
                  </button>
                </form>

                {/* Recent Ledger for User */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[#7A5B11]">Recent Transactions</div>
                  <div className="max-h-56 overflow-y-auto border border-[#EFE7D4] rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4]">
                          <th className="py-2 px-3">Type</th>
                          <th className="py-2 px-3">Delta</th>
                          <th className="py-2 px-3">After</th>
                          <th className="py-2 px-3">Reason / Admin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE7D4]">
                        {selectedUserDetail.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2 px-3 font-semibold">{tx.tx_type}</td>
                            <td
                              className={`py-2 px-3 font-mono-tabular font-bold ${
                                tx.points_delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {tx.points_delta >= 0 ? `+${tx.points_delta}` : tx.points_delta}
                            </td>
                            <td className="py-2 px-3 font-mono-tabular">{tx.balance_after}</td>
                            <td className="py-2 px-3 text-[#8C6D1F]">
                              {tx.reason}
                              {tx.admin_username ? ` (by ${tx.admin_username})` : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

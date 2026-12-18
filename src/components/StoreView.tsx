import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  Menu,
  ShoppingBag,
  Star,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type {
  Category,
  Language,
  PaginationMeta,
  PublicSettings,
  StoreFile,
  User,
} from '../types';
import { BalanceCardModal } from './BalanceCardModal';
import { BalancePortal, type BalanceSubTab } from './BalancePortal';
import { BuyProductModal } from './BuyProductModal';
import { DownloadModal } from './DownloadModal';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ProfileView } from './ProfileView';
import { SampleModal } from './SampleModal';
import { ScreenProtectionGuard } from './ScreenProtectionGuard';
import { StarPrice } from './StarPrice';

interface StoreViewProps {
  user: User;
  lang: Language;
  onLangChange: (lang: Language) => void;
  settings: PublicSettings;
  onLogout: () => Promise<void>;
  onAccountBlocked: (message: string) => void;
  onSessionExpired: (message: string) => void;
}

export function StoreView({
  user,
  lang,
  onLangChange,
  settings,
  onLogout,
  onAccountBlocked,
  onSessionExpired,
}: StoreViewProps) {
  const t = TRANSLATIONS[lang];
  const isRtl = lang === 'ar';

  const [activeTab, setActiveTab] = useState<'store' | 'topup' | 'profile'>('store');
  const [balanceSubTab, setBalanceSubTab] = useState<BalanceSubTab>('topup');
  const [categories, setCategories] = useState<Category[]>([]);
  const [catsLoading, setCatsLoading] = useState(true);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Category files state
  const [activeCategory, setActiveCategory] = useState<Category | null>(null);
  const [files, setFiles] = useState<StoreFile[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);
  const [filesLoading, setFilesLoading] = useState(false);
  const [copiedPwd, setCopiedPwd] = useState(false);

  // Modals
  const [sampleFile, setSampleFile] = useState<StoreFile | null>(null);
  const [downloadFile, setDownloadFile] = useState<StoreFile | null>(null);
  const [buyFile, setBuyFile] = useState<StoreFile | null>(null);

  // Live customer balance & MY BALANCE card state
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [liveBalance, setLiveBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceRefreshing, setBalanceRefreshing] = useState(false);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [balanceRefreshKey, setBalanceRefreshKey] = useState(0);
  const [balanceTabKey, setBalanceTabKey] = useState(0);

  const loadCategories = useCallback(async () => {
    setCatsLoading(true);
    try {
      const res = await apiRequest<{ categories: Category[] }>('/api/categories');
      setCategories(res.categories);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.data.blocked) {
          onAccountBlocked(err.message);
        } else if (err.status === 401 || err.data.sessionExpired) {
          onSessionExpired(err.message);
        }
      }
    } finally {
      setCatsLoading(false);
    }
  }, [onAccountBlocked, onSessionExpired]);

  const loadCategoryFiles = useCallback(
    async (categoryId: number, targetPage: number) => {
      setFilesLoading(true);
      try {
        const res = await apiRequest<{
          category: Category;
          files: StoreFile[];
          pagination: PaginationMeta;
        }>(`/api/categories/${categoryId}/files?page=${targetPage}&limit=6`);
        setActiveCategory(res.category);
        setFiles(res.files);
        setPagination(res.pagination);
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.data.blocked) {
            onAccountBlocked(err.message);
          } else if (err.status === 401 || err.data.sessionExpired) {
            onSessionExpired(err.message);
          }
        }
      } finally {
        setFilesLoading(false);
      }
    },
    [onAccountBlocked, onSessionExpired]
  );

  const fetchLiveBalance = useCallback(
    async (silent = false) => {
      if (silent) {
        setBalanceRefreshing(true);
      } else {
        setBalanceLoading(true);
      }
      setBalanceError(null);
      try {
        const res = await apiRequest<{ balance: number }>('/api/balance/summary');
        setLiveBalance(typeof res.balance === 'number' ? res.balance : 0);
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.data.blocked) {
            onAccountBlocked(err.message);
            return;
          }
          if (err.status === 401 || err.data.sessionExpired) {
            onSessionExpired(err.message);
            return;
          }
          setBalanceError(err.message);
        } else {
          setBalanceError('Unable to load your balance right now.');
        }
      } finally {
        setBalanceLoading(false);
        setBalanceRefreshing(false);
      }
    },
    [onAccountBlocked, onSessionExpired]
  );

  useEffect(() => {
    setLiveBalance(null);
    void fetchLiveBalance(false);
  }, [user.id, fetchLiveBalance]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    if (selectedCategoryId !== null) {
      loadCategoryFiles(selectedCategoryId, page);
    } else {
      setActiveCategory(null);
      setFiles([]);
      setPagination(null);
    }
  }, [selectedCategoryId, page, loadCategoryFiles]);

  function handleOpenBalanceCard() {
    setBalanceModalOpen(true);
    void fetchLiveBalance(liveBalance !== null);
  }

  function handleBalanceCardAction(targetSubTab: BalanceSubTab) {
    setBalanceModalOpen(false);
    setBalanceSubTab(targetSubTab);
    setBalanceTabKey((k) => k + 1);
    setActiveTab('topup');
    setBalanceRefreshKey((k) => k + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleLiveBalanceSync(newBalance: number) {
    setLiveBalance(newBalance);
    setBalanceRefreshKey((k) => k + 1);
  }

  function handleSelectCategory(catId: number) {
    setActiveTab('store');
    setSelectedCategoryId(catId);
    setPage(1);
    setCopiedPwd(false);
    setMobileSidebarOpen(false);
  }

  function handleBackFromCategory() {
    setSelectedCategoryId(null);
    setPage(1);
    setCopiedPwd(false);
  }

  async function handleCopySamplePassword(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPwd(true);
      window.setTimeout(() => setCopiedPwd(false), 2000);
    } catch {
      const el = document.createElement('textarea');
      el.value = value;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedPwd(true);
      window.setTimeout(() => setCopiedPwd(false), 2000);
    }
  }

  const BackIcon = isRtl ? ArrowRight : ArrowLeft;

  const sidebarContent = (
    <div className="bg-white h-full flex flex-col">
      <div className="px-5 py-4 border-b border-[#E8DFC8] flex items-center justify-between">
        <h2 className="text-sm font-bold tracking-wide text-[#7A5B11]">{t.categories}</h2>
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(false)}
          aria-label={t.close}
          className="lg:hidden p-1 text-[#8C6D1F] hover:bg-[#FAF7F0] rounded-lg cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1.5">
        {catsLoading ? (
          <div className="px-3 py-4 text-xs text-[#9A7B2C]">{t.loading}</div>
        ) : categories.length === 0 ? (
          <div className="px-3 py-4 text-xs text-[#9A7B2C]">{t.noCategoriesYet}</div>
        ) : (
          categories.map((cat) => {
            const selected = activeTab === 'store' && selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleSelectCategory(cat.id)}
                className={`w-full text-start px-3.5 py-2.5 rounded-lg transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                  selected
                    ? 'bg-[#1D4ED8] text-white font-semibold'
                    : 'bg-white text-[#7A5B11] hover:bg-[#FAF7F0] border border-transparent hover:border-[#E8DFC8]'
                }`}
              >
                <span className="truncate text-sm">{cat.name}</span>
                <span
                  className={`text-xs font-mono-tabular shrink-0 ${
                    selected ? 'text-blue-100' : 'text-[#A68942]'
                  }`}
                >
                  {cat.file_count}
                </span>
              </button>
            );
          })
        )}
      </nav>
    </div>
  );

  return (
    <ScreenProtectionGuard lang={lang}>
      <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 w-full bg-white border-b border-[#E8DFC8]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Brand + Back Button when inside a category */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label={t.categories}
              className="lg:hidden p-2 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            {activeTab === 'store' && selectedCategoryId !== null && (
              <button
                type="button"
                onClick={handleBackFromCategory}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BackIcon className="w-3.5 h-3.5" />
                <span>{t.back}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setActiveTab('store');
                setSelectedCategoryId(null);
              }}
              className="font-display text-xs sm:text-lg font-bold tracking-wider text-[#7A5B11] truncate whitespace-nowrap cursor-pointer"
            >
              {t.storeName}
            </button>
          </div>

          {/* Desktop Center Navigation Links: Store, BALANCE TOP-UP, Profile */}
          <nav className="hidden md:flex items-center gap-6 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('store')}
              className={`text-sm font-semibold transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 cursor-pointer ${
                activeTab === 'store'
                  ? 'text-[#7A5B11] border-[#1D4ED8]'
                  : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
              }`}
            >
              {t.store}
            </button>
            <button
              type="button"
              onClick={() => {
                setBalanceSubTab('topup');
                setActiveTab('topup');
              }}
              className={`text-sm font-semibold transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 cursor-pointer ${
                activeTab === 'topup'
                  ? 'text-[#7A5B11] border-[#1D4ED8]'
                  : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
              }`}
            >
              BALANCE TOP-UP
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`text-sm font-semibold transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 cursor-pointer ${
                activeTab === 'profile'
                  ? 'text-[#7A5B11] border-[#1D4ED8]'
                  : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
              }`}
            >
              {t.profile}
            </button>
          </nav>

          {/* Right Controls: Distinctive BALANCE Button + Language Selector */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={handleOpenBalanceCard}
              className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-[#0A162E] via-[#102A4C] to-[#0E4A60] hover:from-[#102647] hover:via-[#153E68] hover:to-[#125D78] border border-[#244E6D] text-white text-[11px] sm:text-xs font-bold tracking-wider shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 cursor-pointer"
            >
              <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#FFD75E] fill-[#FFD75E] shrink-0" />
              <span>BALANCE</span>
            </button>

            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>
        </div>

        {/* Mobile Secondary Navigation Row (keeps mobile header clean & non-overlapping) */}
        <nav className="md:hidden border-t border-[#F1E9D6] bg-white px-3 h-10 flex items-center justify-around gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('store')}
            className={`text-xs font-semibold transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
              activeTab === 'store'
                ? 'text-[#7A5B11] border-[#1D4ED8]'
                : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
            }`}
          >
            {t.store}
          </button>
          <button
            type="button"
            onClick={() => {
              setBalanceSubTab('topup');
              setActiveTab('topup');
            }}
            className={`text-xs font-semibold transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
              activeTab === 'topup'
                ? 'text-[#7A5B11] border-[#1D4ED8]'
                : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
            }`}
          >
            BALANCE TOP-UP
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`text-xs font-semibold transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
              activeTab === 'profile'
                ? 'text-[#7A5B11] border-[#1D4ED8]'
                : 'text-[#9A7B2C] border-transparent hover:text-[#5F4509]'
            }`}
          >
            {t.profile}
          </button>
        </nav>
      </header>

      {/* Main Content + White Sidebar (Right in Arabic RTL, Left in English/Russian LTR) */}
      <div className="flex-1 w-full max-w-7xl mx-auto flex">
        {/* Desktop White Sidebar */}
        <aside className="hidden lg:block w-68 shrink-0 bg-white border-e border-[#E8DFC8]">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/45"
              onClick={() => setMobileSidebarOpen(false)}
            />
            <aside className="relative z-10 w-72 max-w-[85vw] bg-white h-full shadow-xl border-e border-[#E8DFC8]">
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Primary Viewport */}
        <main className="flex-1 min-w-0 bg-white px-3 sm:px-6 lg:px-8 py-5 sm:py-8">
          {activeTab === 'profile' ? (
            <ProfileView
              user={user}
              lang={lang}
              onLogout={onLogout}
              onBalanceChanged={(newBalance) => setLiveBalance(newBalance)}
              balanceRefreshTrigger={balanceRefreshKey}
            />
          ) : activeTab === 'topup' ? (
            <div className="max-w-5xl">
              <BalancePortal
                initialTab={balanceSubTab}
                tabSelectionKey={balanceTabKey}
                refreshTrigger={balanceRefreshKey}
                onBalanceChanged={(newBalance) => setLiveBalance(newBalance)}
                onOpenDownloadForPurchase={(pur) =>
                  setDownloadFile({
                    id: pur.file_id,
                    category_id: 0,
                    name: pur.file_name_snapshot,
                    price: String(pur.amount_deducted),
                    buy_link: '',
                    has_sample_image: 0,
                    created_at: pur.created_at,
                  })
                }
              />
            </div>
          ) : selectedCategoryId === null ? (
            /* Store Overview / Category Directory */
            <div className="space-y-8">
              <div className="border-b border-[#E8DFC8] pb-6">
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#7A5B11]">
                  {t.storeName}
                </h1>
                <p className="mt-2 text-sm text-[#9A7B2C]">{t.selectCategoryPrompt}</p>
              </div>

              {catsLoading ? (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-36 rounded-xl bg-black/90 animate-pulse border border-[#292317]"
                    />
                  ))}
                </div>
              ) : categories.length === 0 ? (
                <div className="p-10 text-center border border-[#E8DFC8] rounded-xl text-sm text-[#9A7B2C]">
                  {t.noCategoriesYet}
                </div>
              ) : (
                <div className="grid grid-cols-1 min-[390px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleSelectCategory(cat.id)}
                      className="group text-start bg-black border border-[#292317] rounded-xl p-4 sm:p-6 flex flex-col justify-between gap-4 sm:gap-5 transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <FolderOpen className="w-6 h-6 text-[#D4AF37] shrink-0" />
                        <span className="text-xs font-mono-tabular text-[#BFA043]">
                          {cat.file_count} {t.filesCount}
                        </span>
                      </div>
                      <div>
                        <h3 className="font-display text-base sm:text-lg font-bold text-[#ECD06F] leading-snug">
                          {cat.name}
                        </h3>
                        <span className="mt-3 inline-block px-3.5 py-1.5 rounded-lg bg-[#1D4ED8] group-hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors">
                          {t.store}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Category Page */
            <div className="space-y-6">
              {/* Category Header + PASSWORD Sample Bar */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#E8DFC8] pb-5">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={handleBackFromCategory}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors shrink-0 cursor-pointer"
                  >
                    <BackIcon className="w-3.5 h-3.5" />
                    <span>{t.back}</span>
                  </button>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-[#7A5B11] truncate">
                    {activeCategory?.name || ''}
                  </h1>
                </div>

                {/* PASSWORD Sample + Copy Button */}
                {activeCategory && (
                  <div className="flex flex-wrap items-center gap-2.5 px-3 sm:px-4 py-2.5 rounded-xl border border-[#E8DFC8] bg-[#FCFBF7]">
                    <span className="text-xs sm:text-sm font-bold text-[#7A5B11] whitespace-nowrap">
                      {t.passwordSample}
                    </span>
                    <code className="min-w-0 px-2.5 py-1 rounded bg-white border border-[#E8DFC8] font-mono-tabular text-xs sm:text-sm font-bold text-[#5F4509] break-all">
                      {activeCategory.sample_password_display}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopySamplePassword(activeCategory.sample_password_display)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedPwd ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{t.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t.copy}</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Product Grid: Desktop 3 per row, Mobile 2 per row */}
              {filesLoading ? (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <div
                      key={i}
                      className="h-48 rounded-xl bg-[#FCE8EF]/80 animate-pulse border border-[#F2C6D6]"
                    />
                  ))}
                </div>
              ) : files.length === 0 ? (
                <div className="p-10 text-center border border-[#E8DFC8] rounded-xl text-sm text-[#9A7B2C]">
                  {t.noFilesInCategory}
                </div>
              ) : (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
                  {files.map((file) => {
                    const hasSample = Number(file.has_sample_image) === 1;
                    return (
                      <article
                        key={file.id}
                        className="bg-[#FCE8EF] border border-[#F2C6D6] rounded-xl p-3.5 sm:p-5 flex flex-col justify-between gap-4 shadow-sm transition-transform duration-150 hover:-translate-y-0.5"
                      >
                        {/* Row 1: File Name + Telegram Star Price (Gold text, no $ symbol) */}
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-3 min-h-[3.25rem]">
                          <div className="flex items-start gap-2 min-w-0">
                            <Film className="w-4 h-4 text-[#9A7016] shrink-0 mt-0.5 hidden sm:block" />
                            <h2 className="text-xs sm:text-sm font-bold text-[#6E4F0B] leading-snug break-words">
                              {file.name}
                            </h2>
                          </div>
                          <StarPrice price={file.price} size="md" tone="on-pink" />
                        </div>

                        {/* Row 2 & 3 Action Controls */}
                        <div className="space-y-2">
                          {/* Row 2: SAMPLE (shown ONLY if product has its own sample) + BUY */}
                          <div
                            className={`grid gap-1.5 sm:gap-2 ${
                              hasSample ? 'grid-cols-1 min-[420px]:grid-cols-2' : 'grid-cols-1'
                            }`}
                          >
                            {hasSample && (
                              <button
                                type="button"
                                onClick={() => setSampleFile(file)}
                                className="w-full min-w-0 inline-flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] sm:text-xs font-bold tracking-wide text-center transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                                <span className="truncate">SAMPLE</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setBuyFile(file)}
                              className="w-full min-w-0 inline-flex items-center justify-center gap-1.5 py-2 px-1.5 sm:px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] sm:text-xs font-bold tracking-wide text-center leading-tight transition-colors cursor-pointer"
                            >
                              <ShoppingBag className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                              <span>
                                {lang === 'ar'
                                  ? 'اشترِ بالرصيد'
                                  : lang === 'ru'
                                  ? 'КУПИТЬ С БАЛАНСА'
                                  : 'BUY WITH BALANCE'}
                              </span>
                            </button>
                          </div>

                          {/* Row 3: DOWNLOAD button — Full Card Width (Blue) */}
                          <button
                            type="button"
                            onClick={() => setDownloadFile(file)}
                            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold tracking-wide transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>{t.download}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Bottom Pagination with Next Button */}
              {pagination && pagination.total > 0 && (
                <div className="pt-4 border-t border-[#E8DFC8] flex items-center justify-between gap-4">
                  <div className="text-xs font-mono-tabular text-[#9A7B2C]">
                    {t.pageOf} {pagination.page} / {pagination.totalPages}
                  </div>
                  <div className="flex items-center gap-2.5">
                    {pagination.hasPrev && (
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                      >
                        {t.previous}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!pagination.hasNext}
                      onClick={() => setPage((p) => p + 1)}
                      className="px-5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                    >
                      {t.next}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Footer — Contact Links Managed Dynamically from Admin Dashboard */}
      <footer className="border-t border-[#E8DFC8] bg-white px-4 sm:px-6 lg:px-8 pt-6 pb-20 sm:pb-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-[#9A7B2C]">
          <div className="text-center md:text-start">
            <span className="font-display font-bold text-[#7A5B11]">{t.storeName}</span>
            {settings.store_contact_info && (
              <>
                <span className="mx-2" aria-hidden="true">
                  ·
                </span>
                <span>{settings.store_contact_info}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4">
            {settings.telegram_link && (
              <a
                href={settings.telegram_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>{t.telegram}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {settings.whatsapp_link && (
              <a
                href={settings.whatsapp_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>{t.whatsapp}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {settings.support_link && (
              <a
                href={settings.support_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>{t.support}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {settings.instagram_link && (
              <a
                href={settings.instagram_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>Instagram</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {settings.twitter_link && (
              <a
                href={settings.twitter_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>X</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {settings.youtube_link && (
              <a
                href={settings.youtube_link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                <span>YouTube</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      </footer>

      {/* Sample Password & 25-Second Sample Viewer Modal */}
      {sampleFile && (
        <SampleModal
          file={sampleFile}
          lang={lang}
          onClose={() => setSampleFile(null)}
        />
      )}

      {/* Product Purchase Modal (Account Balance Only) */}
      {buyFile && (
        <BuyProductModal
          file={buyFile}
          lang={lang}
          onClose={() => setBuyFile(null)}
          onGoToTopUp={() => handleBalanceCardAction('topup')}
          onOpenDownload={(purchasedFile) => {
            setBuyFile(null);
            setDownloadFile(purchasedFile);
          }}
          onBalanceUpdated={(newBalance) => {
            handleLiveBalanceSync(newBalance);
            void fetchLiveBalance(true);
          }}
        />
      )}

      {/* MY BALANCE Premium Card Modal */}
      <BalanceCardModal
        isOpen={balanceModalOpen}
        balance={liveBalance}
        loading={balanceLoading}
        refreshing={balanceRefreshing}
        error={balanceError}
        lang={lang}
        onClose={() => setBalanceModalOpen(false)}
        onRefresh={() => void fetchLiveBalance(true)}
        onAction={handleBalanceCardAction}
      />

      {/* Download Code 5-Stage Verification Modal */}
      {downloadFile && (
        <DownloadModal
          file={downloadFile}
          lang={lang}
          settings={settings}
          onClose={() => setDownloadFile(null)}
          onAccountBlocked={(msg) => {
            setDownloadFile(null);
            onAccountBlocked(msg);
          }}
        />
      )}
      </div>
    </ScreenProtectionGuard>
  );
}

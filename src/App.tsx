import { useEffect, useMemo, useState } from 'react';
import { AdminDashboardPage, type AdminDashboardTab } from './components/AdminDashboardPage';
import { AvailabilityBar } from './components/AvailabilityBar';
import { AvailabilityTimeline } from './components/AvailabilityTimeline';
import { BookingsSection } from './components/BookingsSection';
import { ContactSection } from './components/ContactSection';
import { EquipmentCard } from './components/EquipmentCard';
import { EquipmentDetailModal } from './components/EquipmentDetailModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { HowToRentSection } from './components/HowToRentSection';
import { KitDrawer } from './components/KitDrawer';
import { RentalTermsSection } from './components/RentalTermsSection';
import { useRentalStore } from './hooks/useRentalStore';
import type { EquipmentCategory, EquipmentItem } from './types/rental';
import {
  clampScheduleStartDate,
  computeCatalogAvailabilityMap,
  formatSelectedDatesLabel,
  isLinkedPackageSet,
} from './utils/availability';
import { isEquipmentRentable } from './utils/catalogEditor';

type SectionId = 'catalog' | 'timeline' | 'bookings' | 'contact' | 'terms';
type PageView = 'storefront' | 'admin';

function resolveInitialPageView(): PageView {
  if (typeof window !== 'undefined' && window.location.hash === '#admin') {
    return 'admin';
  }
  return 'storefront';
}

function RentalWorkspace() {
  const store = useRentalStore();
  const [pageView, setPageView] = useState<PageView>(resolveInitialPageView);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminDashboardTab>('overview');
  const [activeSection, setActiveSection] = useState<SectionId>('catalog');
  const [category, setCategory] = useState<EquipmentCategory | 'all'>('all');
  const [hasUserSelectedCategory, setHasUserSelectedCategory] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [inspectedItemId, setInspectedItemId] = useState<string | null>(null);
  const [showInactiveAdmin, setShowInactiveAdmin] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  const [timelineStart, setTimelineStart] = useState(store.today);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const effectiveTimelineStart = clampScheduleStartDate(timelineStart, store.today);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setPageView(window.location.hash === '#admin' ? 'admin' : 'storefront');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of store.categoryList) {
      map.set(cat.id, cat.label);
    }
    return map;
  }, [store.categoryList]);

  useEffect(() => {
    const def = store.categoryList.find((c) => c.isDefault === true);
    if (def && !hasUserSelectedCategory) {
      setCategory(def.id);
    } else if (
      category !== 'all' &&
      !store.categoryList.some((cat) => cat.id === category)
    ) {
      setCategory('all');
    }
  }, [store.categoryList, hasUserSelectedCategory, category]);

  useEffect(() => {
    if (!store.isAdmin && showInactiveAdmin) {
      setShowInactiveAdmin(false);
    }
  }, [store.isAdmin, showInactiveAdmin]);

  const equipmentMap = useMemo(
    () => new Map(store.equipmentList.map((item) => [item.id, item])),
    [store.equipmentList],
  );

  const inactiveCount = useMemo(
    () => store.equipmentList.filter((item) => item.isActive === false).length,
    [store.equipmentList],
  );

  const catalogDisplayList = useMemo(
    () =>
      store.isAdmin && showInactiveAdmin
        ? store.equipmentList
        : store.activeEquipmentList,
    [store.isAdmin, showInactiveAdmin, store.equipmentList, store.activeEquipmentList],
  );

  const inspectedItem = useMemo(() => {
    if (!inspectedItemId) return null;
    const pool = store.isAdmin ? store.equipmentList : store.activeEquipmentList;
    return pool.find((item) => item.id === inspectedItemId) ?? null;
  }, [inspectedItemId, store.isAdmin, store.equipmentList, store.activeEquipmentList]);

  const availabilityById = useMemo(
    () =>
      computeCatalogAvailabilityMap(
        store.equipmentList,
        store.allBlocks,
        store.selectedDates,
        store.kitQuantities,
        store.nowMs,
      ),
    [
      store.equipmentList,
      store.allBlocks,
      store.selectedDates,
      store.kitQuantities,
      store.nowMs,
    ],
  );

  const totalFleetUnits = useMemo(
    () =>
      store.activeEquipmentList
        .filter((eq) => !isLinkedPackageSet(eq))
        .reduce((sum, eq) => sum + eq.totalUnits, 0),
    [store.activeEquipmentList],
  );

  const availableForDatesCount = useMemo(() => {
    let total = 0;
    for (const eq of store.activeEquipmentList) {
      if (isLinkedPackageSet(eq)) continue;
      total += availabilityById.get(eq.id)?.availableUnits ?? 0;
    }
    return total;
  }, [store.activeEquipmentList, availabilityById]);

  const categoryEquipment = useMemo(() => {
    if (category === 'all') return catalogDisplayList;
    return catalogDisplayList.filter((item) => item.category === category);
  }, [catalogDisplayList, category]);

  const categoryTimelineEquipment = useMemo(() => {
    if (category === 'all') return store.activeEquipmentList;
    return store.activeEquipmentList.filter((item) => item.category === category);
  }, [store.activeEquipmentList, category]);

  const filteredEquipment = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categoryEquipment.filter((item) => {
      if (q) {
        const hay =
          `${item.title} ${item.brand} ${item.sku} ${item.specsSummary} ${item.mountOrOutput}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (availableOnly) {
        const avail = availabilityById.get(item.id);
        if (!avail || avail.availableUnits <= 0) return false;
      }
      return true;
    });
  }, [categoryEquipment, searchQuery, availableOnly, availabilityById]);

  const openAdminPage = (tab: AdminDashboardTab = 'overview') => {
    setAdminInitialTab(tab);
    setPageView('admin');
    if (typeof window !== 'undefined' && window.location.hash !== '#admin') {
      window.location.hash = '#admin';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openStorefrontPage = (section?: SectionId) => {
    setPageView('storefront');
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      window.history.replaceState(null, '', section ? `#${section}` : window.location.pathname + window.location.search);
    }
    if (section) {
      setActiveSection(section);
      window.setTimeout(() => {
        const el = document.getElementById(section);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const handleNavigate = (section: SectionId) => {
    if (pageView === 'admin') {
      openStorefrontPage(section);
      return;
    }
    setActiveSection(section);
    const el = document.getElementById(section);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleAddAndNotify = (equipmentId: string) => {
    store.addToKit(equipmentId, 1);
  };

  if (pageView === 'admin') {
    return (
      <AdminDashboardPage
        initialTab={adminInitialTab}
        today={store.today}
        nowMs={store.nowMs}
        user={store.user}
        isAdmin={store.isAdmin}
        canEditCatalog={store.canEditCatalog}
        usingCloudCatalog={store.usingCloudCatalog}
        useCloudCoupons={store.useCloudCoupons}
        storageConfig={store.storageConfig}
        isSyncingCatalog={store.isSyncingCatalog}
        equipmentList={store.equipmentList}
        categoryList={store.categoryList}
        couponList={store.couponList}
        storeSettings={store.storeSettings}
        allBlocks={store.allBlocks}
        allBookings={store.allBookings}
        selectedDates={store.selectedDates}
        paymentGatewayConfig={store.paymentGatewayConfig}
        actionBanner={store.actionBanner}
        onDismissBanner={() => store.setActionBanner(null)}
        onBackToStorefront={() => openStorefrontPage('catalog')}
        onSignIn={() => void store.signInWithGoogle()}
        onSeedCloudCatalog={store.seedCloudCatalog}
        onSeedCloudCoupons={store.seedCloudCoupons}
        onUpsertEquipment={store.upsertEquipment}
        onUploadEquipmentImage={store.uploadEquipmentImage}
        onToggleEquipmentActive={store.toggleEquipmentActive}
        onDeleteEquipment={store.deleteEquipment}
        onUpdateEquipmentUnits={store.updateEquipmentUnits}
        onUpsertCategory={store.upsertCategory}
        onDeleteCategory={store.deleteCategory}
        onSetDefaultCategory={store.setDefaultCategory}
        onReorderCategories={store.reorderCategories}
        onUpsertCoupon={store.upsertCoupon}
        onToggleCouponActive={store.toggleCouponActive}
        onDeleteCoupon={store.deleteCoupon}
        onSaveStoreSettings={store.saveStoreSettings}
        onCancelBooking={store.cancelReservation}
        onUpdateBookingStatusAdmin={store.updateBookingStatusAdmin}
        onSaveBookingChecklist={store.saveBookingChecklist}
        onRefreshPaymentStatus={store.refreshBookingPaymentStatus}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#141517]">
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <Header
        activeSection={activeSection}
        activePage={pageView}
        onNavigate={handleNavigate}
        onOpenAdmin={() => openAdminPage('overview')}
        kitCount={store.kitCount}
        onOpenKit={() => setKitOpen(true)}
        user={store.user}
        isAdmin={store.isAdmin}
        onSignIn={() => void store.signInWithGoogle()}
        onSignOut={() => void store.signOutUser()}
      />

      {/* Mobile compact section bar (not sticky, keeps mobile sticky <= 15%) */}
      <div className="md:hidden border-b border-[#E2E2DF] bg-white px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            ['catalog', 'Katalog'],
            ['timeline', 'Ketersediaan'],
            ['bookings', 'Pesanan'],
            ['contact', 'Kontak'],
            ['terms', 'Syarat'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => handleNavigate(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              activeSection === id
                ? 'bg-[#141517] text-white'
                : 'bg-[#F7F7F5] text-[#52545A]'
            }`}
          >
            {label}
          </button>
        ))}
        {store.isAdmin && (
          <button
            type="button"
            onClick={() => openAdminPage('overview')}
            className="px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]"
          >
            Dashboard Admin
          </button>
        )}
      </div>

      <main>
        {store.actionBanner && (
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-lg px-4 py-2.5 text-xs flex items-center justify-between gap-4">
              <span>{store.actionBanner}</span>
              <button
                type="button"
                onClick={() => store.setActionBanner(null)}
                className="font-semibold underline"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {store.authError && (
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4">
            <div
              role="alert"
              className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-lg px-4 py-2.5 text-xs"
            >
              {store.authError}
            </div>
          </div>
        )}

        <HeroSection
          totalFleetUnits={totalFleetUnits}
          availableTodayCount={availableForDatesCount}
          onBrowseCatalog={() => handleNavigate('catalog')}
          onJumpTimeline={() => handleNavigate('timeline')}
        />

        <HowToRentSection />

        <AvailabilityBar
          today={store.today}
          startDate={store.startDate}
          endDate={store.endDate}
          selectedDates={store.selectedDates}
          onChangeDates={store.setDateRange}
          onToggleDate={store.toggleSelectedDate}
          onSetSelectedDates={store.setSelectedDates}
          categories={store.categoryList}
          category={category}
          onChangeCategory={(nextCat) => {
            setHasUserSelectedCategory(true);
            setCategory(nextCat);
          }}
          searchQuery={searchQuery}
          onChangeSearch={setSearchQuery}
          availableOnly={availableOnly}
          onToggleAvailableOnly={() => setAvailableOnly((v) => !v)}
          isAdmin={store.isAdmin}
          usingCloudCatalog={store.usingCloudCatalog}
          isSyncingCatalog={store.isSyncingCatalog}
          onSeedCloud={() => void store.seedCloudCatalog()}
        />

        {/* Catalog Grid */}
        <section
          id="catalog"
          aria-labelledby="catalog-heading"
          className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 pt-2 pb-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
            <div>
              <h2
                id="catalog-heading"
                className="font-display text-2xl font-bold tracking-tight text-[#141517]"
              >
                Katalog Produk
              </h2>
              <p className="text-sm text-[#52545A] tabular-nums">
                Menampilkan {filteredEquipment.length} dari {catalogDisplayList.length}{' '}
                paket untuk {formatSelectedDatesLabel(store.selectedDates)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {store.isAdmin && inactiveCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowInactiveAdmin((v) => !v)}
                  className={`px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap ${
                    showInactiveAdmin
                      ? 'bg-[#141517] text-white border-[#141517]'
                      : 'bg-white text-[#52545A] border-[#D8D8D4] hover:bg-[#EFEFED]'
                  }`}
                >
                  {showInactiveAdmin
                    ? `Sembunyikan Nonaktif (${inactiveCount})`
                    : `Tampilkan Nonaktif (${inactiveCount})`}
                </button>
              )}
              <div className="text-xs font-mono text-[#686A70]">
                {store.usingCloudCatalog
                  ? `Sinkronisasi ${store.storageConfig?.databaseProvider ?? 'Database Cloud'} Langsung`
                  : 'Jadwal Langsung · Peralatan Lokal + Demo'}
              </div>
            </div>
          </div>

          {catalogDisplayList.length === 0 ? (
            <div className="bg-white border border-[#E2E2DF] rounded-xl p-10 text-center space-y-3">
              <p className="text-base font-semibold text-[#141517]">
                {store.equipmentList.length > 0
                  ? 'Semua paket peralatan sedang dinonaktifkan'
                  : 'Belum ada paket peralatan yang terdaftar'}
              </p>
              <p className="text-sm text-[#52545A]">
                {store.isAdmin
                  ? 'Kelola dan aktifkan paket peralatan melalui Dashboard Admin.'
                  : 'Paket peralatan yang ditambahkan oleh admin rumah sewa akan tampil di sini.'}
              </p>
            </div>
          ) : filteredEquipment.length === 0 ? (
            <div className="bg-white border border-[#E2E2DF] rounded-xl p-10 text-center space-y-3">
              <p className="text-base font-semibold text-[#141517]">
                Tidak ada peralatan yang sesuai dengan filter Anda
              </p>
              <p className="text-sm text-[#52545A]">
                Coba hapus kata kunci pencarian, pilih departemen lain, atau nonaktifkan filter Tersedia Saja.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCategory('all');
                  setSearchQuery('');
                  setAvailableOnly(false);
                }}
                className="px-4 py-2 text-xs font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors"
              >
                Reset Filter Katalog
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredEquipment.map((item) => {
                const avail = availabilityById.get(item.id) ?? {
                  totalUnits: item.totalUnits,
                  bookedUnits: 0,
                  cartUnits: 0,
                  availableUnits: item.totalUnits,
                  maxAddable: item.totalUnits,
                  status: 'available' as const,
                };
                return (
                  <EquipmentCard
                    key={item.id}
                    equipment={item}
                    allEquipment={store.equipmentList}
                    categoryLabel={categoryLabelMap.get(item.category)}
                    availability={avail}
                    isAdmin={store.isAdmin}
                    isRentable={isEquipmentRentable(item, equipmentMap)}
                    onToggleActive={
                      store.isAdmin
                        ? (eq) => void store.toggleEquipmentActive(eq)
                        : undefined
                    }
                    onInspect={(eq) => setInspectedItemId(eq.id)}
                    onAdd={handleAddAndNotify}
                  />
                );
              })}
            </div>
          )}
        </section>

        <AvailabilityTimeline
          today={store.today}
          equipmentList={categoryTimelineEquipment}
          allEquipment={store.equipmentList}
          activeCategoryLabel={
            category === 'all' ? undefined : (categoryLabelMap.get(category) ?? category)
          }
          blocks={store.allBlocks}
          windowStartDate={effectiveTimelineStart}
          selectedDates={store.selectedDates}
          nowMs={store.nowMs}
          onShiftWindow={(nextStart) =>
            setTimelineStart(clampScheduleStartDate(nextStart, store.today))
          }
          onResetWindow={() => setTimelineStart(store.today)}
          onToggleDate={store.toggleSelectedDate}
          onInspectEquipment={(eq) => setInspectedItemId(eq.id)}
        />

        <BookingsSection
          bookings={store.allBookings}
          equipmentList={store.equipmentList}
          nowMs={store.nowMs}
          isAdmin={store.isAdmin}
          usingCloudCatalog={store.usingCloudCatalog}
          onCancelBooking={store.cancelReservation}
          onRefreshPaymentStatus={store.refreshBookingPaymentStatus}
          onUpdateStatusAdmin={store.updateBookingStatusAdmin}
          onSaveChecklist={store.saveBookingChecklist}
          onUpdateEquipmentUnits={store.updateEquipmentUnits}
        />
      </main>

      <ContactSection
        storeSettings={store.storeSettings}
        isAdmin={store.isAdmin}
        onConfigureWhatsApp={() => openAdminPage('settings')}
      />

      <RentalTermsSection storeSettings={store.storeSettings} />

      <EquipmentDetailModal
        equipment={inspectedItem}
        allEquipment={store.equipmentList}
        availability={
          inspectedItem ? (availabilityById.get(inspectedItem.id) ?? null) : null
        }
        blocks={store.allBlocks}
        today={store.today}
        windowStartDate={effectiveTimelineStart}
        selectedDates={store.selectedDates}
        nowMs={store.nowMs}
        isAdmin={store.isAdmin}
        isRentable={
          inspectedItem ? isEquipmentRentable(inspectedItem, equipmentMap) : true
        }
        onToggleActive={
          store.isAdmin
            ? (eq) => void store.toggleEquipmentActive(eq)
            : undefined
        }
        onClose={() => setInspectedItemId(null)}
        onAdd={(id) => {
          store.addToKit(id, 1);
          setInspectedItemId(null);
        }}
      />

      <KitDrawer
        open={kitOpen}
        onClose={() => setKitOpen(false)}
        today={store.today}
        startDate={store.startDate}
        endDate={store.endDate}
        selectedDates={store.selectedDates}
        kitItems={store.kitItems}
        availabilityById={availabilityById}
        allBlocks={store.allBlocks}
        bookings={store.allBookings}
        pricing={store.kitPricing}
        couponList={store.couponList}
        storeSettings={store.storeSettings}
        nowMs={store.nowMs}
        user={store.user}
        isSubmitting={store.isSubmitting}
        onUpdateQty={store.addToKit}
        onRemoveItem={store.removeFromKit}
        onSubmitReservation={store.createReservation}
        onRefreshPaymentStatus={store.refreshBookingPaymentStatus}
        onViewBookings={() => handleNavigate('bookings')}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RentalWorkspace />
    </ErrorBoundary>
  );
}

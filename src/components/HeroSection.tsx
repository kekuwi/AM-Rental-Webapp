import { HERO_IMAGE_PATH } from '../data/seedCatalog';

interface HeroSectionProps {
  totalFleetUnits: number;
  availableTodayCount: number;
  onBrowseCatalog: () => void;
  onJumpTimeline: () => void;
}

export function HeroSection({
  totalFleetUnits,
  availableTodayCount,
  onBrowseCatalog,
  onJumpTimeline,
}: HeroSectionProps) {
  return (
    <section className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-8 pb-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-between bg-white border border-[#E2E2DF] rounded-xl p-6 sm:p-8">
          <div className="space-y-4">
            <p className="text-xs font-mono tracking-wide text-[#52545A]">
              AM Rental · Peralatan Audio, Stunt &amp; Sinema · Stok Waktu Nyata
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-[1.12] text-[#141517] [text-wrap:balance]">
              One-Stop solusi terbaik untuk kebutuhan cinema mu.
            </h1>
            <p className="text-[15px] sm:text-base leading-relaxed text-[#52545A] max-w-xl">
              Live status ketersediaan equipment &amp; katalog yang diupdate secara langsung.
            </p>
          </div>

          <div className="pt-6 mt-6 border-t border-[#EAEAE6] flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBrowseCatalog}
              className="px-5 py-2.5 text-sm font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
            >
              Lihat Peralatan
            </button>
            <button
              type="button"
              onClick={onJumpTimeline}
              className="px-5 py-2.5 text-sm font-medium bg-[#F7F7F5] text-[#141517] border border-[#D8D8D4] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
            >
              Lihat Ketersediaan
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 relative rounded-xl overflow-hidden bg-[#141517] border border-[#E2E2DF] min-h-[260px] sm:min-h-[320px]">
          <img
            src={HERO_IMAGE_PATH}
            alt="Perlengkapan produksi sinema, audio, dan stunt siap uji di prep bay AM Rental"
            referrerPolicy="no-referrer"
            className="w-full h-full lg:h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />
          <div className="absolute bottom-0 inset-x-0 p-5 sm:p-6 flex items-end justify-between gap-4 text-white">
            <div className="min-w-0">
              <p className="text-xs font-mono text-white/80">{availableTodayCount}/{totalFleetUnits} unit siap</p>
              <p className="text-sm sm:text-base font-medium truncate">
                Perlengkapan cinema teruji & terpercaya
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Full-width 4-column operational proof strip below hero split */}
      <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E2DF] rounded-xl px-5 py-4">
          <p className="text-xs text-[#686A70]">Unit Peralatan Terpantau</p>
          <p className="mt-1 text-xl font-mono font-semibold tabular-nums text-[#141517]">
            {totalFleetUnits} Unit
          </p>
        </div>
        <div className="bg-white border border-[#E2E2DF] rounded-xl px-5 py-4">
          <p className="text-xs text-[#686A70]">Tersedia Sesuai Tanggal</p>
          <p className="mt-1 text-xl font-mono font-semibold tabular-nums text-[#047857]">
            {availableTodayCount} Unit Tersedia
          </p>
        </div>
        <div className="bg-white border border-[#E2E2DF] rounded-xl px-5 py-4">
          <p className="text-xs text-[#686A70]">Dasar Tarif</p>
          <p className="mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums text-[#141517]">
            Tarif Harian Standar
          </p>
        </div>
        <div className="bg-white border border-[#E2E2DF] rounded-xl px-5 py-4">
          <p className="text-xs text-[#686A70]">Jam Ambil &amp; Antar</p>
          <p className="mt-1 text-xl font-mono font-semibold tabular-nums text-[#141517]">
            05:00–22:00 WIB
          </p>
        </div>
      </div>
    </section>
  );
}

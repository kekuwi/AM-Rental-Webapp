import { useState } from 'react';
import { FileText } from 'lucide-react';
import type { StoreSettings } from '../types/rental';
import { DEFAULT_STORE_SETTINGS } from '../utils/coupons';
import { TermsModal } from './TermsModal';

interface RentalTermsSectionProps {
  storeSettings?: StoreSettings;
}

export function RentalTermsSection({
  storeSettings = DEFAULT_STORE_SETTINGS,
}: RentalTermsSectionProps) {
  const [termsOpen, setTermsOpen] = useState(false);
  const holdMinutes = storeSettings.holdDurationMinutes || 10;

  return (
    <section
      id="terms"
      aria-labelledby="terms-heading"
      className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 pb-14"
    >
      <div className="bg-[#141517] text-white rounded-xl p-6 sm:p-8 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-2">
            <h2 id="terms-heading" className="font-display text-xl font-bold tracking-tight">
              01. Jam Sewa &amp; Denda Telat
            </h2>
            <p className="text-sm text-[#C4C6CC] leading-relaxed">
              Total di checkout sudah harga final (bayar lunas di muka, penahanan order {holdMinutes} menit). Hitungan sewa harian berlaku pukul 05.00 pagi – 00.00 malam. Telat kembali kena tambahan 50%, dan lewat jam 03.00 pagi dihitung 100%.
            </p>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-xl font-bold tracking-tight">
              02. Jaminan KTP &amp; Cek Kondisi (QC)
            </h2>
            <p className="text-sm text-[#C4C6CC] leading-relaxed">
              Saat serah terima, PIC atau kurir wajib nitip KTP asli yang masih aktif sebagai jaminan. Semua unit dan komponen checklist dicek fungsi (QC) bareng—kerusakan atau barang hilang ditanggung penuh oleh penyewa.
            </p>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-xl font-bold tracking-tight">
              03. Jadwal Antar &amp; Kebijakan Refund
            </h2>
            <p className="text-sm text-[#C4C6CC] leading-relaxed">
              Kurir antar aktif pukul 05.00 – 21.00 WIB dan penjemputan pengembalian pukul 06.00 – 00.00 WIB (radius maks. 150 km). Pesanan yang sudah dibayar tidak bisa di-refund, kecuali kalau alat mendadak kosong akan kami refund penuh via konfirmasi.
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <p className="text-xs text-[#C4C6CC]">
            Butuh rincian tarif ongkir per kilometer, kelengkapan komponen, dan aturan lengkap sewa? Cek detail selengkapnya di samping.
          </p>
          <button
            type="button"
            onClick={() => setTermsOpen(true)}
            data-testid="terms-section-popup-btn"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-[#141517] rounded-lg hover:bg-[#F3F4F6] transition-colors shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-[#B45309]" />
            Lihat Semua Syarat &amp; Ketentuan
          </button>
        </div>
      </div>

      <footer className="mt-8 pt-6 border-t border-[#E2E2DF] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#686A70]">
        <div>
          {storeSettings.houseName} · {storeSettings.address}
        </div>
        <div>
          Jam Layanan {storeSettings.operatingHours} · Jadwal Ketersediaan Waktu Nyata
        </div>
      </footer>

      <TermsModal
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        storeSettings={storeSettings}
      />
    </section>
  );
}


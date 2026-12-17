import { useEffect } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';
import type { StoreSettings } from '../types/rental';
import { DEFAULT_STORE_SETTINGS } from '../utils/coupons';
import { DELIVERY_BASE_FEE_IDR, DELIVERY_MIN_FEE_IDR, DELIVERY_PER_KM_FEE_IDR, MAX_DELIVERY_DISTANCE_KM, STUDIO_ORIGIN } from '../utils/delivery';
import { formatRupiah } from '../utils/availability';

interface TermsModalProps {
  open: boolean;
  onClose: () => void;
  storeSettings?: StoreSettings;
}

export function TermsModal({
  open,
  onClose,
  storeSettings = DEFAULT_STORE_SETTINGS,
}: TermsModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const holdMinutes = storeSettings.holdDurationMinutes || 10;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
      data-testid="terms-modal"
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] bg-white rounded-2xl border border-[#E2E2DF] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#EAEAE6] flex items-center justify-between gap-4 bg-[#FAFAF8]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-[#B45309]" />
            </div>
            <div className="min-w-0">
              <h2
                id="terms-modal-title"
                className="font-display text-base sm:text-lg font-bold text-[#141517] truncate"
              >
                Syarat &amp; Ketentuan Sewa
              </h2>
              <p className="text-[11px] text-[#52545A] truncate">
                {storeSettings.houseName || STUDIO_ORIGIN.name} · Aturan main sewa yang santai tapi tetap jelas
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Syarat & Ketentuan"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[#52545A] hover:bg-[#EFEFED] hover:text-[#141517] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm text-[#374151] leading-relaxed">
          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              01. Harga, Jam Sewa &amp; Biaya Telat
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Nominal yang muncul di halaman checkout adalah harga final yang perlu dilunasi di muka lewat metode pembayaran tersedia (order yang belum dibayar ditahan otomatis selama {holdMinutes} menit sebelum dilepas kembali). Hitungan sewa per hari berlaku mulai pukul 05.00 pagi hingga 00.00 tengah malam. Kalau pengembalian terlambat, dikenakan tambahan 50% dari tarif sewa; jika lewat dari pukul 03.00 pagi, dihitung biaya tambahan 100%.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              02. Kerusakan &amp; Kehilangan Alat
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Selama alat berada di tangan penyewa, seluruh unit dan aksesorisnya menjadi tanggung jawab penuh penyewa. Jika terjadi kehilangan atau kerusakan di lokasi syuting, penyewa wajib mengganti biaya sesuai harga barang yang hilang atau rusak tersebut.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              03. Jam Layanan, Ambil Sendiri &amp; Ongkir Kurir
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Gudang {storeSettings.houseName || STUDIO_ORIGIN.name} melayani pengambilan langsung &amp; pengantaran kurir setiap hari pukul 05.00 – 21.00 WIB, serta penjemputan pengembalian pukul 06.00 – 00.00 WIB. Layanan antar ke lokasi dan jemput pengembalian tersedia hingga radius maksimal {MAX_DELIVERY_DISTANCE_KM} km dari {storeSettings.address || STUDIO_ORIGIN.address} dengan tarif dasar {formatRupiah(DELIVERY_BASE_FEE_IDR)} + {formatRupiah(DELIVERY_PER_KM_FEE_IDR)}/km (minimal {formatRupiah(DELIVERY_MIN_FEE_IDR)}).
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              04. Cek Kondisi (QC) &amp; Kelengkapan Komponen
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Semua perlengkapan akan dites fungsi (QC) bareng saat serah terima maupun saat pengembalian. Penyewa wajib memastikan unit beserta seluruh komponen pelengkapnya (seperti baterai, charger, kabel, dan case sesuai daftar checklist) kembali utuh, berfungsi normal, dan tidak ada yang tertinggal.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              05. Jaminan KTP Asli
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              PIC produksi atau kurir yang mengambil barang wajib menitipkan KTP asli yang masih berlaku sebagai jaminan saat serah terima. KTP akan kami simpan dengan aman dan langsung dikembalikan begitu alat lolos QC saat pengembalian.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              06. Kebijakan Refund
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Pesanan yang sudah dibayar tidak bisa dibatalkan atau di-refund. Refund penuh hanya akan kami proses secara otomatis apabila perlengkapan yang sudah dipesan ternyata berhalangan atau tidak tersedia dari pihak kami (tentu dengan konfirmasi langsung ke penyewa terlebih dahulu).
            </p>
          </section>
        </div>

        <div className="px-6 py-4 border-t border-[#EAEAE6] bg-[#FAFAF8] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#52545A]">
            <ShieldCheck className="w-4 h-4 text-[#B45309] shrink-0" />
            <span>{storeSettings.address || STUDIO_ORIGIN.address}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="terms-modal-close-btn"
            className="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors"
          >
            Oke, Paham
          </button>
        </div>
      </div>
    </div>
  );
}

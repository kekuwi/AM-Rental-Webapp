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
              01. Harga, Jam Operasional &amp; Biaya Keterlambatan.
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Seluruh nominal yang tertera pada halaman pembayaran (checkout) merupakan harga final yang wajib dilunasi di muka melalui metode pembayaran yang tersedia. Pesanan yang belum dilunasi akan ditahan sementara selama 15 menit sebelum dibatalkan otomatis oleh sistem. Durasi sewa per hari berlaku mulai pukul 05.00 WIB hingga 00.00 WIB. Pengembalian yang melebihi batas waktu wajib dikonfirmasi terlebih dahulu kepada pihak AM Rental paling lambat pukul 23.00 WIB. Keterlambatan pengembalian pada pukul 00.00 – 03.00 WIB dikenakan biaya tambahan sebesar 50% dari tarif sewa harian, dan keterlambatan melebihi pukul 03.00 WIB dikenakan biaya tambahan sebesar 100% (dihitung 1 hari sewa tambahan). Apabila keterlambatan mengakibatkan terganggunya jadwal sewa penyewa berikutnya, penyewa wajib memprioritaskan pengembalian sesegera mungkin dan bertanggung jawab atas konsekuensi operasional yang disepakati bersama
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              02. Kerusakan &amp; Kehilangan
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Selama perlengkapan digunakan oleh penyewa, seluruh unit beserta aksesorisnya menjadi tanggung jawab penuh penyewa. Untuk kerusakan yang masih dapat diperbaiki, perbaikan hanya boleh dilakukan di service center resmi atau vendor yang ditunjuk oleh AM Rental, dan seluruh biaya perbaikan menjadi tanggungan penyewa. Untuk kehilangan atau kerusakan berat yang tidak dapat diperbaiki, penyewa wajib mengganti unit dengan barang baru setara atau membayar biaya penggantian sesuai harga pasar terbaru (brand new), paling lambat 7 (tujuh) hari kalender sejak tanggal kerusakan. Apabila melewati batas waktu tersebut, tarif sewa harian dapat terus berjalan hingga penyelesaian tuntas.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              03. Jam Layanan, Ambil Sendiri &amp; Ongkir Kurir
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Gudang AM Rental melayani pengambilan langsung dan pengantaran kurir setiap hari pukul 05.00 – 21.00 WIB, serta penerimaan/penjemputan pengembalian pukul 06.00 – 00.00 WIB, seluruhnya berdasarkan janji temu minimal H-1. Layanan kurir internal AM Rental mencakup radius hingga 60 km dari Jl. Cemara Raya, Blok H, No. 159, Cipondoh, Tangerang, Banten, 15148 dengan tarif dasar Rp50.000 + Rp5.000/km (minimum Rp75.000), Pengiriman atau penjemputan di luar radius 60 km (hingga maksimal 150 km) dapat dilakukan melalui konfirmasi khusus atau menggunakan jasa ekspedisi/kurir pihak ketiga yang disetujui kedua belah pihak.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              04. Cek Kondisi (QC) &amp; Kelengkapan Komponen
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Seluruh unit dan aksesoris akan diperiksa serta diuji fungsi (quality control) bersama saat serah terima dan pengembalian sesuai daftar checklist (termasuk baterai, charger, kabel, dan hard case). Sebagai bukti bersama, AM Rental akan mendokumentasikan kondisi alat beserta nomor seri dalam bentuk foto/video dan mengirimkannya melalui WhatsApp kepada penyewa saat serah terima maupun pengembalian. Penyewa wajib melaporkan kendala teknis (jika ada) maksimal 2 (dua) jam setelah alat diterima; setelah melewati batas tersebut, alat dianggap diterima dalam kondisi baik dan berfungsi normal.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              05. Verifikasi Identitas &amp; Jaminan Penyewaan
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              PIC produksi yang mengambil barang wajib menitipkan KTP asli yang masih berlaku sebagai jaminan saat serah terima. KTP akan kami simpan dengan aman dan langsung dikembalikan begitu alat lolos QC saat pengembalian.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-[#141517]">
              06. Kebijakan Pembatalan, Perubahan Jadwal (Reschedule), &amp; Pengembalian Dana (Refund)
            </h3>
            <p className="text-xs sm:text-sm text-[#52545A]">
              Pesanan yang telah dibayar tidak dapat dibatalkan dan tidak dapat dikembalikan (non-refundable). Penyewa berhak mengajukan 1 (satu) kali perubahan jadwal (reschedule) tanpa biaya tambahan paling lambat H-3 sebelum tanggal sewa, dengan syarat ketersediaan alat pada tanggal pengganti masih tersedia. Pengembalian dana penuh (100%) akan diproses secara otomatis hanya apabila pesanan tidak dapat dipenuhi akibat kendala ketersediaan atau teknis dari pihak AM Rental, setelah konfirmasi langsung kepada penyewa.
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

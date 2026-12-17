import { Calendar, CheckCircle, PackagePlus, ShieldCheck } from 'lucide-react';

export function HowToRentSection() {
  const steps = [
    {
      num: '01',
      title: 'Pilih Tanggal & Kategori Alat',
      desc: 'Tentukan tanggal syuting di bar ketersediaan—bisa berurutan atau pilih tanggal terpisah sesuai jadwalmu. Saring alat berdasarkan departemen (Kamera, Lensa, Lighting, Audio, atau Stunt) biar lebih cepat ketemu.',
      icon: Calendar,
    },
    {
      num: '02',
      title: 'Masukkan Alat ke Tas Kit',
      desc: 'Cek jadwal stok 14 hari ke depan secara real-time, lalu klik "Tambah ke Kit" pada unit satuan atau paket set. Kalau pilih paket set, semua perlengkapan di dalamnya langsung terkunci otomatis.',
      icon: PackagePlus,
    },
    {
      num: '03',
      title: 'Atur Ambil/Antar & Bayar',
      desc: 'Kalau sudah siap, buka Tas Kit di kanan atas buat isi data produksi. Pilih Ambil di Rental (gratis) atau Antar ke Lokasi dengan estimasi ongkir otomatis di peta, lalu bayar pakai BCA VA atau QRIS.',
      icon: ShieldCheck,
    },
    {
      num: '04',
      title: 'Serah Terima & Cek Kondisi (QC)',
      desc: 'Pantau status dan bukti pembayaran langsung di halaman Pesanan. Ambil unit lolos QC di gudang AM Rental Cipondoh, Tangerang, atau terima di lokasi syuting bareng pengecekan checklist tim kami.',
      icon: CheckCircle,
    },
  ];

  return (
    <section
      id="how-to-rent"
      aria-labelledby="how-to-rent-heading"
      className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 pb-6"
    >
      <div className="bg-white border border-[#E2E2DF] rounded-xl p-6 sm:p-8 space-y-6">
        <div className="max-w-2xl space-y-1">
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#B45309]">
            Panduan Sewa
          </span>
          <h2
            id="how-to-rent-heading"
            className="font-display text-2xl font-bold tracking-tight text-[#141517]"
          >
            Cara Sewa Alat di AM Rental
          </h2>
          <p className="text-sm text-[#52545A]">
            Cukup 4 langkah simpel buat amankan kamera, lensa, lighting, audio, sampai perlengkapan stunt untuk produksi kamu.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.num}
                className="bg-[#F7F7F5] border border-[#EAEAE6] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 bg-[#141517] text-white rounded-md">
                      {step.num}
                    </span>
                    <div className="w-8 h-8 rounded-lg bg-white border border-[#E2E2DF] flex items-center justify-center text-[#B45309]">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                  </div>
                  <h3 className="font-display text-base font-semibold text-[#141517]">
                    {step.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#52545A]">
                    {step.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

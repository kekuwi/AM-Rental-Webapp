import { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Mail,
  MapPin,
  MessageCircle,
  Settings,
} from 'lucide-react';
import type { StoreSettings } from '../types/rental';
import { DEFAULT_STORE_SETTINGS } from '../utils/coupons';
import {
  buildDefaultWhatsAppMessage,
  buildWhatsAppUrl,
  formatWhatsAppDisplay,
  normalizeWhatsAppNumber,
} from '../utils/whatsapp';

interface ContactSectionProps {
  storeSettings?: StoreSettings;
  isAdmin?: boolean;
  onConfigureWhatsApp?: () => void;
}

type InquiryTopicId = 'availability' | 'bundle' | 'delivery';

const INQUIRY_TOPICS: Array<{
  id: InquiryTopicId;
  label: string;
  buildMessage: (houseName: string) => string;
}> = [
  {
    id: 'availability',
    label: 'Cek Ketersediaan',
    buildMessage: (houseName) => buildDefaultWhatsAppMessage(houseName),
  },
  {
    id: 'bundle',
    label: 'Konsultasi Paket Set',
    buildMessage: (houseName) =>
      `Halo ${houseName}, saya butuh rekomendasi paket set kamera/lensa/lighting untuk kebutuhan produksi saya.`,
  },
  {
    id: 'delivery',
    label: 'Ongkir & Pengantaran',
    buildMessage: (houseName) =>
      `Halo ${houseName}, saya ingin menanyakan jadwal dan estimasi ongkir pengantaran ke lokasi syuting.`,
  },
];

export function ContactSection({
  storeSettings = DEFAULT_STORE_SETTINGS,
  isAdmin = false,
  onConfigureWhatsApp,
}: ContactSectionProps) {
  const [selectedTopic, setSelectedTopic] = useState<InquiryTopicId>('availability');
  const [copiedNumber, setCopiedNumber] = useState(false);

  const houseName = storeSettings.houseName?.trim() || DEFAULT_STORE_SETTINGS.houseName;
  const normalizedNumber = normalizeWhatsAppNumber(storeSettings.whatsappNumber);
  const displayNumber = formatWhatsAppDisplay(normalizedNumber);

  const activeMessage = useMemo(() => {
    const topic = INQUIRY_TOPICS.find((t) => t.id === selectedTopic) ?? INQUIRY_TOPICS[0];
    return topic.buildMessage(houseName);
  }, [selectedTopic, houseName]);

  const whatsappUrl = useMemo(
    () => buildWhatsAppUrl(normalizedNumber, activeMessage),
    [normalizedNumber, activeMessage],
  );

  const handleCopyNumber = async () => {
    if (!displayNumber) return;
    try {
      await navigator.clipboard.writeText(displayNumber);
      setCopiedNumber(true);
      window.setTimeout(() => setCopiedNumber(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <section
      id="contact"
      aria-labelledby="contact-heading"
      className="scroll-mt-20 max-w-[1320px] mx-auto px-4 sm:px-6 pb-8"
    >
      <div className="bg-white border border-[#E2E2DF] rounded-xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Operational Contact Details */}
        <div className="lg:col-span-7 space-y-5">
          <div className="space-y-1.5 max-w-xl">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#B45309]">
              Kontak &amp; Konsultasi
            </span>
            <h2
              id="contact-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#141517]"
            >
              Hubungi Tim {houseName}
            </h2>
            <p className="text-sm text-[#52545A] leading-relaxed">
              Ada pertanyaan soal ketersediaan unit, rekomendasi paket set produksi, atau jadwal pengantaran? Langsung hubungi tim operasional kami melalui WhatsApp.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div className="bg-[#F7F7F5] border border-[#EAEAE6] rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#E2E2DF] flex items-center justify-center text-[#B45309] shrink-0">
                <Clock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-[#141517]">Jam Layanan</div>
                <p className="text-xs text-[#52545A] leading-relaxed">
                  {storeSettings.operatingHours}
                </p>
              </div>
            </div>

            <div className="bg-[#F7F7F5] border border-[#EAEAE6] rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#E2E2DF] flex items-center justify-center text-[#B45309] shrink-0">
                <Mail className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-[#141517]">Email Operasional</div>
                <a
                  href={`mailto:${storeSettings.supportEmail}`}
                  className="text-xs text-[#52545A] hover:text-[#141517] hover:underline break-all"
                >
                  {storeSettings.supportEmail}
                </a>
              </div>
            </div>

            <div className="sm:col-span-2 bg-[#F7F7F5] border border-[#EAEAE6] rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#E2E2DF] flex items-center justify-center text-[#B45309] shrink-0">
                <MapPin className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-[#141517]">Alamat Gudang &amp; Prep Bay</div>
                <p className="text-xs text-[#52545A] leading-relaxed">
                  {storeSettings.address}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right: WhatsApp Direct Chat Card */}
        <div className="lg:col-span-5 bg-[#FAFAF8] border border-[#E2E2DF] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#047857] shrink-0">
              <MessageCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-[#141517]">
                WhatsApp Admin
              </h3>
              {displayNumber ? (
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-sm font-mono font-semibold text-[#141517] tabular-nums">
                    {displayNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyNumber()}
                    aria-label="Salin nomor WhatsApp"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#52545A] hover:text-[#141517] rounded hover:bg-[#EFEFED] transition-colors"
                  >
                    {copiedNumber ? (
                      <>
                        <Check className="w-3 h-3 text-[#047857]" aria-hidden="true" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-[#686A70] mt-0.5">
                  Nomor WhatsApp belum diatur oleh admin.
                </p>
              )}
            </div>
          </div>

          {whatsappUrl ? (
            <>
              <div className="space-y-2">
                <div className="text-[11px] font-mono font-semibold uppercase tracking-wide text-[#686A70]">
                  Pilih Topik Pesan
                </div>
                <div
                  role="radiogroup"
                  aria-label="Topik pesan WhatsApp"
                  className="flex flex-wrap gap-1.5"
                >
                  {INQUIRY_TOPICS.map((topic) => {
                    const isSelected = selectedTopic === topic.id;
                    return (
                      <button
                        key={topic.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => setSelectedTopic(topic.id)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          isSelected
                            ? 'bg-[#141517] text-white border-[#141517]'
                            : 'bg-white text-[#52545A] border-[#D8D8D4] hover:border-[#141517] hover:text-[#141517]'
                        }`}
                      >
                        {topic.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white border border-[#EAEAE6] rounded-lg px-3.5 py-2.5 text-xs text-[#52545A] leading-relaxed">
                “{activeMessage}”
              </div>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold bg-[#047857] text-white rounded-lg hover:bg-[#065F46] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#047857]"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                <span>Chat via WhatsApp</span>
              </a>
            </>
          ) : (
            <div className="space-y-3 pt-1">
              <p className="text-xs text-[#52545A] leading-relaxed">
                {isAdmin
                  ? 'Tambahkan nomor WhatsApp resmi di Dashboard Admin → Pengaturan agar tombol chat langsung aktif untuk semua penyewa.'
                  : `Sementara itu, silakan hubungi tim kami melalui email operasional ${storeSettings.supportEmail}.`}
              </p>
              {isAdmin && onConfigureWhatsApp ? (
                <button
                  type="button"
                  onClick={onConfigureWhatsApp}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Atur Nomor WhatsApp</span>
                </button>
              ) : (
                <a
                  href={`mailto:${storeSettings.supportEmail}`}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Kirim Email Operasional</span>
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

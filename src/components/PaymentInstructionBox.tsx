import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import QRCode from 'qrcode';
import type { BookingRecord } from '../types/rental';
import { isHoldExpired } from '../utils/availability';
import { isSafeHttpsImageUrl } from '../utils/catalogEditor';

interface PaymentInstructionBoxProps {
  booking: BookingRecord;
  nowMs: number;
  compact?: boolean;
  onRefreshPaymentStatus?: (bookingId: string) => Promise<unknown>;
}

export function PaymentInstructionBox({
  booking,
  nowMs,
  compact = false,
  onRefreshPaymentStatus,
}: PaymentInstructionBoxProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedVa, setCopiedVa] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    if (!booking.qrString) {
      setQrDataUrl(null);
      return;
    }

    QRCode.toDataURL(booking.qrString, {
      width: compact ? 168 : 216,
      margin: 2,
      color: {
        dark: '#141517',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [booking.qrString, compact]);

  const isGatewayMethod =
    booking.paymentMethod === 'bank_transfer' || booking.paymentMethod === 'qris';
  if (!isGatewayMethod) return null;

  const expired = isHoldExpired(booking, nowMs) || booking.paymentStatus === 'expired';
  const isPaid = booking.paymentStatus === 'paid';
  const isFailed = booking.paymentStatus === 'failed';
  const safeQrImageUrl = isSafeHttpsImageUrl(booking.qrImageUrl)
    ? booking.qrImageUrl.trim()
    : null;
  const hasInstructions = Boolean(
    booking.vaNumber || booking.qrString || safeQrImageUrl,
  );
  const qrSrc = qrDataUrl ?? safeQrImageUrl;

  const statusBadge = isPaid
    ? { label: 'Lunas · Dikonfirmasi Midtrans', cls: 'bg-[#D1FAE5] text-[#065F46]' }
    : expired
      ? { label: 'Pembayaran Kedaluwarsa', cls: 'bg-[#F3F4F6] text-[#4B5563]' }
      : isFailed
        ? { label: 'Pembayaran Gagal', cls: 'bg-[#FEE2E2] text-[#991B1B]' }
        : { label: 'Menunggu Pembayaran Midtrans', cls: 'bg-[#FEF3C7] text-[#92400E]' };

  const handleCopyVa = async () => {
    if (!booking.vaNumber) return;
    try {
      await navigator.clipboard.writeText(booking.vaNumber);
      setCopiedVa(true);
      window.setTimeout(() => setCopiedVa(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleRefresh = async () => {
    if (!onRefreshPaymentStatus || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshPaymentStatus(booking.id);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div
      className={`rounded-lg border border-[#D8D8D4] bg-white ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-mono uppercase tracking-wide text-[#52545A]">
          Midtrans {booking.paymentGatewayMode === 'production' ? 'Langsung' : 'Sandbox'}
        </span>
        <span
          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusBadge.cls}`}
        >
          {statusBadge.label}
        </span>
      </div>

      {booking.paymentMethod === 'bank_transfer' && booking.vaNumber && (
        <div className="bg-[#F7F7F5] border border-[#EAEAE6] rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-[#52545A]">
              {booking.vaBank ?? 'BCA'} Virtual Account
            </div>
            <div
              data-testid={`bca-va-${booking.id}`}
              className="text-base font-mono font-bold tracking-wider text-[#141517] select-all"
            >
              {booking.vaNumber}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyVa()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#D8D8D4] rounded-md text-[#141517] hover:bg-[#F7F7F5] transition-colors"
          >
            {copiedVa ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#047857]" />
                Tersalin
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Salin VA
              </>
            )}
          </button>
        </div>
      )}

      {booking.paymentMethod === 'qris' && qrSrc && !isPaid && !expired && (
        <div className="bg-[#F7F7F5] border border-[#EAEAE6] rounded-lg p-3 text-center space-y-2">
          <img
            src={qrSrc}
            alt="Kode pembayaran QRIS"
            className={`${
              compact ? 'w-36 h-36' : 'w-48 h-48'
            } mx-auto rounded-lg border border-[#E2E2DF] bg-white p-1.5`}
          />
          <p className="text-[11px] text-[#52545A]">
            Pindai dengan BCA mobile, GoPay, OVO, DANA, ShopeePay, atau aplikasi QRIS lainnya
          </p>
        </div>
      )}

      {booking.paymentMessage && !hasInstructions && !isPaid && (
        <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          {booking.paymentMessage}
        </div>
      )}

      {hasInstructions && !isPaid && !expired && onRefreshPaymentStatus && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-[#686A70]">
            Cek otomatis setiap 5 dtk
          </span>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#141517] text-white rounded-md hover:bg-[#2A2C30] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Memeriksa...' : 'Cek Status Pembayaran'}
          </button>
        </div>
      )}
    </div>
  );
}

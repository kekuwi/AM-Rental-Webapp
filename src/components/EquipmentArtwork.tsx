import { useState } from 'react';
import { EQUIPMENT_IMAGE_PATHS } from '../data/seedCatalog';
import { resolveEquipmentImageSrc } from '../utils/catalogEditor';

interface EquipmentArtworkProps {
  imageKey: string;
  title: string;
  sku: string;
  compact?: boolean;
  className?: string;
  onImageError?: () => void;
  onImageLoad?: () => void;
}

function TechnicalSchematic({
  imageKey,
  sku,
  title,
  compact = false,
}: {
  imageKey: string;
  sku: string;
  title: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`w-full h-full bg-[#EFEFED] flex flex-col justify-between select-none relative overflow-hidden ${
        compact ? 'p-1.5 justify-center items-center' : 'p-4'
      }`}
      aria-label={`Skema teknis ${title}`}
    >
      {!compact && (
        <div className="flex items-center justify-between text-[11px] font-mono text-[#686A70]">
          <span>{sku}</span>
          <span>SPESIFIKASI CAD</span>
        </div>
      )}
      <div className={`flex items-center justify-center flex-1 ${compact ? '' : 'py-2'}`}>
        {imageKey === 'schematic_gimbal' && (
          <svg viewBox="0 0 180 110" className={compact ? 'w-12 h-8 stroke-[#141517]' : 'w-36 h-24 stroke-[#141517]'} fill="none" strokeWidth="1.75">
            <circle cx="90" cy="55" r="40" strokeDasharray="3 3" stroke="#8A8D94" />
            <path d="M35 55 C35 25, 145 25, 145 55" strokeWidth="2.5" />
            <rect x="70" y="42" width="40" height="28" rx="3" fill="#FFFFFF" />
            <circle cx="90" cy="56" r="9" />
            <path d="M90 15 V42 M62 85 L90 70 L118 85" strokeLinecap="round" />
            <circle cx="35" cy="55" r="5" fill="#B45309" stroke="none" />
            <circle cx="145" cy="55" r="5" fill="#B45309" stroke="none" />
          </svg>
        )}
        {imageKey === 'schematic_wireless' && (
          <svg viewBox="0 0 180 110" className={compact ? 'w-12 h-8 stroke-[#141517]' : 'w-36 h-24 stroke-[#141517]'} fill="none" strokeWidth="1.75">
            <rect x="28" y="38" width="38" height="48" rx="3" fill="#FFFFFF" />
            <rect x="114" y="38" width="38" height="48" rx="3" fill="#FFFFFF" />
            <line x1="38" y1="38" x2="38" y2="16" strokeLinecap="round" />
            <line x1="56" y1="38" x2="56" y2="16" strokeLinecap="round" />
            <line x1="124" y1="38" x2="124" y2="16" strokeLinecap="round" />
            <line x1="142" y1="38" x2="142" y2="16" strokeLinecap="round" />
            <path d="M74 48 Q90 36 106 48" stroke="#B45309" strokeLinecap="round" />
            <path d="M78 58 Q90 48 102 58" stroke="#B45309" strokeLinecap="round" />
            <circle cx="90" cy="68" r="3" fill="#B45309" stroke="none" />
          </svg>
        )}
        {imageKey === 'schematic_power' && (
          <svg viewBox="0 0 180 110" className={compact ? 'w-12 h-8 stroke-[#141517]' : 'w-36 h-24 stroke-[#141517]'} fill="none" strokeWidth="1.75">
            <rect x="30" y="24" width="34" height="62" rx="3" fill="#FFFFFF" />
            <rect x="73" y="24" width="34" height="62" rx="3" fill="#FFFFFF" />
            <rect x="116" y="24" width="34" height="62" rx="3" fill="#FFFFFF" />
            <line x1="38" y1="38" x2="56" y2="38" stroke="#B45309" strokeWidth="2.5" />
            <line x1="81" y1="38" x2="99" y2="38" stroke="#B45309" strokeWidth="2.5" />
            <line x1="124" y1="38" x2="142" y2="38" stroke="#B45309" strokeWidth="2.5" />
            <rect x="38" y="48" width="18" height="24" rx="1" stroke="#8A8D94" />
            <rect x="81" y="48" width="18" height="24" rx="1" stroke="#8A8D94" />
            <rect x="124" y="48" width="18" height="24" rx="1" stroke="#8A8D94" />
          </svg>
        )}
        {(imageKey === 'schematic_audio' || !imageKey.startsWith('schematic_') || imageKey === 'schematic_fallback') &&
          imageKey !== 'schematic_gimbal' &&
          imageKey !== 'schematic_wireless' &&
          imageKey !== 'schematic_power' && (
            <svg viewBox="0 0 180 110" className={compact ? 'w-12 h-8 stroke-[#141517]' : 'w-36 h-24 stroke-[#141517]'} fill="none" strokeWidth="1.75">
              <ellipse cx="90" cy="56" rx="54" ry="22" fill="#FFFFFF" />
              <line x1="22" y1="56" x2="158" y2="56" stroke="#8A8D94" strokeDasharray="3 3" />
              <rect x="52" y="49" width="76" height="14" rx="7" stroke="#141517" fill="#EFEFED" />
              <line x1="128" y1="52" x2="144" y2="52" stroke="#B45309" strokeWidth="2" />
              <line x1="128" y1="60" x2="144" y2="60" stroke="#B45309" strokeWidth="2" />
              <path d="M58 88 L90 78 L122 88" strokeLinecap="round" />
            </svg>
          )}
      </div>
      {!compact && (
        <div className="flex items-center justify-between text-[11px] font-mono text-[#686A70] border-t border-[#DFDFDC] pt-2">
          <span>TERVERIFIKASI</span>
          <span>LOLOS QC</span>
        </div>
      )}
    </div>
  );
}

export function EquipmentArtwork({
  imageKey,
  title,
  sku,
  compact = false,
  className = '',
  onImageError,
  onImageLoad,
}: EquipmentArtworkProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photoPath = resolveEquipmentImageSrc(imageKey, EQUIPMENT_IMAGE_PATHS);
  const imgFailed = Boolean(photoPath && failedSrc === photoPath);

  if (!photoPath || imgFailed) {
    return (
      <div className={`w-full h-full ${className}`}>
        <TechnicalSchematic imageKey={imageKey} sku={sku} title={title} compact={compact} />
      </div>
    );
  }

  return (
    <div className={`w-full h-full bg-[#EFEFED] overflow-hidden ${className}`}>
      <img
        src={photoPath}
        alt={title}
        referrerPolicy="no-referrer"
        onLoad={() => {
          if (failedSrc === photoPath) setFailedSrc(null);
          onImageLoad?.();
        }}
        onError={() => {
          setFailedSrc(photoPath);
          onImageError?.();
        }}
        className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
      />
    </div>
  );
}

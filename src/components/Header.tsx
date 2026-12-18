import type { User } from 'firebase/auth';

interface HeaderProps {
  activeSection: 'catalog' | 'timeline' | 'bookings' | 'contact' | 'terms';
  activePage?: 'storefront' | 'admin';
  onNavigate: (section: 'catalog' | 'timeline' | 'bookings' | 'contact' | 'terms') => void;
  onOpenAdmin?: () => void;
  kitCount: number;
  onOpenKit: () => void;
  user: User | null;
  isAdmin: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function Header({
  activeSection,
  activePage = 'storefront',
  onNavigate,
  onOpenAdmin,
  kitCount,
  onOpenKit,
  user,
  isAdmin,
  onSignIn,
  onSignOut,
}: HeaderProps) {
  const navItems: Array<{
    id: 'catalog' | 'timeline' | 'bookings' | 'contact' | 'terms';
    label: string;
  }> = [
    { id: 'catalog', label: 'Katalog' },
    { id: 'timeline', label: 'Ketersediaan' },
    { id: 'bookings', label: 'Pesanan' },
    { id: 'contact', label: 'Kontak' },
    { id: 'terms', label: 'Syarat & Ketentuan' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-[#F7F7F5]/95 backdrop-blur-sm border-b border-[#E2E2DF]">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#catalog"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('catalog');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#141517] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B45309]"
        >
          AM Rental
        </a>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav aria-label="Navigasi utama" className="hidden md:flex items-center gap-6">
          {navItems.map((item) => {
            const isActive = activePage === 'storefront' && activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B45309] ${
                  isActive
                    ? 'text-[#141517] border-[#B45309]'
                    : 'text-[#52545A] border-transparent hover:text-[#141517]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {isAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B45309] ${
                activePage === 'admin'
                  ? 'text-[#141517] border-[#B45309]'
                  : 'text-[#B45309] border-transparent hover:text-[#92400E]'
              }`}
            >
              Dashboard Admin
            </button>
          )}
        </nav>

        {/* Zone 3: Account Sync & Kit Bag Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          {user ? (
            <>
              <span className="hidden sm:inline text-xs text-[#52545A] truncate max-w-[160px]">
                {user.displayName || user.email}
                {isAdmin ? ' · Admin' : ''}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="px-3 py-2 text-xs sm:text-sm font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
              >
                Keluar
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              aria-label="Masuk untuk sinkronisasi pesanan dan akses admin"
              className="px-3 py-2 text-xs sm:text-sm font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#EFEFED] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
            >
              Masuk
            </button>
          )}

          <button
            type="button"
            onClick={onOpenKit}
            aria-label={`Buka Tas Kit (${kitCount} item)`}
            className="px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium bg-[#141517] text-white rounded-lg hover:bg-[#2A2C30] transition-colors whitespace-nowrap shrink-0 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
          >
            Tas Kit ({kitCount})
          </button>
        </div>
      </div>
    </header>
  );
}

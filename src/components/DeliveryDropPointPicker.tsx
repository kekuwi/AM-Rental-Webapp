import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { LocateFixed, MapPin, Navigation, Search, AlertTriangle } from 'lucide-react';
import {
  isMapsQuotaError,
  useAutocompleteSuggestions,
} from '../hooks/useAutocompleteSuggestions';
import { formatRupiah } from '../utils/availability';
import {
  calculateDeliveryFeeFromDistanceKm,
  computeHaversineKm,
  DELIVERY_BASE_FEE_IDR,
  DELIVERY_PER_KM_FEE_IDR,
  formatDurationMinutesLabel,
  MAX_DELIVERY_DISTANCE_KM,
  STUDIO_ORIGIN,
} from '../utils/delivery';

export interface DeliveryDropPointSelection {
  lat: number;
  lng: number;
  address: string;
  distanceKm: number;
  durationMinutes?: number;
  feeIdr: number;
  routeSource: 'routes_api' | 'haversine_fallback';
}

interface DeliveryDropPointPickerProps {
  value: DeliveryDropPointSelection | null;
  deliveryNotes: string;
  error?: string;
  onChange: (next: DeliveryDropPointSelection | null) => void;
  onChangeNotes: (notes: string) => void;
  idPrefix?: string;
  title?: string;
  pointActionNoun?: string;
  feeRowLabel?: string;
  emptyMessage?: string;
  addressLabel?: string;
  addressPlaceholder?: string;
  notesLabel?: string;
  notesPlaceholder?: string;
  outOfRadiusMessage?: string;
  quickFillLabel?: string;
  onQuickFill?: () => void;
}

type ComputeRoutesPromise = ReturnType<
  typeof google.maps.routes.Route.computeRoutes
>;

function DeliveryRouteLayer({
  originLat,
  originLng,
  destLat,
  destLng,
  onRouteResolved,
}: {
  originLat: number;
  originLng: number;
  destLat: number | null;
  destLng: number | null;
  onRouteResolved: (result: {
    distanceKm: number;
    durationMinutes?: number;
    routeSource: 'routes_api' | 'haversine_fallback';
  }) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ComputeRoutesPromise;
  } | null>(null);
  const onRouteResolvedRef = useRef(onRouteResolved);

  useEffect(() => {
    onRouteResolvedRef.current = onRouteResolved;
  });

  useEffect(() => {
    if (!routesLib || !map || destLat === null || destLng === null) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      return;
    }

    const requestKey = `${originLat},${originLng}->${destLat},${destLng}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const route = routes?.[0];
        if (!route) {
          const fallbackKm = computeHaversineKm(
            { lat: originLat, lng: originLng },
            { lat: destLat, lng: destLng },
          );
          onRouteResolvedRef.current({
            distanceKm: fallbackKm,
            routeSource: 'haversine_fallback',
          });
          return;
        }

        const newPolylines = route.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#B45309',
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (route.viewport) {
          map.fitBounds(route.viewport, 48);
        }

        const distanceMeters =
          typeof route.distanceMeters === 'number' && Number.isFinite(route.distanceMeters)
            ? route.distanceMeters
            : null;
        const durationMillis =
          typeof route.durationMillis === 'number' && Number.isFinite(route.durationMillis)
            ? route.durationMillis
            : null;

        const distanceKm =
          distanceMeters !== null
            ? Math.round((distanceMeters / 1000) * 10) / 10
            : computeHaversineKm(
                { lat: originLat, lng: originLng },
                { lat: destLat, lng: destLng },
              );

        onRouteResolvedRef.current({
          distanceKm,
          durationMinutes:
            durationMillis !== null ? Math.max(1, Math.round(durationMillis / 60_000)) : undefined,
          routeSource: distanceMeters !== null ? 'routes_api' : 'haversine_fallback',
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        if (isMapsQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        const fallbackKm = computeHaversineKm(
          { lat: originLat, lng: originLng },
          { lat: destLat, lng: destLng },
        );
        onRouteResolvedRef.current({
          distanceKm: fallbackKm,
          routeSource: 'haversine_fallback',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originLat, originLng, destLat, destLng]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

function InteractiveMapInner({
  value,
  draftAddress,
  idPrefix,
  pointActionNoun,
  addressLabel,
  addressPlaceholder,
  onSelectPoint,
  onChangeAddress,
}: {
  value: DeliveryDropPointSelection | null;
  draftAddress: string;
  idPrefix: string;
  pointActionNoun: string;
  addressLabel: string;
  addressPlaceholder: string;
  onSelectPoint: (
    lat: number,
    lng: number,
    addressOverride?: string,
  ) => void;
  onChangeAddress: (address: string) => void;
}) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [placeFetchError, setPlaceFetchError] = useState<string | null>(null);

  const autocompleteOptions = useMemo(
    () => ({
      includedRegionCodes: ['id'],
      language: 'id',
      region: 'ID',
      locationBias: {
        center: { lat: STUDIO_ORIGIN.lat, lng: STUDIO_ORIGIN.lng },
        radius: 50_000,
      },
    }),
    [],
  );

  const { suggestions, isLoading, error: acError, retry, resetSession } =
    useAutocompleteSuggestions(searchQuery, autocompleteOptions);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      setPlaceFetchError(null);
      const pred = suggestion.placePrediction;
      const place = pred.toPlace();
      try {
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });
        const loc = place.location;
        if (!loc) {
          setPlaceFetchError('Lokasi tidak memiliki koordinat peta. Silakan klik titik langsung pada peta.');
          return;
        }
        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        const label =
          [place.displayName, place.formattedAddress]
            .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
            .join(' — ') || pred.text.text;

        setSearchQuery(label.slice(0, 120));
        setDropdownOpen(false);
        onSelectPoint(lat, lng, label.slice(0, 240));
        resetSession();

        if (map) {
          if (place.viewport) {
            map.fitBounds(place.viewport, 48);
          } else {
            map.panTo({ lat, lng });
            map.setZoom(14);
          }
        }
      } catch (err) {
        if (isMapsQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setPlaceFetchError('Gagal memuat detail alamat. Anda tetap bisa klik langsung di peta.');
      }
    },
    [placesLib, map, onSelectPoint, resetSession],
  );

  const handleUseCurrentLocation = () => {
    setGpsError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Browser tidak mendukung geolokasi.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        const coordAddr =
          value?.address && !value.address.startsWith('Titik Peta')
            ? value.address
            : `Lokasi Saya (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        onSelectPoint(lat, lng, coordAddr);
        if (map) {
          map.panTo({ lat, lng });
          map.setZoom(14);
        }
      },
      () => {
        setLocatingGps(false);
        setGpsError('Izin lokasi ditolak atau tidak tersedia. Klik langsung pada peta untuk menentukan drop point.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  return (
    <div className="space-y-3">
      {/* Address Search Bar (Places API New) */}
      <div className="relative">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#686A70] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label={`Cari alamat atau lokasi ${pointActionNoun}`}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setDropdownOpen(true);
                setPlaceFetchError(null);
              }}
              onFocus={() => setDropdownOpen(true)}
              placeholder="Cari jalan, studio, atau gedung..."
              className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
            />
          </div>
          <button
            type="button"
            disabled={locatingGps}
            onClick={handleUseCurrentLocation}
            title="Gunakan Lokasi Saat Ini"
            className="h-9 px-2.5 text-xs font-medium border border-[#D8D8D4] bg-white text-[#141517] rounded-lg hover:bg-[#F7F7F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <LocateFixed className="w-3.5 h-3.5 text-[#B45309]" />
            <span>{locatingGps ? 'Mencari...' : 'Lokasi Saya'}</span>
          </button>
        </div>

        {dropdownOpen && (suggestions.length > 0 || isLoading || acError) && (
          <div className="absolute left-0 right-0 mt-1 z-30 bg-white border border-[#D8D8D4] rounded-lg shadow-lg max-h-52 overflow-y-auto">
            {isLoading && (
              <div className="px-3 py-2 text-xs text-[#686A70]">Mencari alamat...</div>
            )}
            {acError && (
              <div className="px-3 py-2 text-xs text-[#B91C1C] flex items-center justify-between gap-2">
                <span>Pencarian alamat gagal. Klik langsung pada peta atau coba lagi.</span>
                <button
                  type="button"
                  onClick={retry}
                  className="font-semibold underline whitespace-nowrap"
                >
                  Coba lagi
                </button>
              </div>
            )}
            {suggestions.map((s) => {
              const pred = s.placePrediction;
              if (!pred) return null;
              return (
                <button
                  key={pred.placeId || pred.text.text}
                  type="button"
                  onClick={() => void handleSelectSuggestion(s)}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-[#FFFBEB] border-b last:border-b-0 border-[#EAEAE6] flex items-start gap-2"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#B45309] mt-0.5 shrink-0" />
                  <span className="text-[#141517]">{pred.text.text}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {gpsError && <p className="text-[11px] text-[#B45309]">{gpsError}</p>}
      {placeFetchError && <p className="text-[11px] text-[#B45309]">{placeFetchError}</p>}

      {/* Interactive Map Canvas (explicit non-zero height CF2) */}
      <div
        data-testid={`${idPrefix}-map-container`}
        className="relative w-full h-[260px] sm:h-[290px] rounded-xl overflow-hidden border border-[#D8D8D4] bg-[#EFEFED]"
      >
        <GoogleMap
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={{ lat: STUDIO_ORIGIN.lat, lng: STUDIO_ORIGIN.lng }}
          defaultZoom={12}
          gestureHandling="greedy"
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          onClick={(e) => {
            const ll = e.detail.latLng;
            if (!ll) return;
            setDropdownOpen(false);
            const lat = Math.round(ll.lat * 1_000_000) / 1_000_000;
            const lng = Math.round(ll.lng * 1_000_000) / 1_000_000;
            onSelectPoint(lat, lng);
          }}
        >
          {/* Studio Origin Marker */}
          <AdvancedMarker
            position={{ lat: STUDIO_ORIGIN.lat, lng: STUDIO_ORIGIN.lng }}
            title={`${STUDIO_ORIGIN.name} (${STUDIO_ORIGIN.address})`}
          >
            <Pin
              background="#141517"
              borderColor="#141517"
              glyphColor="#F59E0B"
            />
          </AdvancedMarker>

          {/* User Selected Point Marker (Draggable) */}
          {value && (
            <AdvancedMarker
              position={{ lat: value.lat, lng: value.lng }}
              draggable
              title={`Titik ${pointActionNoun} (seret untuk geser)`}
              onDragEnd={(e) => {
                const ll = e.latLng;
                if (!ll) return;
                const lat = Math.round(ll.lat() * 1_000_000) / 1_000_000;
                const lng = Math.round(ll.lng() * 1_000_000) / 1_000_000;
                onSelectPoint(lat, lng);
              }}
            >
              <Pin
                background="#B45309"
                borderColor="#FFFFFF"
                glyphColor="#FFFFFF"
              />
            </AdvancedMarker>
          )}

          <DeliveryRouteBridge
            value={value}
            onSelectPoint={onSelectPoint}
          />
        </GoogleMap>
      </div>
      <p className="text-[11px] text-[#52545A]">
        Klik peta atau seret pin oranye untuk menentukan titik {pointActionNoun}.
      </p>

      {/* Editable Address & Coordinate Detail */}
      <div>
        <label
          htmlFor={`${idPrefix}-address-input`}
          className="block text-xs font-medium text-[#52545A] mb-1"
        >
          {addressLabel}
        </label>
        <input
          id={`${idPrefix}-address-input`}
          type="text"
          maxLength={240}
          value={value ? value.address : draftAddress}
          onChange={(e) => onChangeAddress(e.target.value)}
          placeholder={addressPlaceholder}
          className="w-full h-9 px-3 text-xs bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
        />
      </div>
    </div>
  );
}

function DeliveryRouteBridge({
  value,
  onSelectPoint,
}: {
  value: DeliveryDropPointSelection | null;
  onSelectPoint: (
    lat: number,
    lng: number,
    addressOverride?: string,
    routeMeta?: {
      distanceKm: number;
      durationMinutes?: number;
      routeSource: 'routes_api' | 'haversine_fallback';
    },
  ) => void;
}) {
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  });

  const handleResolved = useCallback(
    (result: {
      distanceKm: number;
      durationMinutes?: number;
      routeSource: 'routes_api' | 'haversine_fallback';
    }) => {
      const curr = valueRef.current;
      if (!curr) return;
      onSelectPoint(curr.lat, curr.lng, curr.address, result);
    },
    [onSelectPoint],
  );

  return (
    <DeliveryRouteLayer
      originLat={STUDIO_ORIGIN.lat}
      originLng={STUDIO_ORIGIN.lng}
      destLat={value ? value.lat : null}
      destLng={value ? value.lng : null}
      onRouteResolved={handleResolved}
    />
  );
}

export function DeliveryDropPointPicker({
  value,
  deliveryNotes,
  error,
  onChange,
  onChangeNotes,
  idPrefix = 'delivery',
  title = 'Pilih Titik Drop Point Pengantaran',
  pointActionNoun = 'drop point',
  feeRowLabel = 'Biaya Pengiriman (Delivery)',
  emptyMessage = 'Belum ada titik drop point dipilih. Cari alamat di atas atau klik lokasi tujuan di peta untuk menghitung biaya pengiriman.',
  addressLabel = 'Alamat Lengkap / Lokasi Drop Point',
  addressPlaceholder = 'Cari di atas atau klik peta, lalu lengkapi detail lokasi/lantai...',
  notesLabel = 'Catatan Lokasi / Loading Dock (Opsional)',
  notesPlaceholder = 'cth. Gerbang Barat Studio, hubungi Koord Lapangan saat tiba',
  outOfRadiusMessage = `Jarak melebihi radius pengiriman maksimal ${MAX_DELIVERY_DISTANCE_KM} km. Silakan pilih titik lebih dekat atau gunakan Ambil di Rental.`,
  quickFillLabel,
  onQuickFill,
}: DeliveryDropPointPickerProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [draftAddress, setDraftAddress] = useState('');
  const latestAddressRef = useRef(value?.address ?? '');
  useEffect(() => {
    latestAddressRef.current = value?.address ?? draftAddress;
  }, [value?.address, draftAddress]);

  const handleSelectPoint = useCallback(
    (
      lat: number,
      lng: number,
      addressOverride?: string,
      routeMeta?: {
        distanceKm: number;
        durationMinutes?: number;
        routeSource: 'routes_api' | 'haversine_fallback';
      },
    ) => {
      const distanceKm =
        routeMeta?.distanceKm ?? computeHaversineKm(STUDIO_ORIGIN, { lat, lng });
      const feeIdr = calculateDeliveryFeeFromDistanceKm(distanceKm);
      const currentAddr = latestAddressRef.current;
      const defaultCoordAddr = `Titik Peta (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      const resolvedAddr =
        addressOverride !== undefined
          ? addressOverride
          : currentAddr && !currentAddr.startsWith('Titik Peta (')
            ? currentAddr
            : defaultCoordAddr;

      onChange({
        lat,
        lng,
        address: resolvedAddr,
        distanceKm,
        durationMinutes: routeMeta?.durationMinutes,
        feeIdr,
        routeSource: routeMeta?.routeSource ?? 'haversine_fallback',
      });
    },
    [onChange],
  );

  const handleChangeAddress = useCallback(
    (nextAddress: string) => {
      if (!value) {
        setDraftAddress(nextAddress);
        return;
      }
      onChange({
        ...value,
        address: nextAddress,
      });
    },
    [value, onChange],
  );

  const outOfRadius =
    value !== null && value.distanceKm > MAX_DELIVERY_DISTANCE_KM;

  return (
    <div className="bg-[#F7F7F5] border border-[#E2E2DF] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#141517] flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5 text-[#B45309]" />
            <span>{title}</span>
          </div>
          <p className="text-[11px] text-[#52545A] mt-0.5">
            Basis titik: {STUDIO_ORIGIN.name} · Tarif {formatRupiah(DELIVERY_BASE_FEE_IDR)} +{' '}
            {formatRupiah(DELIVERY_PER_KM_FEE_IDR)}/km (maks {MAX_DELIVERY_DISTANCE_KM} km)
          </p>
        </div>
        {quickFillLabel && onQuickFill && (
          <button
            type="button"
            onClick={onQuickFill}
            className="text-[11px] font-semibold text-[#B45309] hover:text-[#92400E] underline whitespace-nowrap"
          >
            {quickFillLabel}
          </button>
        )}
      </div>

      {apiKey ? (
        <APIProvider
          apiKey={apiKey}
          language="id"
          region="ID"
          libraries={['places', 'routes']}
        >
          <InteractiveMapInner
            value={value}
            draftAddress={draftAddress}
            idPrefix={idPrefix}
            pointActionNoun={pointActionNoun}
            addressLabel={addressLabel}
            addressPlaceholder={addressPlaceholder}
            onSelectPoint={handleSelectPoint}
            onChangeAddress={handleChangeAddress}
          />
        </APIProvider>
      ) : (
        <div className="space-y-3">
          <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]">
            Kunci API Google Maps belum dikonfigurasi pada environment build ini. Masukkan alamat lokasi {pointActionNoun} Anda.
          </div>
          <input
            id={`${idPrefix}-address-input`}
            type="text"
            maxLength={240}
            value={value ? value.address : draftAddress}
            onChange={(e) => handleChangeAddress(e.target.value)}
            placeholder={addressPlaceholder}
            className="w-full h-9 px-3 text-xs bg-white border border-[#D8D8D4] rounded-lg"
          />
        </div>
      )}

      {/* Distance & Fee Calculation Card */}
      {value ? (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1 ${
            outOfRadius
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              : 'bg-white border-[#E2E2DF] text-[#141517]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#52545A]">
              Jarak dari {STUDIO_ORIGIN.name}
            </span>
            <span className="font-mono font-semibold tabular-nums">
              {value.distanceKm.toFixed(1)} km
              {value.durationMinutes ? ` (${formatDurationMinutesLabel(value.durationMinutes)})` : ''}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#52545A]">{feeRowLabel}</span>
            <span className="font-mono font-bold tabular-nums text-[#B45309]">
              {formatRupiah(value.feeIdr)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#686A70]">
            <span>
              Koordinat: {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
            </span>
            <span>
              {value.routeSource === 'routes_api' ? 'Rute Google Maps' : 'Estimasi jarak'}
            </span>
          </div>
          {outOfRadius && (
            <div className="pt-1 flex items-start gap-1.5 text-[11px] font-medium text-[#991B1B]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{outOfRadiusMessage}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-[#D8D8D4] bg-white px-3.5 py-2.5 text-xs text-[#686A70]">
          {emptyMessage}
        </div>
      )}

      <div>
        <label
          htmlFor={`${idPrefix}-notes-input`}
          className="block text-xs font-medium text-[#52545A] mb-1"
        >
          {notesLabel}
        </label>
        <input
          id={`${idPrefix}-notes-input`}
          type="text"
          maxLength={200}
          value={deliveryNotes}
          onChange={(e) => onChangeNotes(e.target.value)}
          placeholder={notesPlaceholder}
          className="w-full h-9 px-3 text-xs bg-white border border-[#D8D8D4] rounded-lg focus-visible:outline-2 focus-visible:outline-[#B45309]"
        />
      </div>

      {error && (
        <p role="alert" className="text-xs text-[#B91C1C] font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

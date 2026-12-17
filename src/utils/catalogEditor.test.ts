import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDeleteCategory,
  canDeleteEquipment,
  detectImageMode,
  EQUIPMENT_UNIT_TYPES,
  formatCatalogErrorMessage,
  getDefaultCategory,
  getStockUnitLabel,
  isEquipmentRentable,
  isSafeHttpsImageUrl,
  isValidEquipmentImageSource,
  isValidEquipmentUnitType,
  isVerifiedHouseAdmin,
  MAX_CUSTOM_IMAGE_DATA_URI_LENGTH,
  moveCategoryInList,
  normalizeEquipmentUnitType,
  reorderCategoryByTargetId,
  resolveCloudCatalogState,
  resolveEquipmentImageSrc,
  resolveSelectedCategoryId,
  sanitizeEquipmentComponents,
  slugifyCatalogId,
  validateCategoryForm,
  validateEquipmentForm,
} from './catalogEditor';
import type { CategoryDef, EquipmentItem } from '../types/rental';

const categories: CategoryDef[] = [
  { id: 'cameras', label: 'Cameras', sortOrder: 1, isActive: true },
  { id: 'lenses', label: 'Lenses', sortOrder: 2, isActive: true },
];

const equipment: EquipmentItem[] = [
  {
    id: 'arri-alexa-35',
    title: 'ARRI ALEXA 35',
    brand: 'ARRI',
    category: 'cameras',
    sku: 'CAM-AX35',
    dailyRate: 22500000,
    totalUnits: 2,
    summary: 'Digital cinema camera body.',
    specsSummary: '4.6K Open Gate',
    mountOrOutput: 'LPL / PL',
    imageKey: 'cam_alexa',
    isActive: true,
  },
];

test('slugifyCatalogId produces Firestore-safe lowercase slugs', () => {
  assert.equal(slugifyCatalogId('Cinema Drones & Aerials!'), 'cinema-drones-aerials');
  assert.equal(slugifyCatalogId('  17-inch OLED Monitors  '), '17-inch-oled-monitors');
});

test('validateCategoryForm enforces bounds and duplicate checks', () => {
  const dup = validateCategoryForm('Cameras', categories);
  assert.equal(dup.valid, false);
  assert.ok(dup.errors.label);

  const short = validateCategoryForm('A', categories);
  assert.equal(short.valid, false);

  const ok = validateCategoryForm('Field Monitors', categories);
  assert.equal(ok.valid, true);
  assert.equal(ok.slug, 'field-monitors');
});

test('validateEquipmentForm checks bounds, pricing, and unique slugs', () => {
  const bad = validateEquipmentForm(
    {
      title: 'ARRI ALEXA 35',
      brand: 'A',
      category: 'cameras',
      sku: 'X',
      dailyRate: -50,
      totalUnits: 99,
      summary: 'No',
      specsSummary: 'S',
      mountOrOutput: 'M',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.title);
  assert.ok(bad.errors.brand);
  assert.ok(bad.errors.sku);
  assert.ok(bad.errors.dailyRate);
  assert.ok(bad.errors.totalUnits);
  assert.ok(bad.errors.summary);

  const good = validateEquipmentForm(
    {
      title: 'SmallHD Cine 18 Monitor',
      brand: 'SmallHD',
      category: 'cameras',
      sku: 'MON-C18',
      dailyRate: 4250000,
      totalUnits: 3,
      summary: '18-inch 4K high-bright production monitor with Gold Mount.',
      specsSummary: '4K UHD · 1100 nits · 12G-SDI',
      mountOrOutput: '4x 12G-SDI',
      imageKey: 'schematic_wireless',
    },
    equipment,
    false,
  );
  assert.equal(good.valid, true);
  assert.equal(good.resolvedId, 'smallhd-cine-18-monitor');
  assert.equal(good.parsedDailyRate, 4250000);
  assert.equal(good.parsedTotalUnits, 3);

  const overCap = validateEquipmentForm(
    {
      title: 'Overpriced Custom Rig',
      brand: 'Custom',
      category: 'cameras',
      sku: 'CAM-CAP',
      dailyRate: 500000001,
      totalUnits: 1,
      summary: 'Rig exceeding maximum daily rate bound.',
      specsSummary: 'Custom Rig',
      mountOrOutput: 'PL Mount',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(overCap.valid, false);
  assert.ok(overCap.errors.dailyRate);

  const withoutMountAndSpecs = validateEquipmentForm(
    {
      title: 'Minimal Action Kit',
      brand: 'DJI',
      category: 'cameras',
      sku: 'DJI-MIN',
      dailyRate: 250000,
      totalUnits: 1,
      summary: 'Body only action camera rental.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(withoutMountAndSpecs.valid, true);

  const overSpecsAndMount = validateEquipmentForm(
    {
      title: 'Oversized Metadata Kit',
      brand: 'DJI',
      category: 'cameras',
      sku: 'DJI-OVR',
      dailyRate: 250000,
      totalUnits: 1,
      summary: 'Body only action camera rental.',
      specsSummary: 'x'.repeat(201),
      mountOrOutput: 'y'.repeat(81),
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(overSpecsAndMount.valid, false);
  assert.ok(overSpecsAndMount.errors.specsSummary);
  assert.ok(overSpecsAndMount.errors.mountOrOutput);
});

test('custom image sources validate safe URLs, local paths, and bounded raster data URIs', () => {
  assert.equal(isValidEquipmentImageSource('cam_alexa'), true);
  assert.equal(isValidEquipmentImageSource('https://cdn.example.com/camera.jpg'), true);
  assert.equal(isValidEquipmentImageSource('/assets/custom-rig.webp'), true);
  assert.equal(isValidEquipmentImageSource('data:image/webp;base64,UklGRh4AAABXRUJQ'), true);

  // Reject unsafe schemes, protocol-relative URLs, SVG XSS, and oversized payloads
  assert.equal(isValidEquipmentImageSource('javascript:alert(1)'), false);
  assert.equal(isValidEquipmentImageSource('//evil.example.com/img.jpg'), false);
  assert.equal(isValidEquipmentImageSource('https://user:pass@evil.example.com/img.jpg'), false);
  assert.equal(isSafeHttpsImageUrl('https://api.sandbox.midtrans.com/qr.png'), true);
  assert.equal(isSafeHttpsImageUrl('http://insecure.example.com/qr.png'), false);
  assert.equal(isSafeHttpsImageUrl('https://user:pass@evil.example.com/qr.png'), false);
  assert.equal(isValidEquipmentImageSource('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidEquipmentImageSource('data:text/html;base64,PGh0bWw+'), false);
  assert.equal(
    isValidEquipmentImageSource(
      `data:image/jpeg;base64,${'A'.repeat(MAX_CUSTOM_IMAGE_DATA_URI_LENGTH)}`,
    ),
    false,
  );

  const customUrlItem = validateEquipmentForm(
    {
      title: 'RED V-Raptor XL Package',
      brand: 'RED',
      category: 'cameras',
      sku: 'CAM-RVRX',
      dailyRate: 19500000,
      totalUnits: 2,
      summary: '8K VV cinema package with custom studio image URL.',
      specsSummary: '8K VV · 120 fps · R3D',
      mountOrOutput: 'RF / PL Mount',
      imageKey: 'https://cdn.example.com/raptor-xl.jpg',
    },
    equipment,
    false,
  );
  assert.equal(customUrlItem.valid, true);

  const presetMap = { cam_alexa: '/src/assets/images/cam_alexa.jpg' };
  assert.equal(resolveEquipmentImageSrc('cam_alexa', presetMap), '/src/assets/images/cam_alexa.jpg');
  assert.equal(
    resolveEquipmentImageSrc('https://cdn.example.com/raptor.jpg', presetMap),
    'https://cdn.example.com/raptor.jpg',
  );
  assert.equal(resolveEquipmentImageSrc('schematic_gimbal', presetMap), null);
  assert.equal(resolveEquipmentImageSrc('javascript:alert(1)', presetMap), null);

  assert.equal(detectImageMode('https://cdn.example.com/raptor.jpg'), 'url');
  assert.equal(detectImageMode('/assets/custom-rig.webp'), 'url');
  assert.equal(detectImageMode('data:image/webp;base64,AAAA'), 'upload');
  assert.equal(detectImageMode(''), 'upload');
});

test('canDeleteCategory blocks deleting categories with active items', () => {
  const blocked = canDeleteCategory('cameras', equipment);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reason);

  const allowed = canDeleteCategory('lenses', equipment);
  assert.equal(allowed.allowed, true);
});

test('getDefaultCategory resolves marked default category or fallback', () => {
  const cats: CategoryDef[] = [
    { id: 'cameras', label: 'Cameras', sortOrder: 1, isActive: true },
    { id: 'lenses', label: 'Lenses', sortOrder: 2, isActive: true, isDefault: true },
  ];
  assert.equal(getDefaultCategory(cats), 'lenses');

  const noExplicitDefault: CategoryDef[] = [
    { id: 'audio', label: 'Audio', sortOrder: 1, isActive: false },
    { id: 'lighting', label: 'Lighting', sortOrder: 2, isActive: true },
  ];
  assert.equal(getDefaultCategory(noExplicitDefault), 'lighting');
});

test('moveCategoryInList and reorderCategoryByTargetId reindex sortOrder cleanly', () => {
  const sample: CategoryDef[] = [
    { id: 'cameras', label: 'Cameras', sortOrder: 1, isActive: true },
    { id: 'lenses', label: 'Lenses', sortOrder: 2, isActive: true },
    { id: 'lighting', label: 'Lighting', sortOrder: 3, isActive: true },
  ];

  // Boundary moves keep order intact
  assert.deepEqual(
    moveCategoryInList(sample, 'cameras', 'up').map((c) => c.id),
    ['cameras', 'lenses', 'lighting'],
  );
  assert.deepEqual(
    moveCategoryInList(sample, 'lighting', 'down').map((c) => c.id),
    ['cameras', 'lenses', 'lighting'],
  );

  // Move lighting up -> swaps with lenses and updates sortOrder
  const movedUp = moveCategoryInList(sample, 'lighting', 'up');
  assert.deepEqual(
    movedUp.map((c) => [c.id, c.sortOrder]),
    [
      ['cameras', 1],
      ['lighting', 2],
      ['lenses', 3],
    ],
  );

  // Move cameras down -> swaps with lighting
  const movedDown = moveCategoryInList(movedUp, 'cameras', 'down');
  assert.deepEqual(
    movedDown.map((c) => [c.id, c.sortOrder]),
    [
      ['lighting', 1],
      ['cameras', 2],
      ['lenses', 3],
    ],
  );

  // Drag lenses onto index 0 (lighting)
  const dragged = reorderCategoryByTargetId(movedDown, 'lenses', 'lighting');
  assert.deepEqual(
    dragged.map((c) => [c.id, c.sortOrder]),
    [
      ['lenses', 1],
      ['lighting', 2],
      ['cameras', 3],
    ],
  );
});

test('equipment unitType enforces single-choice pcs, day, or set options', () => {
  assert.deepEqual(
    EQUIPMENT_UNIT_TYPES.map((u) => u.id),
    ['pcs', 'day', 'set'],
  );
  assert.equal(normalizeEquipmentUnitType(undefined), 'pcs');
  assert.equal(normalizeEquipmentUnitType('unknown'), 'pcs');
  assert.equal(normalizeEquipmentUnitType('pcs'), 'pcs');
  assert.equal(normalizeEquipmentUnitType('day'), 'day');
  assert.equal(normalizeEquipmentUnitType('set'), 'set');

  assert.equal(getStockUnitLabel('pcs'), 'pcs');
  assert.equal(getStockUnitLabel('day'), 'unit');
  assert.equal(getStockUnitLabel('set'), 'set');

  assert.equal(isValidEquipmentUnitType('pcs'), true);
  assert.equal(isValidEquipmentUnitType('day'), true);
  assert.equal(isValidEquipmentUnitType('set'), true);
  assert.equal(isValidEquipmentUnitType('box'), false);

  const setItem = validateEquipmentForm(
    {
      title: 'Cooke 5-Lens Prime Set',
      brand: 'Cooke',
      category: 'lenses',
      sku: 'LNS-CK5',
      dailyRate: 18500000,
      totalUnits: 2,
      unitType: 'set',
      summary: 'Matched 5-lens cinema prime kit in custom flight case.',
      specsSummary: '18 / 25 / 32 / 50 / 75mm T2',
      mountOrOutput: 'PL Mount',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(setItem.valid, true);
  assert.equal(setItem.parsedUnitType, 'set');

  const dayItem = validateEquipmentForm(
    {
      title: 'Production Sound Utility',
      brand: 'Silverframe',
      category: 'audio',
      sku: 'AUD-UTIL',
      dailyRate: 2500000,
      totalUnits: 4,
      unitType: 'day',
      summary: 'Daily production rate package.',
      specsSummary: '10h Call',
      mountOrOutput: 'Full Kit',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(dayItem.valid, true);
  assert.equal(dayItem.parsedUnitType, 'day');

  const invalidUnit = validateEquipmentForm(
    {
      title: 'Invalid Unit Package',
      brand: 'Silverframe',
      category: 'cameras',
      sku: 'INV-01',
      dailyRate: 1500000,
      totalUnits: 2,
      unitType: 'crate',
      summary: 'Should fail validation when unitType is not pcs, day, or set.',
      specsSummary: 'Test Spec',
      mountOrOutput: 'PL',
      imageKey: 'cam_alexa',
    },
    equipment,
    false,
  );
  assert.equal(invalidUnit.valid, false);
  assert.ok(invalidUnit.errors.unitType);
});

test('resolveCloudCatalogState keeps cloud categories editable even when cloud equipment is empty', () => {
  assert.deepEqual(
    resolveCloudCatalogState({
      cloudEquipmentCount: 0,
      cloudCategoriesCount: 0,
      hasSeenCloudCatalog: false,
    }),
    {
      usingCloudCatalog: false,
      useCloudEquipment: false,
      useCloudCategories: false,
    },
  );

  // Critical regression: categories exist in Firestore while equipment count is 0
  assert.deepEqual(
    resolveCloudCatalogState({
      cloudEquipmentCount: 0,
      cloudCategoriesCount: 5,
      hasSeenCloudCatalog: true,
    }),
    {
      usingCloudCatalog: true,
      useCloudEquipment: true,
      useCloudCategories: true,
    },
  );

  // Also true during session even after the last category/equipment doc is deleted
  assert.deepEqual(
    resolveCloudCatalogState({
      cloudEquipmentCount: 0,
      cloudCategoriesCount: 0,
      hasSeenCloudCatalog: true,
    }),
    {
      usingCloudCatalog: true,
      useCloudEquipment: true,
      useCloudCategories: true,
    },
  );
});

test('validateEquipmentForm validates linked package sets and blocks cycles/deletions of linked items', () => {
  const existingCatalog: EquipmentItem[] = [
    ...equipment,
    {
      id: 'preston-fiz',
      title: 'Preston FIZ Unit',
      brand: 'Preston',
      category: 'lenses',
      sku: 'GRP-FIZ',
      dailyRate: 5_500_000,
      totalUnits: 4,
      summary: 'Wireless focus control unit.',
      specsSummary: '3-Channel',
      mountOrOutput: 'G4',
      imageKey: 'grip_ff',
      isActive: true,
    },
    {
      id: 'existing-bundle',
      title: 'Existing Cinema Bundle',
      brand: 'Koru',
      category: 'cameras',
      sku: 'PKG-EX',
      dailyRate: 26_000_000,
      totalUnits: 2,
      unitType: 'set',
      summary: 'Existing linked package set.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'cam_alexa',
      bundleItems: [{ equipmentId: 'arri-alexa-35', quantity: 1 }],
      isActive: true,
    },
  ];

  // Valid package set: 1x Alexa (stock 2) + 2x Preston (stock 4) -> derived stock 2
  const validBundle = validateEquipmentForm(
    {
      title: 'Commercial Focus Bundle',
      brand: 'Koru',
      category: 'cameras',
      sku: 'PKG-CF1',
      dailyRate: 25_000_000,
      totalUnits: '0',
      unitType: 'set',
      summary: 'Linked camera and wireless focus package set.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'cam_alexa',
      isPackageSet: true,
      bundleItems: [
        { equipmentId: 'arri-alexa-35', quantity: 1 },
        { equipmentId: 'preston-fiz', quantity: 2 },
      ],
    },
    existingCatalog,
    false,
  );
  assert.equal(validBundle.valid, true);
  assert.equal(validBundle.parsedTotalUnits, 2);
  assert.deepEqual(validBundle.parsedBundleItems, [
    { equipmentId: 'arri-alexa-35', quantity: 1 },
    { equipmentId: 'preston-fiz', quantity: 2 },
  ]);

  // Empty component list fails when package set mode is enabled
  const emptyBundle = validateEquipmentForm(
    {
      title: 'Empty Package Set',
      brand: 'Koru',
      category: 'cameras',
      sku: 'PKG-EMP',
      dailyRate: 1_000_000,
      totalUnits: '1',
      unitType: 'set',
      summary: 'Should require at least one component.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'cam_alexa',
      isPackageSet: true,
      bundleItems: [],
    },
    existingCatalog,
    false,
  );
  assert.equal(emptyBundle.valid, false);
  assert.ok(emptyBundle.errors.bundleItems);

  // Nested bundle-in-bundle is rejected to avoid cycles
  const nestedBundle = validateEquipmentForm(
    {
      title: 'Nested Package Set',
      brand: 'Koru',
      category: 'cameras',
      sku: 'PKG-NST',
      dailyRate: 30_000_000,
      totalUnits: '1',
      unitType: 'set',
      summary: 'Should reject linking another package set.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'cam_alexa',
      isPackageSet: true,
      bundleItems: [{ equipmentId: 'existing-bundle', quantity: 1 }],
    },
    existingCatalog,
    false,
  );
  assert.equal(nestedBundle.valid, false);
  assert.ok(nestedBundle.errors.bundleItems);

  // Deleting an item referenced by existing-bundle is blocked
  const blockedDelete = canDeleteEquipment('arri-alexa-35', existingCatalog);
  assert.equal(blockedDelete.allowed, false);
  assert.deepEqual(blockedDelete.referencingTitles, ['Existing Cinema Bundle']);

  // Deleting an unlinked standalone item is allowed
  const allowedDelete = canDeleteEquipment('preston-fiz', existingCatalog);
  assert.equal(allowedDelete.allowed, true);
});

test('isEquipmentRentable blocks deactivated items and package sets with deactivated components', () => {
  const alexaActive: EquipmentItem = { ...equipment[0], isActive: true };
  const fizInactive: EquipmentItem = {
    id: 'preston-fiz',
    title: 'Preston FIZ Unit',
    brand: 'Preston',
    category: 'lenses',
    sku: 'GRP-FIZ',
    dailyRate: 5_500_000,
    totalUnits: 4,
    summary: 'Wireless focus control unit.',
    specsSummary: '3-Channel',
    mountOrOutput: 'G4',
    imageKey: 'grip_ff',
    isActive: false,
  };
  const bundleWithInactiveComponent: EquipmentItem = {
    id: 'bundle-paused',
    title: 'Cinema + FIZ Set',
    brand: 'Koru',
    category: 'cameras',
    sku: 'PKG-CFZ',
    dailyRate: 25_000_000,
    totalUnits: 2,
    unitType: 'set',
    summary: 'Linked camera and wireless focus set.',
    specsSummary: '',
    mountOrOutput: '',
    imageKey: 'cam_alexa',
    bundleItems: [
      { equipmentId: 'arri-alexa-35', quantity: 1 },
      { equipmentId: 'preston-fiz', quantity: 1 },
    ],
    isActive: true,
  };
  const bundleHealthy: EquipmentItem = {
    ...bundleWithInactiveComponent,
    id: 'bundle-healthy',
    bundleItems: [{ equipmentId: 'arri-alexa-35', quantity: 1 }],
  };
  const bundleDeactivated: EquipmentItem = {
    ...bundleHealthy,
    id: 'bundle-deactivated',
    isActive: false,
  };

  const eqMap = new Map<string, EquipmentItem>([
    [alexaActive.id, alexaActive],
    [fizInactive.id, fizInactive],
    [bundleWithInactiveComponent.id, bundleWithInactiveComponent],
    [bundleHealthy.id, bundleHealthy],
    [bundleDeactivated.id, bundleDeactivated],
  ]);

  assert.equal(isEquipmentRentable(alexaActive, eqMap), true);
  assert.equal(isEquipmentRentable(fizInactive, eqMap), false);
  assert.equal(isEquipmentRentable(bundleHealthy, eqMap), true);
  assert.equal(isEquipmentRentable(bundleWithInactiveComponent, eqMap), false);
  assert.equal(isEquipmentRentable(bundleDeactivated, eqMap), false);
});

test('resolveSelectedCategoryId falls back safely and formatCatalogErrorMessage formats JSON Firestore errors', () => {
  const customCats: CategoryDef[] = [
    { id: 'audio', label: 'Audio', sortOrder: 1, isActive: true, isDefault: true },
    { id: 'stunt', label: 'Stunt', sortOrder: 2, isActive: true },
  ];

  assert.equal(resolveSelectedCategoryId('stunt', customCats), 'stunt');
  assert.equal(resolveSelectedCategoryId('cameras', customCats), 'audio');
  assert.equal(resolveSelectedCategoryId('', customCats), 'audio');

  const jsonPermErr = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      operationType: 'write',
      path: 'equipment/test-mic',
    }),
  );
  assert.match(formatCatalogErrorMessage(jsonPermErr), /Akses ditolak/i);

  const otherJsonErr = new Error(
    JSON.stringify({
      error: 'Document exceeds maximum size',
      path: 'equipment/test-mic',
    }),
  );
  assert.equal(
    formatCatalogErrorMessage(otherJsonErr),
    'Document exceeds maximum size (equipment/test-mic)',
  );

  assert.equal(
    formatCatalogErrorMessage(new Error('Koneksi terputus')),
    'Koneksi terputus',
  );

  // Realistic non-50k-stepped dailyRates (like 25000, 30000, 150000, 2500000) all pass JS validation
  for (const rate of [25000, 30000, 50000, 150000, 2500000]) {
    const res = validateEquipmentForm(
      {
        title: `Test Gear ${rate}`,
        brand: 'Koru',
        category: 'audio',
        sku: `KR-${rate}`,
        dailyRate: String(rate),
        totalUnits: '2',
        unitType: 'day',
        summary: 'Valid equipment item with standard rate.',
        specsSummary: '',
        mountOrOutput: '',
        imageKey: 'https://example.com/item.jpg',
      },
      equipment,
      false,
    );
    assert.equal(res.valid, true);
    assert.equal(res.parsedDailyRate, rate);
  }
});

test('optional item components validate cleanly when omitted or provided', () => {
  // Omitted components -> valid & parsedComponents undefined
  const omitted = validateEquipmentForm(
    {
      title: 'Sony FX3 Body',
      brand: 'Sony',
      category: 'cameras',
      sku: 'CAM-FX3',
      dailyRate: '950000',
      totalUnits: '3',
      summary: 'Cinema camera compact body only.',
      specsSummary: '4K 120p',
      mountOrOutput: 'E-Mount',
      imageKey: 'https://example.com/fx3.jpg',
    },
    equipment,
    false,
  );
  assert.equal(omitted.valid, true);
  assert.equal(omitted.parsedComponents, undefined);

  // Valid optional components -> cleaned & preserved
  const withComps = validateEquipmentForm(
    {
      title: 'Sony FX3 Full Kit',
      brand: 'Sony',
      category: 'cameras',
      sku: 'CAM-FX3-KIT',
      dailyRate: '1250000',
      totalUnits: '2',
      summary: 'Cinema camera body with batteries and handle.',
      specsSummary: '4K 120p',
      mountOrOutput: 'E-Mount',
      imageKey: 'https://example.com/fx3.jpg',
      components: [
        { label: '  Baterai NP-FZ100  ', quantity: 3 },
        { label: 'Charger Ganda', quantity: 1 },
      ],
    },
    equipment,
    false,
  );
  assert.equal(withComps.valid, true);
  assert.deepEqual(withComps.parsedComponents, [
    { label: 'Baterai NP-FZ100', quantity: 3 },
    { label: 'Charger Ganda', quantity: 1 },
  ]);

  // Blank or duplicate component rows fail gracefully
  const blankComp = validateEquipmentForm(
    {
      title: 'Sony FX3 Blank Comp',
      brand: 'Sony',
      category: 'cameras',
      sku: 'CAM-FX3-BL',
      dailyRate: '1000000',
      totalUnits: '2',
      summary: 'Camera kit.',
      specsSummary: '',
      mountOrOutput: '',
      imageKey: 'https://example.com/fx3.jpg',
      components: [{ label: '   ', quantity: 1 }],
    },
    equipment,
    false,
  );
  assert.equal(blankComp.valid, false);
  assert.ok(blankComp.errors.components);

  assert.equal(sanitizeEquipmentComponents([]), undefined);
  assert.deepEqual(
    sanitizeEquipmentComponents([
      { label: 'Hardcase', quantity: 1 },
      { label: 'hardcase', quantity: 9 },
      { label: '', quantity: 2 },
    ]),
    [{ label: 'Hardcase', quantity: 1 }],
  );
});



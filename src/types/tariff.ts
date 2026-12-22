export type TariffRegionId =
  | 'NetzDynamischAVAG'
  | 'NetzDynamisch'
  | 'NetzDynamischELAG';

export type PriceUnit = 'rp' | 'chf';

export type PriceTier = 'low' | 'standard' | 'peak';

export interface TariffSlot {
  startTimestamp: string;
  endTimestamp: string;
  startEpochMs: number;
  endEpochMs: number;
  zurichDate: string; // YYYY-MM-DD in Europe/Zurich
  zurichTime: string; // HH:MM in Europe/Zurich
  zurichHour: number; // 0-23
  integrated: number; // CHF/kWh total
  electricity: number; // CHF/kWh energy component
  grid: number; // CHF/kWh grid + levies
  gridUsage: number; // CHF/kWh pure dynamic grid usage
  levies: number; // CHF/kWh derived (grid - gridUsage): Swissgrid SDL, Netzzuschlag, Stromreserve
}

export interface TariffApiResponse {
  region: TariffRegionId;
  publicationTimestamp: string | null;
  start: string;
  end: string;
  slotCount: number;
  cached: boolean;
  slots: TariffSlot[];
  summary: {
    min: number;
    max: number;
    avg: number;
    median: number;
    spread: number;
    p25: number;
    p75: number;
    cheapestSlot: TariffSlot | null;
    priciestSlot: TariffSlot | null;
  };
}

export interface RegionInfo {
  id: TariffRegionId;
  label: string;
  shortLabel: string;
  municipalityNote: string;
  operator: string;
  description: string;
}

export const REGIONS: RegionInfo[] = [
  {
    id: 'NetzDynamischAVAG',
    label: 'Wangen bei Olten (AVAG Grid)',
    shortLabel: 'AVAG · Wangen b. Olten',
    municipalityNote: 'PLZ 4612 · Canton Solothurn',
    operator: 'Aare Versorgungs AG (operated by Primeo Energie)',
    description:
      'Primary distribution grid covering Wangen bei Olten and the Olten-Aare region under Primeo operational management.',
  },
  {
    id: 'NetzDynamisch',
    label: 'Primeo Netz AG (Core Grid)',
    shortLabel: 'Primeo Netz Core',
    municipalityNote: 'Basel-Landschaft · Solothurn · Aargau',
    operator: 'Primeo Netz AG',
    description:
      'Main Primeo Energie distribution grid. Compare against AVAG or select if your bill specifies Primeo Netz directly.',
  },
  {
    id: 'NetzDynamischELAG',
    label: 'ELAG (Gretzenbach Grid)',
    shortLabel: 'ELAG · Gretzenbach',
    municipalityNote: 'Neighboring Solothurn Grid',
    operator: 'Elektra Gretzenbach AG (Primeo Group)',
    description:
      'Adjacent regional grid operated in partnership with Primeo Energie, useful for local benchmark comparisons.',
  },
];

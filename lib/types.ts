export type Company = {
  rank: number;
  name: string;
  symbol: string;
  exchangeCode: string;
  exchange: string;
  country: string;
  sector: string;
  industry: string;
  marketCapUsd: number;
  price: number;
  currency: string;
  changePct: number | null;
  /** ISO date of the quote in `price`. */
  priceAsOf: string;
  listingSince: string;
  yearsHistory: number;
  spark: number[];
};

export type Snapshot = {
  generatedAt: string;
  asOf: string;
  venues: { code: string; name: string; country: string }[];
  criteria: {
    minMarketCapUsd: number;
    minHistoryYears: number;
    venues: number;
  };
  stats: {
    companies: number;
    listingsScanned: number;
    companiesBeforeHistoryFilter: number;
    dropped: Record<string, number>;
  };
  companies: Company[];
};

/** Monthly candles of one company: Unix timestamps and OHLC in listing currency. */
export type PriceSeries = {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
};

export type History = {
  generatedAt: string;
  series: Record<string, PriceSeries>;
};

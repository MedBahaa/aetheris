import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IndexScraper } from '../lib/scrapers/index-scraper';
import { MarketListScraper } from '../lib/scrapers/market-list-scraper';
import { SymbolMapper } from '../lib/symbol-mapper';

describe('Market Sync — MASI & BVC Stocks (HPS / CSEMA Disambiguation)', () => {
  beforeEach(() => {
    IndexScraper.clearCache();
    MarketListScraper.clearCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('SymbolMapper TradingView / BVC legal names', () => {
    it('resolves TradingView full legal names accurately', () => {
      expect(SymbolMapper.resolve('Hightech Payment Systems SA')).toBe('HPS');
      expect(SymbolMapper.resolve('Hightech Payment Systems')).toBe('HPS');
      expect(SymbolMapper.resolve('Societe Maghrebine de Monetique SA')).toBe('S2M');
      expect(SymbolMapper.resolve("Societe Metallurgique d'Imiter SA")).toBe('SMI');
      expect(SymbolMapper.resolve('Societe de Realisations Mecaniques SA')).toBe('SRM');
      expect(SymbolMapper.resolve('Compagnie de Transport au Maroc SA')).toBe('CTM');
      expect(SymbolMapper.resolve('Societe Generale des Travaux du Maroc')).toBe('GTM');
      expect(SymbolMapper.resolve('Auto Hall SA')).toBe('AUH');
      expect(SymbolMapper.resolve('AtlantaSanad')).toBe('ATH');
      expect(SymbolMapper.resolve('Afric Industries SA')).toBe('AFI_IND');
      expect(SymbolMapper.resolve('Afriquia Gaz')).toBe('AFI');
      expect(SymbolMapper.resolve('Disty Technologies SA')).toBe('DSH');
      expect(SymbolMapper.resolve('Label Vie Groupe')).toBe('LBV');
      expect(SymbolMapper.resolve('T2S Group Holding')).toBe('T2S');
      expect(SymbolMapper.resolve('Holcim Maroc S.A')).toBe('LHM');
    });

    it('supports non-colliding TradingView tickers and recent listings', () => {
      expect(SymbolMapper.resolve('GAZ')).toBe('AFI');
      expect(SymbolMapper.resolve('ATL')).toBe('ATH');
      expect(SymbolMapper.resolve('DYT')).toBe('DSH');
      expect(SymbolMapper.resolve('LBG')).toBe('LBV');
      expect(SymbolMapper.resolve('LPH')).toBe('LPH');
      expect(SymbolMapper.resolve('NRJ')).toBe('NRJ');
      expect(SymbolMapper.resolve('WTC')).toBe('WTC');
      expect(SymbolMapper.hasCanonicalName('HPS')).toBe(true);
      expect(SymbolMapper.hasCanonicalName('LPH')).toBe(true);
    });
  });

  describe('IndexScraper MASI fallback & circuit breaker', () => {
    it('falls back to TradingView CSEMA:MASI when BMCE fails', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('bmcecapitalbourse.com')) {
          throw new Error('BMCE timeout');
        }
        return new Response(
          JSON.stringify({
            totalCount: 1,
            data: [{ s: 'CSEMA:MASI', d: ['MASI', 'MASI Index', 16246, 0.3007, 48.71] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const masi = await IndexScraper.getMASI();
      expect(masi).not.toBeNull();
      expect(masi?.symbol).toBe('MASI');
      expect(masi?.price).toBe('16 246,00');
      expect(masi?.variation).toBe('+0,30%');
      expect(masi?.variationValue).toBe(0.3);
      expect(masi?.source).toBe('TRADINGVIEW');

      // BMCE circuit breaker avoids calling BMCE again while in cooldown
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 35_000);
      fetchSpy.mockClear();
      const second = await IndexScraper.getMASI();
      expect(second?.source).toBe('TRADINGVIEW');
      expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes('bmcecapitalbourse.com'))).toBe(false);
    });

    it('rejects out-of-bounds MASI values from TradingView', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('bmcecapitalbourse.com')) {
          throw new Error('BMCE down');
        }
        return new Response(
          JSON.stringify({
            totalCount: 1,
            data: [{ s: 'CSEMA:MASI', d: ['MASI', 'MASI Index', 999999, 80, 0] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const masi = await IndexScraper.getMASI();
      expect(masi).toBeNull();
    });
  });

  describe('MarketListScraper TradingView fallback & collision-free resolution', () => {
    it('returns HPS as HPS and disambiguates ATH/ATL and AFI/GAZ when BMCE fails', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('bmcecapitalbourse.com')) {
          throw new Error('BMCE timeout');
        }
        return new Response(
          JSON.stringify({
            totalCount: 6,
            data: [
              { s: 'CSEMA:HPS', d: ['HPS', 'Hightech Payment Systems SA', 518, 0, 0, 517, 520, 516, 10, 5180, 'Technology Services'] },
              { s: 'CSEMA:S2M', d: ['S2M', 'Societe Maghrebine de Monetique SA', 438, 0.06, 0.25, 437, 439, 437, 100, 43800, 'Technology Services'] },
              { s: 'CSEMA:ATH', d: ['ATH', 'Auto Hall SA', 55.35, 0.09, 0.05, 55, 56, 55, 87, 4815, 'Retail Trade'] },
              { s: 'CSEMA:ATL', d: ['ATL', 'AtlantaSanad', 112, 0, 0, 112, 112, 112, 22, 2464, 'Finance'] },
              { s: 'CSEMA:AFI', d: ['AFI', 'Afric Industries SA', 326, 0.56, 1.8, 325, 327, 324, 122, 39772, 'Process Industries'] },
              { s: 'CSEMA:GAZ', d: ['GAZ', 'Afriquia Gaz', 3600, -1.37, -50, 3650, 3650, 3600, 8289, 29840400, 'Utilities'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const res = await MarketListScraper.scrapeAll();
      expect(res.status).toBe('success');
      expect(res.stocks.length).toBe(6);

      const hps = res.stocks.find((s) => s.ticker === 'HPS');
      expect(hps).toBeDefined();
      expect(hps?.symbol).toBe('HPS');
      expect(hps?.price).toBe('518,00');

      const s2m = res.stocks.find((s) => s.ticker === 'S2M');
      expect(s2m?.symbol).toBe('S2M');

      const autoHall = res.stocks.find((s) => s.ticker === 'AUH');
      expect(autoHall?.symbol).toBe('AUTO HALL');
      expect(autoHall?.price).toBe('55,35');

      const atlanta = res.stocks.find((s) => s.ticker === 'ATH');
      expect(atlanta?.symbol).toBe('ATLANTASANAD');
      expect(atlanta?.price).toBe('112,00');

      const africInd = res.stocks.find((s) => s.ticker === 'AFI_IND');
      expect(africInd?.symbol).toBe('AFRIC INDUSTRIES');
      expect(africInd?.price).toBe('326,00');

      const afriquia = res.stocks.find((s) => s.ticker === 'AFI');
      expect(afriquia?.symbol).toBe('AFRIQUIA GAZ');
      expect(afriquia?.price).toBe('3600,00');

      // Lookup works via both ticker and TradingView legal name
      expect((await MarketListScraper.getLiveStock('HPS'))?.price).toBe('518,00');
      expect((await MarketListScraper.getLiveStock('Hightech Payment Systems SA'))?.ticker).toBe('HPS');
    });
  });
});

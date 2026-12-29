import * as cheerio from 'cheerio';

export interface IndexData {
  symbol: string;
  price: string;
  variation: string;
  variationValue: number;
  timestamp: string;
  source?: 'BMCE' | 'TRADINGVIEW';
}

const BMCE_INDEX_URL = 'https://www.bmcecapitalbourse.com/bkbbourse/lists/TK?q=AE31180F8E3BE20E762758E81EDC1204&type=Indices';
const TRADINGVIEW_MOROCCO_SCAN_URL = 'https://scanner.tradingview.com/morocco/scan';

function formatFrenchIndexPrice(value: number): string {
  return value
    .toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .replace(/[\u202f\u00a0]/g, ' ');
}

function formatFrenchVariation(value: number): string {
  const fixed = value.toFixed(2).replace('.', ',');
  return `${value >= 0 ? '+' : ''}${fixed}%`;
}

/**
 * INDEX SCRAPER
 * - Source institutionnelle primaire : BMCE Capital Bourse
 * - Source de secours temps réel : TradingView Morocco (CSEMA:MASI)
 * Inclut un coupe-circuit court quand BMCE est indisponible pour éviter des timeouts répétés.
 */
export class IndexScraper {
  private static cache: IndexData | null = null;
  private static lastFetchTime: number = 0;
  private static bmceDownUntil: number = 0;
  private static readonly CACHE_TTL = 30000; // 30 secondes
  private static readonly BMCE_COOLDOWN_MS = 180_000; // 3 minutes
  private static readonly BMCE_TIMEOUT_MS = 4500;
  private static readonly TV_TIMEOUT_MS = 5000;

  static clearCache(): void {
    this.cache = null;
    this.lastFetchTime = 0;
    this.bmceDownUntil = 0;
  }

  private static async fetchFromBMCE(): Promise<IndexData> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.BMCE_TIMEOUT_MS);

    try {
      const response = await fetch(BMCE_INDEX_URL, {
        signal: controller.signal,
        headers: {
          Accept: 'text/html',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });

      if (!response.ok) throw new Error(`BMCE Index HTTP ${response.status}`);
      const html = await response.text();
      const $ = cheerio.load(html);

      const table = $('#master-data-table');
      let price = '';
      let variation = '';
      let varValue = 0;

      if (table.length) {
        table.find('tr').each((_, row) => {
          const th = $(row).find('th').text().trim();
          const td = $(row).find('td').text().trim();

          if (th.includes('Cours')) {
            price = td.replace(/\s/g, ' ').trim();
          } else if (th.includes('Variation %')) {
            variation = td.split('(')[0].trim();
            varValue = parseFloat(variation.replace(',', '.').replace('%', '').trim()) || 0;
          }
        });
      }

      // Fallback sur le tableau de liste d'indices BMCE si #master-data-table n'est pas présent
      if (!price) {
        $('table tbody tr').each((_, row) => {
          const cells = $(row).find('td');
          const label = $(cells[0]).text().trim().toUpperCase();
          if (cells.length >= 4 && label.includes('MASI') && !label.includes('20') && !label.includes('ESG')) {
            price = $(cells[2]).text().replace(/\s/g, ' ').trim();
            variation = $(cells[3]).text().trim();
            varValue = parseFloat(variation.replace(',', '.').replace('%', '').replace('+', '').trim()) || 0;
          }
        });
      }

      const numericMasi = parseFloat(price.replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(numericMasi) || numericMasi < 1000 || numericMasi > 100_000 || Math.abs(varValue) > 25) {
        throw new Error('Valeur MASI absente ou hors bornes de cohérence');
      }

      return {
        symbol: 'MASI',
        price,
        variation: variation || '0,00%',
        variationValue: varValue,
        timestamp: new Date().toISOString(),
        source: 'BMCE',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private static async fetchFromTradingView(): Promise<IndexData> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.TV_TIMEOUT_MS);

    try {
      const response = await fetch(TRADINGVIEW_MOROCCO_SCAN_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({
          symbols: { tickers: ['CSEMA:MASI'], query: { types: [] } },
          columns: ['name', 'description', 'close', 'change', 'change_abs'],
        }),
      });

      if (!response.ok) {
        throw new Error(`TradingView MASI HTTP ${response.status}`);
      }

      const json = await response.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      const row = rows.find((r: any) => String(r?.s || '').toUpperCase() === 'CSEMA:MASI' || String(r?.d?.[0] || '').toUpperCase() === 'MASI');
      if (!row || !Array.isArray(row.d)) {
        throw new Error('CSEMA:MASI absent de la réponse TradingView');
      }

      const close = Number(row.d[2]);
      const change = Number(row.d[3]);
      if (
        !Number.isFinite(close) ||
        close < 1000 ||
        close > 100_000 ||
        !Number.isFinite(change) ||
        Math.abs(change) > 25
      ) {
        throw new Error('Valeur MASI TradingView hors bornes de cohérence');
      }

      const roundedVar = Number(change.toFixed(2));
      return {
        symbol: 'MASI',
        price: formatFrenchIndexPrice(close),
        variation: formatFrenchVariation(roundedVar),
        variationValue: roundedVar,
        timestamp: new Date().toISOString(),
        source: 'TRADINGVIEW',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  static async getMASI(): Promise<IndexData | null> {
    const now = Date.now();

    if (this.cache && now - this.lastFetchTime < this.CACHE_TTL) {
      return this.cache;
    }

    // 1. Source institutionnelle primaire : BMCE (sauf si coupe-circuit actif)
    if (now >= this.bmceDownUntil) {
      try {
        const result = await this.fetchFromBMCE();
        this.cache = result;
        this.lastFetchTime = Date.now();
        return result;
      } catch (bmceError: any) {
        this.bmceDownUntil = Date.now() + this.BMCE_COOLDOWN_MS;
        console.warn('[IndexScraper] BMCE MASI indisponible, bascule vers TradingView :', bmceError.message);
      }
    }

    // 2. Source de secours temps réel : TradingView CSEMA:MASI
    try {
      const tvResult = await this.fetchFromTradingView();
      this.cache = tvResult;
      this.lastFetchTime = Date.now();
      return tvResult;
    } catch (tvError: any) {
      console.warn('[IndexScraper] TradingView MASI indisponible :', tvError.message);
      return this.cache;
    }
  }
}

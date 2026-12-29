import { NextResponse } from 'next/server';
import { MarketListScraper } from '@/lib/scrapers/market-list-scraper';
import { supabaseAdmin } from '@/lib/supabase-server';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { corsHeaders, handleOptionsRequest } from '@/lib/api-headers';

export const dynamic = 'force-dynamic';

// Preflight CORS
export function OPTIONS() { return handleOptionsRequest(); }

// Cache simple en mémoire (optionnel, pour éviter de spammer le site BMCE en dev)
let cachedData: any = null;
let lastScrapeTime = 0;
const CACHE_TTL = 50000; // 50 secondes (un peu moins que la minute de refresh client)

export async function GET(req: Request) {
  // AUDIT FIX: Rate limiting distribué + extraction IP sécurisée
  const clientIP = getClientIp(req);
  const rateCheck = await checkRateLimitAsync(`market-live:${clientIP}`, 30, 60000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { status: 'error', error: 'Trop de requêtes. Réessayez dans quelques secondes.' },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(rateCheck.retryAfterMs / 1000)) } }
    );
  }

  const url = new URL(req.url);
  const forceDiscover = url.searchParams.get('discover') === '1' || url.searchParams.get('refresh') === '1';
  const now = Date.now();
  
  // Utiliser le cache si encore valide (sauf si vérification IPO forcée)
  if (!forceDiscover && cachedData && (now - lastScrapeTime < CACHE_TTL)) {
    console.log('[API MarketLive] Returning cached data');
    return corsHeaders(NextResponse.json(cachedData));
  }

  console.log(`[API MarketLive] Triggering fresh scrape (forceDiscover=${forceDiscover})...`);
  
  try {
    const result = await MarketListScraper.scrapeAll({ forceDiscovery: forceDiscover });
    
    if (result.status === 'success') {
      cachedData = result;
      lastScrapeTime = now;

      if (forceDiscover) {
        // Synchroniser immédiatement les nouvelles introductions (IPO) avec Supabase
        const syncSummary = await MarketListScraper.syncCompaniesWithMarket(supabaseAdmin, result.stocks, true);
        return corsHeaders(NextResponse.json({
          ...result,
          ipoSync: syncSummary,
        }, {
          headers: { 'Cache-Control': 'no-store' },
        }));
      }

      // Vérification quotidienne unique à 10h00 en arrière-plan
      MarketListScraper.triggerBackgroundDiscoverySync(supabaseAdmin, result.stocks);
      return corsHeaders(NextResponse.json(result, {
        headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' },
      }));
    }
    
    return corsHeaders(NextResponse.json(result));
  } catch (error: any) {
    console.error('[API MarketLive] Error:', error);
    return corsHeaders(NextResponse.json({ 
      status: 'error', 
      error: 'Service de cotation en direct temporairement indisponible.',
      timestamp: new Date().toISOString() 
    }, { status: 500 }));
  }
}

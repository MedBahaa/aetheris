'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { 
  Briefcase, Plus, Download, Upload, Gift, BarChart2, RefreshCw, Sparkles, Zap, Trophy, Bell, Award, DollarSign, PieChart, AlertTriangle, History
} from 'lucide-react';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import { PortfolioHolding, PortfolioTransaction, DividendTransaction, PriceAlert } from '@/lib/schemas';
import { 
  getPortfolioTransactionsAction, 
  deletePortfolioTransactionAction,
  addPortfolioTransactionAction,
  getDividendsAction,
  deleteDividendAction,
  addDividendAction,
  bulkImportAction,
  getAlertsAction,
  upsertAlertAction,
  getUserProfileAction,
  upsertUserProfileAction,
  addVirtualTransactionAction,
  resetVirtualPortfolioAction,
  getLeaderboardAction,
  optimizePortfolioAction
} from '@/lib/portfolio-actions';
import { activateSandboxSubscriptionAction } from '@/lib/stripe-actions';
import { PortfolioStats } from '@/components/portfolio/PortfolioStats';
import { PortfolioTable } from '@/components/portfolio/PortfolioTable';
import { DividendTable } from '@/components/portfolio/DividendTable';
import { SalesHistoryTable } from '@/components/portfolio/SalesHistoryTable';
import { PortfolioService } from '@/lib/portfolio-service';
import { BROKERAGE_FEE, TAX_ON_PROFIT } from '@/lib/portfolio-constants';
import { SymbolMapper } from '@/lib/symbol-mapper';
import { InputSanitizer } from '@/lib/input-sanitizer';
import { useRouter } from 'next/navigation';

const PortfolioEvolutionChart = dynamic(
  () => import('@/components/portfolio/PortfolioEvolutionChart').then((m) => m.PortfolioEvolutionChart),
  { ssr: false, loading: () => <div className="chart-lazy-placeholder glass-heavy" /> }
);
const SectorAllocationDonut = dynamic(
  () => import('@/components/portfolio/SectorAllocationDonut').then((m) => m.SectorAllocationDonut),
  { ssr: false, loading: () => <div className="chart-lazy-placeholder glass-heavy" /> }
);
const RoboAdvisorPanel = dynamic(
  () => import('@/components/portfolio/RoboAdvisorPanel').then((m) => m.RoboAdvisorPanel),
  { ssr: false, loading: () => <div className="chart-lazy-placeholder glass-heavy" /> }
);
const AddTransactionModal = dynamic(
  () => import('@/components/portfolio/AddTransactionModal').then((m) => m.AddTransactionModal),
  { ssr: false }
);
const AddDividendModal = dynamic(
  () => import('@/components/portfolio/AddDividendModal').then((m) => m.AddDividendModal),
  { ssr: false }
);
const PremiumPaywallModal = dynamic(
  () => import('@/components/portfolio/PremiumPaywallModal').then((m) => m.PremiumPaywallModal),
  { ssr: false }
);

const COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

export default function PortfolioPage() {
  const router = useRouter();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [transactions, setTransactions] = useState<PortfolioTransaction[]>([]);
  const [dividends, setDividends] = useState<DividendTransaction[]>([]);
  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [masiBenchmark, setMasiBenchmark] = useState<any>(null);
  const [macroData, setMacroData] = useState<any>(null);

  const [activeTab, setActiveTab] = useState<'positions' | 'history' | 'dividends' | 'leaderboard' | 'alerts_settings'>('positions');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDivModal, setShowDivModal] = useState(false);
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [subscriptionTier, setSubscriptionTier] = useState<string>('free');
  const [showPaywallModal, setShowPaywallModal] = useState(false);
  const [showRoboPanel, setShowRoboPanel] = useState(false);

  // Mode Virtuel / Paper Trading & Social
  const [isVirtualMode, setIsVirtualMode] = useState<boolean>(false);
  const [telegramChatId, setTelegramChatId] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [alertChannel, setAlertChannel] = useState('EMAIL');
  const [username, setUsername] = useState('');
  const [alertsFeedback, setAlertsFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [virtualBalance, setVirtualBalance] = useState(100000);
  const [virtualInitialCapital, setVirtualInitialCapital] = useState(100000);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  // Capital Settings
  const [initialCapital, setInitialCapital] = useState<number>(0);
  const [showCapitalInput, setShowCapitalInput] = useState(false);
  const [capitalInput, setCapitalInput] = useState('');

  // Alert Settings
  const [alertSymbol, setAlertSymbol] = useState<string | null>(null);
  const [alertForm, setAlertForm] = useState({ sl_price: '', tp_price: '' });

  // Add Tx State
  const [newTx, setNewTx] = useState({
    symbol: '',
    quantity: '',
    buy_price: '',
    buy_date: new Date().toISOString().split('T')[0],
    type: 'BUY' as 'BUY' | 'SELL'
  });

  // Add Dividend State
  const [newDiv, setNewDiv] = useState({
    symbol: '',
    amount_per_share: '',
    dividend_date: new Date().toISOString().split('T')[0]
  });

  // Suggestions
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 🔒 SÉCURITÉ PII : purger l'ancienne copie locale non chiffrée ; source autoritaire = Supabase
  useEffect(() => {
    try {
      window.localStorage.removeItem('aetheris_capital');
    } catch {
      // Ignorer
    }
  }, []);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);

      // Launch ALL Supabase actions AND API endpoints in ONE SINGLE PARALLEL BATCH 🚀
      const [
        txsRes,
        divsRes,
        alsRes,
        profileRes,
        pricesRes,
        sectorsRes,
        masiRes,
        macroRes
      ] = await Promise.allSettled([
        getPortfolioTransactionsAction(isVirtualMode),
        getDividendsAction(isVirtualMode).catch(() => []),
        getAlertsAction().catch(() => []),
        getUserProfileAction().then(res => (res && res.success) ? res.data : null).catch(() => null),
        fetch('/api/market-live').then(r => r.json()).catch(() => null),
        fetch('/api/companies/sectors').then(r => r.json()).catch(() => ({})),
        fetch('/api/market-index').then(r => r.json()).catch(() => null),
        fetch('/api/macro').then(r => r.json()).catch(() => null)
      ]);

      const txs = txsRes.status === 'fulfilled' ? txsRes.value : [];
      const divs = divsRes.status === 'fulfilled' ? divsRes.value : [];
      const als = alsRes.status === 'fulfilled' ? alsRes.value : [];
      const profile = profileRes.status === 'fulfilled' ? profileRes.value : null;
      const pricesData = pricesRes.status === 'fulfilled' ? pricesRes.value : null;
      const sectorMap = sectorsRes.status === 'fulfilled' ? (sectorsRes.value || {}) : {};
      const masiData = masiRes.status === 'fulfilled' ? masiRes.value : null;
      const macroD = macroRes.status === 'fulfilled' ? macroRes.value : null;

      setTransactions(txs);
      setDividends(divs);
      setAlerts(als);

      if (profile) {
        if (isVirtualMode) {
          setInitialCapital(profile.virtual_initial_capital ?? 100000);
        } else {
          setInitialCapital(profile.initial_capital);
        }
        setSubscriptionTier(profile.subscription_tier || 'free');
        setTelegramChatId(profile.telegram_chat_id || '');
        setWhatsappPhone(profile.whatsapp_phone || '');
        setAlertChannel(profile.alert_channel || 'EMAIL');
        setUsername(profile.username || '');
        setVirtualBalance(profile.virtual_balance ?? 100000);
        setVirtualInitialCapital(profile.virtual_initial_capital ?? 100000);
      }

      const calculatedHoldings = PortfolioService.calculateHoldings(txs);
      const liveData = (pricesData && pricesData.status === 'success' && pricesData.stocks) ? pricesData.stocks : [];

      const holdingsWithPrice = calculatedHoldings.map(h => {
        const holdingUpper = h.symbol.toUpperCase();
        const normalizedHolding = SymbolMapper.resolve(h.symbol);

        const live = liveData.find((l: { symbol: string; ticker?: string; name?: string; price: any; sector?: string }) => {
          const liveSymbolUpper = (l.symbol || '').toUpperCase();
          const liveTickerUpper = (l.ticker || '').toUpperCase();
          const normalizedLive = SymbolMapper.resolve(l.ticker || l.symbol);
          const normalizedLiveName = l.name ? SymbolMapper.resolve(l.name) : '';
          return (
            normalizedLive === normalizedHolding ||
            (liveTickerUpper !== '' && liveTickerUpper === holdingUpper) ||
            liveSymbolUpper === holdingUpper ||
            (normalizedLiveName !== '' && normalizedLiveName === normalizedHolding)
          );
        });

        const rawSector = (live ? live.sector : undefined) || sectorMap[h.symbol] || sectorMap[normalizedHolding];
        const sector = SymbolMapper.getSector(h.symbol, rawSector);

        return {
          ...h,
          curPrice: live ? (typeof live.price === 'string' ? parseFloat(live.price.replace(/\s/g, '').replace(',', '.')) : live.price) : 0,
          sector
        };
      });

      setHoldings(holdingsWithPrice);

      if (masiData && masiData.status === 'success') setMasiBenchmark(masiData.data);
      if (macroD && !macroD.error) setMacroData(macroD);

    } catch (err) {
      console.error('Error loading data:', err);
    } finally {
      setLoading(false);
    }
  }, [isVirtualMode]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const fetchLeaderboard = useCallback(async () => {
    try {
      setLeaderboardLoading(true);
      setLeaderboardError(null);
      const data = await getLeaderboardAction();
      setLeaderboard(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error(err);
      setLeaderboardError(err?.message || 'Impossible de charger le classement.');
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  // Charger le classement uniquement à l'affichage de l'onglet Leaderboard
  useEffect(() => {
    if (activeTab === 'leaderboard') {
      void fetchLeaderboard();
    }
  }, [activeTab, fetchLeaderboard]);

  // Handle Search Suggestions
  useEffect(() => {
    const currentQuery = showAddModal ? newTx.symbol : (showDivModal ? newDiv.symbol : '');
    if (currentQuery.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/companies/search?q=${currentQuery}`);
        const data = await res.json();
        setSuggestions(data);
        setShowSuggestions(true);
      } catch (err) {
        console.error('Error fetching suggestions:', err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [newTx.symbol, newDiv.symbol, showAddModal, showDivModal]);

  // Close suggestions on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        symbol: newTx.symbol.toUpperCase(),
        quantity: parseFloat(newTx.quantity),
        buy_price: parseFloat(newTx.buy_price),
        buy_date: newTx.buy_date,
        type: newTx.type,
        is_virtual: isVirtualMode
      };
      if (isVirtualMode) {
        await addVirtualTransactionAction(payload);
      } else {
        await addPortfolioTransactionAction(payload);
      }
      setShowAddModal(false);
      setNewTx({ symbol: '', quantity: '', buy_price: '', buy_date: new Date().toISOString().split('T')[0], type: 'BUY' });
      loadData();
    } catch (err: any) { alert(err.message || "Erreur lors de l'enregistrement de la transaction"); }
  };

  const handleAddDividend = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addDividendAction({
        symbol: newDiv.symbol.toUpperCase(),
        amount_per_share: parseFloat(newDiv.amount_per_share),
        dividend_date: newDiv.dividend_date,
        is_virtual: isVirtualMode
      });
      setShowDivModal(false);
      setNewDiv({ symbol: '', amount_per_share: '', dividend_date: new Date().toISOString().split('T')[0] });
      loadData();
    } catch (err: any) { alert(err.message); }
  };

  const handleSaveAlert = async (symbol: string) => {
    try {
      await upsertAlertAction({
        symbol,
        sl_price: alertForm.sl_price ? parseFloat(alertForm.sl_price) : null,
        tp_price: alertForm.tp_price ? parseFloat(alertForm.tp_price) : null
      });
      setAlertSymbol(null);
      loadData();
    } catch (err: any) { alert(err.message); }
  };

  const handleSaveCapital = async () => {
    const val = parseFloat(capitalInput);
    if (!isNaN(val) && val > 0) {
      if (isVirtualMode) {
        setVirtualInitialCapital(val);
        setVirtualBalance(val);
        try {
          await resetVirtualPortfolioAction(val);
          loadData();
        } catch (err) {
          console.error('Error resetting virtual portfolio:', err);
        }
      } else {
        setInitialCapital(val);
        try {
          await upsertUserProfileAction({ initial_capital: val });
          loadData();
        } catch (err) {
          console.error('Error saving capital to DB:', err);
        }
      }
    }
    setShowCapitalInput(false);
  };

  const handleUpgrade = async () => {
    try {
      const res = await activateSandboxSubscriptionAction();
      if (res.success) {
        setSubscriptionTier('premium');
        setShowPaywallModal(false);
        setShowRoboPanel(true);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleOptimizePortfolio = async (options?: { shariaOnly?: boolean; availableCashMAD?: number }) => {
    const effectiveOptions = isVirtualMode
      ? { ...options, availableCashMAD: options?.availableCashMAD ?? virtualBalance }
      : options;
    return await optimizePortfolioAction(holdingsStats, effectiveOptions);
  };

  const exportToCsv = (txs: any[], divs: any[]) => {
    const rows = [
      ["TYPE", "SYMBOLE", "QUANTITÉ", "PRIX", "DATE"],
      ...txs.map(t => [
        InputSanitizer.sanitizeCsvCell(t.type || 'BUY'),
        InputSanitizer.sanitizeCsvCell(t.symbol),
        InputSanitizer.sanitizeCsvCell(t.quantity),
        InputSanitizer.sanitizeCsvCell(t.buy_price),
        InputSanitizer.sanitizeCsvCell(t.buy_date),
      ]),
      ["DIVIDENDE", "SYMBOLE", "-", "MONTANT_UNIT", "DATE"],
      ...divs.map(d => [
        "DIV",
        InputSanitizer.sanitizeCsvCell(d.symbol),
        "-",
        InputSanitizer.sanitizeCsvCell(d.amount_per_share),
        InputSanitizer.sanitizeCsvCell(d.dividend_date),
      ])
    ];
    const csvContent = "data:text/csv;charset=utf-8," + rows.map(e => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `aetheris_portfolio_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // 🔒 SÉCURITÉ : Limiter la taille du fichier CSV à 2 Mo maximum
    if (file.size > 2 * 1024 * 1024) {
      alert("Le fichier CSV dépasse la taille maximale autorisée (2 Mo).");
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      const lines = text.split('\n').filter(line => line.trim()).slice(0, 505);
      
      const importedTransactions = [];
      const importedDividends = [];
      
      // Skip headers
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('DIVIDENDE') && line.includes('SYMBOLE')) continue; 
        if (line.includes('TYPE') && line.includes('SYMBOLE')) continue;
        
        const cols = line.split(',');
        if (cols.length < 5) continue;
        
        const type = cols[0].trim();
        const symbol = cols[1].trim();
        
        if (type === 'DIV') {
          importedDividends.push({
            symbol,
            amount_per_share: parseFloat(cols[3]),
            dividend_date: cols[4].trim(),
            is_virtual: isVirtualMode
          });
        } else {
          importedTransactions.push({
            type: type as 'BUY' | 'SELL',
            symbol,
            quantity: parseInt(cols[2]),
            buy_price: parseFloat(cols[3]),
            buy_date: cols[4].trim(),
            is_virtual: isVirtualMode
          });
        }
      }
      
      try {
        setLoading(true);
        await bulkImportAction({ transactions: importedTransactions, dividends: importedDividends });
        loadData();
      } catch (err: any) {
        alert("Erreur lors de l'import: " + err.message);
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  // ─────────────────────────────────────────────
  // CALCULS FINANCIERS
  // ─────────────────────────────────────────────
  
  const holdingsStats = holdings.map(h => {
    const valuation = h.totalQuantity * (h.curPrice ?? 0);
    const pvBrute = valuation - h.totalCost;
    const pvNette = pvBrute > 0 ? pvBrute * (1 - TAX_ON_PROFIT) : pvBrute;
    const alert = alerts.find((a: PriceAlert) => a.symbol === h.symbol);
    const slHit = (alert?.sl_price && (h.curPrice ?? 0) <= alert.sl_price) || false;
    const tpHit = (alert?.tp_price && (h.curPrice ?? 0) >= alert.tp_price) || false;
    
    return { ...h, valuation, pvNette, slHit, tpHit, alert };
  });

  const totalInvestedNet = holdingsStats.reduce((s, h) => s + h.totalCost, 0);
  const totalMarketValue = holdingsStats.reduce((s, h) => s + h.valuation, 0);
  const totalPvNette = holdingsStats.reduce((s, h) => s + h.pvNette, 0);
  const realizedPnL = PortfolioService.calculateRealizedPnL(transactions);
  const salesHistory = PortfolioService.calculateSalesHistory(transactions);
  const dividendIncome = PortfolioService.calculateDividendIncome(dividends, holdings, transactions);
  const totalDividends = Object.values(dividendIncome).reduce((s, v) => s + v, 0);

  // Inject dividend stats into holdings
  const holdingsWithDividends = holdingsStats.map(h => {
    const totalDivs = dividendIncome[h.symbol] || 0;
    const yoc = h.totalCost > 0 ? (totalDivs / h.totalCost) * 100 : 0;
    
    // Attempt to get current dividend yield from masiBenchmark or similar if available
    // For now, we'll focus on YOC and Total Dividends
    return { 
      ...h, 
      totalDividends: totalDivs, 
      yieldOnCost: yoc 
    };
  });

  const filteredHoldings = selectedSector
    ? holdingsWithDividends.filter(h => (h.sector || 'Autres Secteurs') === selectedSector)
    : holdingsWithDividends;

  const totalPerformance = totalInvestedNet > 0 ? (totalPvNette / totalInvestedNet) * 100 : 0;
  const liquidites = isVirtualMode ? virtualBalance : (initialCapital > 0 ? initialCapital - totalInvestedNet : null);
  const investmentRate = isVirtualMode 
    ? (virtualInitialCapital > 0 ? (totalInvestedNet / virtualInitialCapital) * 100 : null) 
    : (initialCapital > 0 ? (totalInvestedNet / initialCapital) * 100 : null);

  const sectorBreakdown: Record<string, number> = {};
  holdingsStats.forEach(h => {
    const sName = h.sector || 'Autres Secteurs';
    const effectiveValuation = (h.valuation > 0 ? h.valuation : h.totalCost) || 0;
    sectorBreakdown[sName] = (sectorBreakdown[sName] || 0) + effectiveValuation;
  });

  const totalSectorValuation = Object.values(sectorBreakdown).reduce((s, v) => s + v, 0);

  const sectors = Object.entries(sectorBreakdown)
    .map(([name, val], i) => ({ 
      name, 
      val, 
      pct: totalSectorValuation > 0 ? (val / totalSectorValuation) * 100 : 0, 
      color: COLORS[i % COLORS.length] 
    }))
    .sort((a, b) => b.val - a.val);

  const calcRiskScore = (stats: any[]) => {
    if (stats.length === 0) return { score: 0, label: 'FAIBLE', color: '#10b981' };
    const maxWeight = Math.max(...stats.map(s => (s.valuation / totalMarketValue) * 100));
    if (maxWeight > 60) return { score: 90, label: 'CRITIQUE', color: '#ef4444' };
    if (maxWeight > 40) return { score: 60, label: 'ÉLEVÉ', color: '#f59e0b' };
    if (maxWeight > 25) return { score: 30, label: 'MODÉRÉ', color: '#3b82f6' };
    return { score: 10, label: 'SAIN', color: '#10b981' };
  };
  const riskScore = calcRiskScore(holdingsStats);

  return (
    <div className="app-container">
      <Sidebar history={[]} onSelect={() => {}} activeAgent="STRATEGY" onAgentChange={() => {}} isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
      <Header onOpenSidebar={() => setIsSidebarOpen(!isSidebarOpen)} />
      <main className="main-content">
        <div className="max-container">
          <header className="terminal-header animate-fade-in">
            <div className="header-identity">
              <div className="identity-block">
                <Briefcase size={14} className="text-emerald" />
                <span className="mono-tiny text-emerald">GESTIONNAIRE D'ACTIFS ALPHA</span>
              </div>
              <div className="title-row">
                <h1 className="title-h1">Mon Portefeuille</h1>
                <div className="market-badge opacity-70">{isVirtualMode ? 'COMPTE DE PAPER TRADING' : 'VALEUR RÉELLE & PMP'}</div>
              </div>
            </div>
             {/* ── Actions Desktop (cachées sur tablette/mobile) ─── */}
             <div className="header-actions-row desktop-actions">
               <button 
                 onClick={() => setIsVirtualMode(!isVirtualMode)}
                 className="action-chip"
                 style={{
                   background: isVirtualMode ? 'linear-gradient(135deg, #a855f7 0%, #7c3aed 100%)' : 'rgba(255,255,255,0.05)',
                   border: isVirtualMode ? '1px solid rgba(168,85,247,0.5)' : '1px solid rgba(255,255,255,0.1)',
                   color: '#fff', fontWeight: 'bold',
                 }}
               >
                 <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                 <span className="mono-tiny">{isVirtualMode ? '🎮 PAPER' : '💰 RÉEL'}</span>
               </button>

               <button 
                 onClick={() => subscriptionTier !== 'premium' ? setShowPaywallModal(true) : null}
                 className={`action-chip ${subscriptionTier === 'premium' ? 'premium-gold' : 'free-badge'}`}
               >
                 <Sparkles size={12} />
                 <span className="mono-tiny">{subscriptionTier === 'premium' ? '👑 PRO' : '⭐ FREE'}</span>
               </button>
               
               <button 
                 onClick={() => subscriptionTier !== 'premium' ? setShowPaywallModal(true) : setShowRoboPanel(!showRoboPanel)}
                 className={`action-chip purple ${showRoboPanel ? 'active' : ''}`}
               >
                 <Zap size={12} />
                 <span className="mono-tiny">ROBO</span>
               </button>

               {masiBenchmark && (
                 <div className={`benchmark-chip ${masiBenchmark.variationValue >= 0 ? 'bull' : 'bear'}`}>
                   <BarChart2 size={12} />
                   <span className="mono-tiny">MASI {masiBenchmark.variation}</span>
                 </div>
               )}
               <input type="file" ref={fileInputRef} accept=".csv" onChange={handleImportCsv} style={{ display: 'none' }} />
               <button onClick={() => fileInputRef.current?.click()} className="action-chip"><Upload size={12} /> <span className="mono-tiny">IMPORT</span></button>
               <button onClick={() => exportToCsv(transactions, dividends)} className="action-chip"><Download size={12} /> <span className="mono-tiny">EXPORT</span></button>
               <button onClick={() => setShowDivModal(true)} className="action-chip emerald"><Gift size={12} /> <span className="mono-tiny">DIVIDENDE</span></button>
               <button onClick={() => setShowAddModal(true)} className="action-chip white"><Plus size={12} /> <span className="mono-tiny">ORDRE</span></button>
             </div>
          </header>

          {/* ── Barre d'actions scrollable Mobile / Tablette ── */}
          <div className="mobile-portfolio-actions" role="toolbar" aria-label="Actions rapides portefeuille">
            <button
              type="button"
              onClick={() => setIsVirtualMode(!isVirtualMode)}
              className={`action-chip ${isVirtualMode ? 'paper-active' : ''}`}
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              <span className="mono-tiny">{isVirtualMode ? '🎮 PAPER' : '💰 RÉEL'}</span>
            </button>

            <button
              type="button"
              onClick={() => subscriptionTier !== 'premium' ? setShowPaywallModal(true) : null}
              className={`action-chip ${subscriptionTier === 'premium' ? 'premium-gold' : 'free-badge'}`}
            >
              <Sparkles size={12} />
              <span className="mono-tiny">{subscriptionTier === 'premium' ? '👑 PRO' : '⭐ FREE'}</span>
            </button>

            <button
              type="button"
              onClick={() => subscriptionTier !== 'premium' ? setShowPaywallModal(true) : setShowRoboPanel(!showRoboPanel)}
              className={`action-chip purple ${showRoboPanel ? 'active' : ''}`}
            >
              <Zap size={12} />
              <span className="mono-tiny">ROBO</span>
            </button>

            <button type="button" onClick={() => setShowDivModal(true)} className="action-chip emerald">
              <Gift size={12} />
              <span className="mono-tiny">+ DIVIDENDE</span>
            </button>

            <button type="button" onClick={() => fileInputRef.current?.click()} className="action-chip">
              <Upload size={12} />
              <span className="mono-tiny">IMPORT</span>
            </button>

            <button type="button" onClick={() => exportToCsv(transactions, dividends)} className="action-chip">
              <Download size={12} />
              <span className="mono-tiny">EXPORT</span>
            </button>

            {masiBenchmark && (
              <div className={`benchmark-chip ${masiBenchmark.variationValue >= 0 ? 'bull' : 'bear'}`}>
                <BarChart2 size={12} />
                <span className="mono-tiny">MASI {masiBenchmark.variation}</span>
              </div>
            )}
          </div>

          <PortfolioStats 
            loading={loading}
            totalInvestedNet={totalInvestedNet}
            totalMarketValue={totalMarketValue}
            totalPvNette={totalPvNette}
            realizedPnL={realizedPnL}
            totalPerformance={totalPerformance}
            totalDividends={totalDividends}
            initialCapital={initialCapital}
            liquidites={liquidites}
            investmentRate={investmentRate}
            riskScore={riskScore}
            inflationRate={macroData?.inflation?.value || 0.9}
            masiReturn={masiBenchmark?.variationValue || 0}
            showCapitalInput={showCapitalInput}
            capitalInput={capitalInput}
            setCapitalInput={setCapitalInput}
            setShowCapitalInput={setShowCapitalInput}
            handleSaveCapital={handleSaveCapital}
            onOpenSalesHistory={() => setActiveTab('history')}
          />

          {showRoboPanel && subscriptionTier === 'premium' && (
            <RoboAdvisorPanel 
              holdings={holdings} 
              onOptimize={handleOptimizePortfolio}
              isVirtualMode={isVirtualMode}
            />
          )}

          <div className="portfolio-charts-grid">
            <PortfolioEvolutionChart 
              currentValue={totalMarketValue} 
              performancePct={totalPerformance}
              transactions={transactions}
              masiBenchmark={masiBenchmark}
            />
            <SectorAllocationDonut 
              sectors={sectors} 
              selectedSector={selectedSector} 
              onSelectSector={setSelectedSector} 
            />
          </div>

          <div className="tab-strip">
            <button className={`tab-btn ${activeTab === 'positions' ? 'active' : ''}`} onClick={() => setActiveTab('positions')}>
              <Briefcase size={13} /> Positions ({holdings.length})
            </button>
            <button className={`tab-btn ${activeTab === 'history' ? 'active' : ''}`} onClick={() => setActiveTab('history')}>
              <History size={13} /> Historique &amp; Ventes ({salesHistory.length})
            </button>
            <button className={`tab-btn ${activeTab === 'dividends' ? 'active' : ''}`} onClick={() => setActiveTab('dividends')}>
              <Gift size={13} /> Dividendes ({dividends.length})
            </button>
            <button className={`tab-btn ${activeTab === 'leaderboard' ? 'active' : ''}`} onClick={() => setActiveTab('leaderboard')}>
              <Trophy size={13} /> Classement (Paper)
            </button>
            <button className={`tab-btn ${activeTab === 'alerts_settings' ? 'active' : ''}`} onClick={() => setActiveTab('alerts_settings')}>
              <Bell size={13} /> Paramètres Alertes
            </button>
          </div>

          {activeTab === 'positions' && (
            <>
              {selectedSector && (
                <div className="active-filter-bar animate-fade-in">
                  <span className="mono-tiny filter-label">SECTEUR FILTRÉ : {selectedSector.toUpperCase()}</span>
                  <button className="clear-filter-btn mono-tiny" onClick={() => setSelectedSector(null)}>✕ EFFACER LE FILTRE</button>
                </div>
              )}
              <PortfolioTable 
                holdings={filteredHoldings}
                alerts={alerts}
                totalMarketValue={totalMarketValue}
                expandedSymbol={expandedSymbol}
                setExpandedSymbol={setExpandedSymbol}
                alertSymbol={alertSymbol}
                setAlertSymbol={setAlertSymbol}
                alertForm={alertForm}
                setAlertForm={setAlertForm}
                handleSaveAlert={handleSaveAlert}
                deletePortfolioTransactionAction={deletePortfolioTransactionAction}
                loadData={loadData}
                setShowAddModal={setShowAddModal}
                onNavigateToStock={(symbol) => router.push(`/console?q=${encodeURIComponent(symbol)}`)}
              />
            </>
          )}

          {activeTab === 'history' && (
            <SalesHistoryTable
              salesHistory={salesHistory}
              transactions={transactions}
              setShowAddModal={setShowAddModal}
              onDeleteTransaction={(id) => deletePortfolioTransactionAction(id).then(loadData)}
            />
          )}

          {activeTab === 'dividends' && (
            <DividendTable 
              dividends={dividends}
              holdings={holdings}
              setShowDivModal={setShowDivModal}
              onDeleteDividend={(id) => deleteDividendAction(id).then(loadData)}
            />
          )}

          {activeTab === 'alerts_settings' && (
            <div className="alerts-settings-panel glass-heavy animate-fade-in">
              <h3 className="mono alerts-panel-title">
                <Sparkles size={16} /> CONFIGURATION DES ALERTES (TELEGRAM / WHATSAPP)
              </h3>
              <p className="alerts-panel-desc">
                Recevez des notifications instantanées sur votre téléphone lorsque les cours de la Bourse de Casablanca atteignent vos seuils de Stop-Loss (SL) ou Take-Profit (TP).
              </p>

              <form onSubmit={async (e) => {
                e.preventDefault();
                setAlertsFeedback(null);
                try {
                  setLoading(true);
                  const res = await upsertUserProfileAction({
                    telegram_chat_id: telegramChatId,
                    whatsapp_phone: whatsappPhone,
                    alert_channel: alertChannel,
                    username: username
                  });
                  if (res && !res.success) {
                    setAlertsFeedback({ type: 'error', text: res.error || 'Erreur de sauvegarde' });
                  } else {
                    setAlertsFeedback({ type: 'success', text: "Paramètres d'alertes enregistrés avec succès !" });
                  }
                  setTimeout(() => setAlertsFeedback(null), 4500);
                } catch (err: any) {
                  setAlertsFeedback({ type: 'error', text: err.message || 'Erreur de sauvegarde' });
                  setTimeout(() => setAlertsFeedback(null), 4500);
                } finally {
                  setLoading(false);
                }
              }} className="alerts-form">
                {alertsFeedback && (
                  <div className={`alerts-feedback ${alertsFeedback.type}`}>
                    {alertsFeedback.text}
                  </div>
                )}
                
                <div className="alerts-field">
                  <label className="mono alerts-label">NOM D'UTILISATEUR (COMPÉTITION)</label>
                  <input 
                    type="text" 
                    value={username} 
                    onChange={e => setUsername(e.target.value)} 
                    placeholder="Saisissez un pseudo pour le classement" 
                    className="alerts-input"
                  />
                </div>

                <div className="alerts-field">
                  <label className="mono alerts-label">CANAL DE NOTIFICATION</label>
                  <select 
                    value={alertChannel} 
                    onChange={e => setAlertChannel(e.target.value)}
                    className="alerts-input"
                  >
                    <option value="EMAIL">📧 Email uniquement</option>
                    <option value="TELEGRAM">✈️ Telegram uniquement</option>
                    <option value="WHATSAPP">💬 WhatsApp uniquement</option>
                    <option value="ALL">🔥 Tous les canaux (Email + Telegram + WhatsApp)</option>
                  </select>
                </div>

                <div className="alerts-section">
                  <h4 className="mono alerts-section-title blue">1. Configurer Telegram</h4>
                  <p className="alerts-help">
                    1. Ouvrez l'application Telegram et cherchez le bot <b>@AetherisAlertBot</b> (ou le bot de votre entreprise).<br/>
                    2. Cliquez sur <b>Démarrer (/start)</b>.<br/>
                    3. Envoyez un message au bot <b>@userinfobot</b> ou <b>@getidsbot</b> pour récupérer votre <b>Chat ID</b> personnel.<br/>
                    4. Copiez et collez votre Chat ID ci-dessous.
                  </p>
                  <input 
                    type="text" 
                    value={telegramChatId} 
                    onChange={e => setTelegramChatId(e.target.value)} 
                    placeholder="Votre Chat ID Telegram (ex: 123456789)" 
                    className="alerts-input"
                  />
                </div>

                <div className="alerts-section">
                  <h4 className="mono alerts-section-title emerald">2. Configurer WhatsApp (via CallMeBot)</h4>
                  <p className="alerts-help">
                    1. Enregistrez le numéro de téléphone de CallMeBot dans vos contacts : <b>+34 644 97 50 14</b>.<br/>
                    2. Envoyez le message suivant par WhatsApp : <b>I allow callmebot to send me messages</b>.<br/>
                    3. Attendez de recevoir le message contenant votre clé d'API WhatsApp.<br/>
                    4. Renseignez votre numéro de téléphone (au format international, ex: 212600000000) ci-dessous.
                  </p>
                  <input 
                    type="tel"
                    inputMode="tel"
                    value={whatsappPhone} 
                    onChange={e => setWhatsappPhone(e.target.value)} 
                    placeholder="Votre numéro de téléphone (ex: 212600000000)" 
                    className="alerts-input"
                  />
                </div>

                <button 
                  type="submit" 
                  disabled={loading}
                  className="alerts-submit-btn"
                >
                  {loading ? 'Enregistrement en cours...' : 'ENREGISTRER LES CONFIGURATIONS'}
                </button>

              </form>
            </div>
          )}

          {activeTab === 'leaderboard' && (
            <div className="leaderboard-panel glass-heavy animate-fade-in">
              <h3 className="mono alerts-panel-title">
                <Trophy size={16} /> CLASSEMENT DES COMPÉTITORS (PAPER TRADING)
              </h3>
              <p className="alerts-panel-desc">
                Découvrez les investisseurs les plus performants de la Bourse de Casablanca sur la base de leur portefeuille virtuel (Paper Trading).
              </p>

              {leaderboardLoading ? (
                <div className="leaderboard-empty">
                  Chargement du classement...
                </div>
              ) : leaderboardError ? (
                <div className="leaderboard-empty">
                  <p style={{ color: '#fda4af', marginBottom: '0.75rem' }}>{leaderboardError}</p>
                  <button type="button" onClick={() => void fetchLeaderboard()} className="lb-retry-btn mono">
                    RÉESSAYER
                  </button>
                </div>
              ) : leaderboard.length === 0 ? (
                <div className="leaderboard-empty">
                  <p style={{ marginBottom: '0.75rem' }}>Aucun participant enregistré pour le moment.</p>
                  <button type="button" onClick={() => void fetchLeaderboard()} className="lb-retry-btn mono">
                    ACTUALISER
                  </button>
                </div>
              ) : (
                <>
                  {/* Vue Desktop */}
                  <div className="desktop-only-container table-scroll">
                    <table className="leaderboard-table">
                      <thead>
                        <tr>
                          <th>Rang</th>
                          <th>Trader</th>
                          <th className="num">Valeur Portefeuille</th>
                          <th className="num">Trésorerie</th>
                          <th className="num">Actions</th>
                          <th className="num">Performance (ROI)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {leaderboard.map((item, index) => {
                          const isTop3 = index < 3;
                          const badgeColor = index === 0 ? '#f59e0b' : index === 1 ? '#cbd5e1' : index === 2 ? '#b45309' : '';
                          const isCurrentUser = Boolean(item.isCurrentUser);
                          
                          return (
                            <tr 
                              key={item.userId} 
                              className={isCurrentUser ? 'is-me' : ''}
                            >
                              <td>
                                {isTop3 ? (
                                  <span className="rank-medal" style={{ background: badgeColor }}>
                                    {index + 1}
                                  </span>
                                ) : (
                                  <span className="mono rank-num">{index + 1}</span>
                                )}
                              </td>
                              <td>
                                <span className="trader-name">{item.username}</span>
                                {isCurrentUser && <span className="mono-tiny you-badge">VOUS</span>}
                              </td>
                              <td className="num mono">
                                {item.totalValue.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} MAD
                              </td>
                              <td className="num mono muted">
                                {item.virtualBalance.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} MAD
                              </td>
                              <td className="num mono muted">
                                {item.stockValuation.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} MAD
                              </td>
                              <td className={`num mono ${item.roi >= 0 ? 'text-emerald' : 'text-rose'}`}>
                                {item.roi >= 0 ? '▲' : '▼'} {Math.abs(item.roi).toFixed(2)} %
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Vue Cartes Mobile */}
                  <div className="mobile-cards-list">
                    {leaderboard.map((item, index) => {
                      const isTop3 = index < 3;
                      const badgeColor = index === 0 ? '#f59e0b' : index === 1 ? '#cbd5e1' : index === 2 ? '#b45309' : '';
                      const isCurrentUser = Boolean(item.isCurrentUser);

                      return (
                        <div key={item.userId} className={`history-mobile-card lb-card ${isCurrentUser ? 'is-me' : ''}`}>
                          <div className="lb-card-top">
                            <div className="lb-card-user">
                              {isTop3 ? (
                                <span className="rank-medal" style={{ background: badgeColor }}>{index + 1}</span>
                              ) : (
                                <span className="mono rank-pill">#{index + 1}</span>
                              )}
                              <span className="trader-name">{item.username}</span>
                              {isCurrentUser && <span className="mono-tiny you-badge">VOUS</span>}
                            </div>
                            <span className={`mono lb-roi-pill ${item.roi >= 0 ? 'bull' : 'bear'}`}>
                              {item.roi >= 0 ? '▲' : '▼'} {Math.abs(item.roi).toFixed(2)} %
                            </span>
                          </div>
                          <div className="lb-card-metrics">
                            <div className="lb-metric">
                              <span className="lb-m-label">VALEUR TOTALE</span>
                              <span className="mono lb-m-val">{item.totalValue.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} MAD</span>
                            </div>
                            <div className="lb-metric">
                              <span className="lb-m-label">TRÉSORERIE</span>
                              <span className="mono lb-m-sub">{item.virtualBalance.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} MAD</span>
                            </div>
                            <div className="lb-metric">
                              <span className="lb-m-label">ACTIONS</span>
                              <span className="mono lb-m-sub">{item.stockValuation.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} MAD</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* ── FAB flottant d'ajout d'ordre (Mobile / Tablette) ── */}
      <button
        type="button"
        className="portfolio-mobile-fab"
        onClick={() => setShowAddModal(true)}
        aria-label="Ajouter un ordre"
      >
        <Plus size={24} />
      </button>

      <AddTransactionModal 
        showAddModal={showAddModal}
        setShowAddModal={setShowAddModal}
        holdings={holdings}
        newTx={newTx}
        setNewTx={setNewTx}
        suggestions={suggestions}
        showSuggestions={showSuggestions}
        setShowSuggestions={setShowSuggestions}
        searchRef={searchRef}
        handleAddTransaction={handleAddTransaction}
      />

      <AddDividendModal 
        showDivModal={showDivModal}
        setShowDivModal={setShowDivModal}
        newDiv={newDiv}
        setNewDiv={setNewDiv}
        handleAddDividend={handleAddDividend}
        holdings={holdings}
        suggestions={suggestions}
        showSuggestions={showSuggestions}
        setShowSuggestions={setShowSuggestions}
        searchRef={searchRef}
      />

      <PremiumPaywallModal 
        isOpen={showPaywallModal}
        onClose={() => setShowPaywallModal(false)}
        onUpgrade={handleUpgrade}
      />

      <style jsx>{`
        /* ── Base Layout ── */
        .max-container { width: 100%; max-width: 1650px; margin: 0 auto; padding: 1rem 0.75rem; }
        .terminal-header { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 1.25rem; flex-wrap: wrap; gap: 0.75rem; }
        .header-identity { display: flex; flex-direction: column; gap: 0.4rem; }
        .identity-block { display: flex; align-items: center; gap: 0.5rem; }
        .title-row { display: flex; align-items: baseline; gap: 0.75rem; flex-wrap: wrap; }
        .title-h1 { font-size: 1.65rem; font-weight: 900; letter-spacing: -0.04em; }
        .market-badge { background: rgba(255,255,255,0.05); padding: 4px 10px; border-radius: 6px; font-size: 10px; font-weight: 800; font-family: 'JetBrains Mono', monospace; }

        /* ── Actions Desktop & Barre Mobile Scrollable ── */
        .header-actions-row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
        .mobile-portfolio-actions { display: none; }
        .portfolio-mobile-fab { display: none; }
        .action-chip { display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0.95rem; border-radius: 100px; border: 1px solid var(--border-glass); background: rgba(255,255,255,0.03); color: #94a3b8; cursor: pointer; transition: all 0.2s; font-size: 10px; font-family: 'JetBrains Mono', monospace; font-weight: 800; min-height: 38px; white-space: nowrap; flex-shrink: 0; }
        .action-chip:hover { color: #fff; background: rgba(255,255,255,0.07); }
        .action-chip:active { transform: scale(0.96); }
        .action-chip.paper-active { background: linear-gradient(135deg, #a855f7 0%, #7c3aed 100%); border-color: rgba(168,85,247,0.5); color: #fff; }
        .action-chip.purple.active { background: rgba(168,85,247,0.18); border-color: rgba(168,85,247,0.45); color: #d8b4fe; }
        .action-chip.emerald { color: #10b981; border-color: rgba(16,185,129,0.22); }
        .action-chip.white { color: #fff; background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.15); }
        .benchmark-chip { display: flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.85rem; border-radius: 100px; border: 1px solid; font-size: 10px; font-family: 'JetBrains Mono', monospace; font-weight: 800; white-space: nowrap; flex-shrink: 0; min-height: 38px; }
        .benchmark-chip.bull { color: #10b981; border-color: rgba(16,185,129,0.2); background: rgba(16,185,129,0.05); }
        .benchmark-chip.bear { color: #ef4444; border-color: rgba(244,63,94,0.2); background: rgba(244,63,94,0.05); }

        /* ── Swipeable Tabs ── */
        .tab-strip { 
          display: flex; 
          gap: 0.5rem; 
          margin-bottom: 1.25rem; 
          overflow-x: auto; 
          scroll-snap-type: x mandatory; 
          -webkit-overflow-scrolling: touch; 
          padding-bottom: 4px;
          scrollbar-width: none;
        }
        .tab-strip::-webkit-scrollbar { display: none; }
        .tab-btn { 
          display: flex; 
          align-items: center; 
          gap: 0.5rem; 
          padding: 0.75rem 1.15rem;
          min-height: 44px;
          border-radius: 0.75rem; 
          border: 1px solid var(--border-glass); 
          background: rgba(10, 14, 23, 0.6); 
          color: #64748b; 
          cursor: pointer; 
          font-size: 12px; 
          font-weight: 700; 
          white-space: nowrap; 
          scroll-snap-align: start; 
          flex-shrink: 0; 
          transition: all 0.2s ease;
          -webkit-tap-highlight-color: transparent;
        }
        .tab-btn:active { transform: scale(0.97); }
        .tab-btn.active { 
          background: rgba(255,255,255,0.08); 
          color: #fff; 
          border-color: rgba(255,255,255,0.2); 
          box-shadow: 0 0 15px rgba(255,255,255,0.05); 
        }

        /* ── Panels Alertes & Leaderboard ── */
        .alerts-settings-panel, .leaderboard-panel {
          padding: 2rem;
          border-radius: 1rem;
          margin-top: 1rem;
          color: #fff;
        }
        .alerts-settings-panel {
          max-width: 820px;
        }
        .alerts-feedback {
          padding: 0.75rem 1rem;
          border-radius: 10px;
          font-size: 0.85rem;
          font-weight: 600;
        }
        .alerts-feedback.success {
          background: rgba(16, 185, 129, 0.14);
          border: 1px solid rgba(16, 185, 129, 0.35);
          color: #34d399;
        }
        .alerts-feedback.error {
          background: rgba(244, 63, 94, 0.14);
          border: 1px solid rgba(244, 63, 94, 0.35);
          color: #fb7185;
        }
        .alerts-panel-title {
          color: #a855f7;
          display: flex;
          align-items: center;
          gap: 0.5rem;
          font-size: 1rem;
          font-weight: 800;
          margin-bottom: 0.65rem;
        }
        .alerts-panel-desc {
          font-size: 0.85rem;
          color: #94a3b8;
          line-height: 1.55;
          margin-bottom: 1.5rem;
        }
        .alerts-form { display: flex; flex-direction: column; gap: 1.25rem; }
        .alerts-field { display: flex; flex-direction: column; gap: 0.5rem; }
        .alerts-label { font-size: 11px; color: #a855f7; font-weight: 700; letter-spacing: 0.04em; }
        .alerts-input {
          width: 100%;
          min-height: 44px;
          background: rgba(0, 0, 0, 0.45);
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 0.65rem;
          padding: 0.7rem 0.9rem;
          color: #fff;
          font-size: 14px;
          outline: none;
        }
        .alerts-input:focus { border-color: rgba(168, 85, 247, 0.5); }
        .alerts-section {
          border-top: 1px solid rgba(255, 255, 255, 0.06);
          padding-top: 1.25rem;
          display: flex;
          flex-direction: column;
          gap: 0.6rem;
        }
        .alerts-section-title { font-size: 13px; font-weight: 800; }
        .alerts-section-title.blue { color: #3b82f6; }
        .alerts-section-title.emerald { color: #10b981; }
        .alerts-help { font-size: 12px; color: #94a3b8; line-height: 1.5; }
        .alerts-submit-btn {
          width: 100%;
          min-height: 48px;
          background: linear-gradient(135deg, #a855f7 0%, #7c3aed 100%);
          color: #fff;
          border: none;
          border-radius: 0.75rem;
          padding: 0.85rem 1.25rem;
          font-weight: 800;
          font-size: 12px;
          letter-spacing: 0.05em;
          cursor: pointer;
          margin-top: 0.5rem;
        }

        .leaderboard-empty { text-align: center; padding: 2.5rem 1rem; color: #94a3b8; }
        .lb-retry-btn {
          padding: 0.55rem 1rem;
          border-radius: 0.6rem;
          border: 1px solid rgba(16, 185, 129, 0.35);
          background: rgba(16, 185, 129, 0.14);
          color: #34d399;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
        }
        .chart-lazy-placeholder {
          height: 320px;
          border-radius: 1rem;
          border: 1px solid rgba(255, 255, 255, 0.06);
          background: rgba(13, 19, 31, 0.6);
        }
        .leaderboard-table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; }
        .leaderboard-table th {
          text-align: left;
          padding: 0.75rem;
          border-bottom: 1px solid rgba(255,255,255,0.1);
          color: #64748b;
          font-size: 11px;
          text-transform: uppercase;
          font-family: 'JetBrains Mono', monospace;
        }
        .leaderboard-table th.num, .leaderboard-table td.num { text-align: right; }
        .leaderboard-table td { padding: 0.85rem 0.75rem; border-bottom: 1px solid rgba(255,255,255,0.04); font-size: 13px; }
        .leaderboard-table td.muted { color: #94a3b8; }
        .leaderboard-table tr.is-me { background: rgba(168, 85, 247, 0.07); font-weight: 700; }
        .rank-medal {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border-radius: 50%;
          color: #000;
          font-weight: 900;
          font-size: 11px;
          flex-shrink: 0;
        }
        .rank-num { color: #64748b; padding-left: 6px; }
        .rank-pill { color: #94a3b8; font-size: 12px; font-weight: 800; background: rgba(255,255,255,0.05); padding: 2px 7px; border-radius: 6px; }
        .trader-name { color: #f8fafc; font-weight: 700; }
        .you-badge { font-size: 9px; padding: 2px 6px; background: rgba(168, 85, 247, 0.22); color: #d8b4fe; border-radius: 4px; margin-left: 6px; }

        .lb-card.is-me { border-color: rgba(168, 85, 247, 0.4); background: rgba(168, 85, 247, 0.07); }
        .lb-card-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.75rem; }
        .lb-card-user { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
        .lb-roi-pill { font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 999px; white-space: nowrap; }
        .lb-roi-pill.bull { background: rgba(16, 185, 129, 0.14); color: #10b981; }
        .lb-roi-pill.bear { background: rgba(244, 63, 94, 0.14); color: #fb7185; }
        .lb-card-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 0.65rem; }
        .lb-metric { display: flex; flex-direction: column; gap: 2px; }
        .lb-m-label { font-size: 8.5px; color: #64748b; font-weight: 800; letter-spacing: 0.04em; }
        .lb-m-val { font-size: 12px; color: #fff; font-weight: 800; }
        .lb-m-sub { font-size: 11px; color: #94a3b8; }

        @media (max-width: 1024px) {
          .desktop-actions { display: none !important; }
          .mobile-portfolio-actions {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
            padding: 0 0 0.75rem;
            margin-bottom: 0.25rem;
          }
          .mobile-portfolio-actions::-webkit-scrollbar { display: none; }
          .portfolio-mobile-fab {
            display: flex;
            align-items: center;
            justify-content: center;
            position: fixed;
            right: 16px;
            bottom: calc(var(--bottom-nav-height) + var(--sab) + 16px);
            width: 56px;
            height: 56px;
            border-radius: 50%;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: linear-gradient(135deg, #a855f7 0%, #7c3aed 100%);
            color: #fff;
            cursor: pointer;
            box-shadow: 0 10px 28px rgba(124, 58, 237, 0.45);
            z-index: var(--z-fab);
            transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.16s ease;
            -webkit-tap-highlight-color: transparent;
          }
          .portfolio-mobile-fab:active { transform: scale(0.92); box-shadow: 0 4px 14px rgba(124, 58, 237, 0.35); }
          .portfolio-charts-grid { grid-template-columns: 1fr !important; }
        }

        @media (max-width: 768px) {
          .title-h1 { font-size: 1.3rem; }
          .max-container { padding: 0.5rem 0; }
          .alerts-settings-panel, .leaderboard-panel { padding: 1.15rem; }
          .alerts-input { font-size: 16px; }
        }

        /* ── Filtres & divers ── */
        .active-filter-bar { display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 1.25rem; border-radius: 0.75rem; background: rgba(59,130,246,0.05); border: 1px solid rgba(59,130,246,0.2); margin-bottom: 1rem; }
        .clear-filter-btn { background: transparent; border: none; color: #3b82f6; cursor: pointer; font-weight: 800; font-family: 'JetBrains Mono', monospace; transition: color 0.2s; min-height: 36px; }
        .clear-filter-btn:hover { color: #fff; }

        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

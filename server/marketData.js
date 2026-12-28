const demoQuotes = {
  'RELIANCE.BSE': { price: 1468.3, change: 1.42 }, 'TCS.BSE': { price: 3891.25, change: -0.68 },
  'HDFCBANK.BSE': { price: 1722.8, change: 0.83 }, 'NIFTYBEES.BSE': { price: 257.65, change: 1.12 },
  PARAGPARIKH: { price: 82.41, change: 0.76 }, 'GOLDBEES.BSE': { price: 62.18, change: -0.24 },
  GOLD: { price: 7245, change: 0.38 }, BTC: { price: 5812500, change: 2.31 }
};

const alphaCache = new Map();
const alphaFailures = new Map();
const alphaPending = new Set();
const upstoxCache = new Map();
const upstoxFailures = new Map();
const upstoxPending = new Map();
const instrumentCache = new Map();
let amfiCache = null;
let amfiCacheAt = 0;
let amfiPending = null;
const ALPHA_TTL = 24 * 60 * 60 * 1000;
const UPSTOX_TTL = 15 * 1000;
const FAILURE_TTL = 60 * 60 * 1000;
let alphaQueue = Promise.resolve();
let nextAlphaRequestAt = 0;

async function fetchAlphaQuote(symbol) {
  const url = new URL('https://www.alphavantage.co/query');
  url.searchParams.set('function', 'GLOBAL_QUOTE');
  url.searchParams.set('symbol', symbol);
  url.searchParams.set('apikey', process.env.ALPHA_VANTAGE_API_KEY);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Alpha Vantage HTTP ${response.status}`);
  const payload = await response.json();
  const row = payload['Global Quote'];
  if (!row || !row['05. price']) {
    const detail = payload.Note || payload.Information || payload['Error Message'];
    throw new Error(detail || `No quote returned for ${symbol}; verify the provider symbol.`);
  }
  return {
    price: Number(row['05. price']),
    change: Number.parseFloat(row['10. change percent'] || '0'),
    asOf: row['07. latest trading day'],
    source: 'alpha_vantage'
  };
}

function scheduleAlphaRefresh(symbol) {
  const failedAt = alphaFailures.get(symbol)?.savedAt;
  if (alphaPending.has(symbol) || (failedAt && Date.now() - failedAt < ALPHA_TTL)) return;
  alphaPending.add(symbol);
  alphaQueue = alphaQueue.then(async () => {
    const wait = Math.max(0, nextAlphaRequestAt - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    nextAlphaRequestAt = Date.now() + 12_000;
    try {
      alphaCache.set(symbol, { quote: await fetchAlphaQuote(symbol), savedAt: Date.now() });
      alphaFailures.delete(symbol);
    } catch (error) {
      alphaFailures.set(symbol, { savedAt: Date.now(), message: error.message });
      console.error(`Alpha Vantage quote unavailable for ${symbol}: ${error.message}`);
    } finally { alphaPending.delete(symbol); }
  }).catch(error => console.error('Alpha Vantage refresh queue failed:', error.message));
}

function splitUpstoxSymbol(rawSymbol) {
  const match = rawSymbol.match(/^(.*)\.(NSE|BSE)$/i);
  return match
    ? { symbol: match[1].toUpperCase(), exchange: match[2].toUpperCase() }
    : { symbol: rawSymbol.toUpperCase(), exchange: 'NSE' };
}

async function findUpstoxInstrument(rawSymbol, token) {
  const { symbol, exchange } = splitUpstoxSymbol(rawSymbol);
  const cacheKey = `${exchange}:${symbol}`;
  const cached = instrumentCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < 24 * 60 * 60 * 1000) return cached.instrument;

  const url = new URL('https://api.upstox.com/v2/instruments/search');
  url.searchParams.set('query', symbol);
  url.searchParams.set('exchanges', exchange);
  url.searchParams.set('segments', 'EQ');
  url.searchParams.set('page_number', '1');
  url.searchParams.set('records', '30');
  const response = await fetch(url, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.errors?.[0]?.message || `Upstox instrument search failed (${response.status}).`);
  const candidates = Array.isArray(payload.data) ? payload.data : [];
  const instrument = candidates.find(item => item.exchange === exchange && item.segment === `${exchange}_EQ` && item.trading_symbol?.toUpperCase() === symbol);
  if (!instrument?.instrument_key) throw new Error(`Upstox could not find ${exchange} equity symbol ${symbol}.`);
  instrumentCache.set(cacheKey, { instrument, savedAt: Date.now() });
  return instrument;
}

async function fetchUpstoxQuote(rawSymbol) {
  const token = process.env.UPSTOX_ANALYTICS_TOKEN;
  const instrument = await findUpstoxInstrument(rawSymbol, token);
  const url = new URL('https://api.upstox.com/v3/market-quote/ltp');
  url.searchParams.set('instrument_key', instrument.instrument_key);
  const response = await fetch(url, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  const payload = await response.json();
  if (!response.ok || payload.status !== 'success') throw new Error(payload.errors?.[0]?.message || `Upstox quote failed (${response.status}).`);
  const quote = Object.values(payload.data || {})[0];
  if (!quote || !Number.isFinite(Number(quote.last_price))) throw new Error(`Upstox returned no price for ${rawSymbol}.`);
  const previousClose = Number(quote.cp);
  return {
    price: Number(quote.last_price),
    change: previousClose > 0 ? ((Number(quote.last_price) - previousClose) / previousClose) * 100 : null,
    asOf: new Date().toISOString(),
    source: 'upstox',
    instrumentKey: instrument.instrument_key
  };
}

function scheduleUpstoxRefresh(symbol) {
  const inFlight = upstoxPending.get(symbol);
  if (inFlight) return inFlight;
  const failedAt = upstoxFailures.get(symbol)?.savedAt;
  if (failedAt && Date.now() - failedAt < FAILURE_TTL) return Promise.resolve(null);
  const request = fetchUpstoxQuote(symbol).then(quote => {
    upstoxCache.set(symbol, { quote, savedAt: Date.now() });
    upstoxFailures.delete(symbol);
    return quote;
  }).catch(error => {
    upstoxFailures.set(symbol, { savedAt: Date.now(), message: error.message });
    console.error(`Upstox quote unavailable for ${symbol}: ${error.message}`);
    return null;
  }).finally(() => upstoxPending.delete(symbol));
  upstoxPending.set(symbol, request);
  return request;
}

async function getUpstoxQuote(symbol) {
  const cached = upstoxCache.get(symbol);
  if (cached && Date.now() - cached.savedAt < UPSTOX_TTL) return { ...cached.quote };
  if (cached) {
    scheduleUpstoxRefresh(symbol);
    return { ...cached.quote, stale: true };
  }
  const failure = upstoxFailures.get(symbol);
  if (failure && Date.now() - failure.savedAt < FAILURE_TTL) {
    return { price: null, change: null, asOf: null, source: 'unavailable', quoteError: failure.message };
  }
  const quote = await scheduleUpstoxRefresh(symbol);
  return quote || { price: null, change: null, asOf: null, source: 'unavailable', quoteError: upstoxFailures.get(symbol)?.message };
}

async function loadAmfiNavs() {
  const ttl = 6 * 60 * 60 * 1000;
  if (amfiCache && Date.now() - amfiCacheAt < ttl) return amfiCache;
  if (amfiPending) return amfiPending;
  amfiPending = (async () => {
    const response = await fetch('https://www.amfiindia.com/spages/NAVAll.txt', { headers: { Accept: 'text/plain' } });
    if (!response.ok) throw new Error(`AMFI NAV feed failed (${response.status}).`);
    const text = await response.text();
    const navs = new Map();
    for (const line of text.split(/\r?\n/)) {
      const [code, , , , , , nav, date] = line.split(';');
      if (/^\d+$/.test(code || '') && Number.isFinite(Number(nav))) navs.set(code, { price: Number(nav), asOf: date, source: 'amfi', change: null });
    }
    if (!navs.size) throw new Error('AMFI NAV feed returned no fund prices.');
    amfiCache = navs;
    amfiCacheAt = Date.now();
    return navs;
  })().finally(() => { amfiPending = null; });
  return amfiPending;
}

async function getAmfiQuote(symbol) {
  const schemeCode = symbol.slice(3);
  try {
    const nav = (await loadAmfiNavs()).get(schemeCode);
    return nav
      ? { ...nav }
      : { price: null, change: null, asOf: null, source: 'unavailable', quoteError: `AMFI has no NAV for scheme ${schemeCode}.` };
  } catch (error) {
    return { price: null, change: null, asOf: null, source: 'unavailable', quoteError: error.message };
  }
}

export async function getQuote(symbol) {
  if (symbol.startsWith('MF:')) return getAmfiQuote(symbol);
  if (process.env.UPSTOX_ANALYTICS_TOKEN) return getUpstoxQuote(symbol);

  const cached = alphaCache.get(symbol);
  if (process.env.ALPHA_VANTAGE_API_KEY && (!cached || Date.now() - cached.savedAt >= ALPHA_TTL)) scheduleAlphaRefresh(symbol);
  if (cached) return { ...cached.quote, ...(alphaPending.has(symbol) ? { stale: true } : {}) };

  if (process.env.ALPHA_VANTAGE_API_KEY) {
    const failure = alphaFailures.get(symbol);
    if (failure && Date.now() - failure.savedAt < ALPHA_TTL) {
      return { price: null, change: null, asOf: null, source: 'unavailable', quoteError: failure.message };
    }
    return { price: null, change: null, asOf: null, source: 'pending' };
  }

  return { ...(demoQuotes[symbol] || { price: 100, change: 0 }), asOf: new Date().toISOString(), source: 'demo' };
}

import 'dotenv/config';
import express from 'express';
import { pool, initializeDatabase } from './db.js';
import { getQuote } from './marketData.js';
import authRouter, { requireAuth } from './auth.js';

const app = express(); app.use(express.json({ limit: '16kb' }));
app.use('/api/auth', authRouter);
const seed = [
  { id: 1, symbol: 'RELIANCE.BSE', name: 'Reliance Industries', asset_type: 'Stock', units: 18, average_cost: 1298.4, currency: 'INR' },
  { id: 2, symbol: 'TCS.BSE', name: 'Tata Consultancy Services', asset_type: 'Stock', units: 8, average_cost: 3540, currency: 'INR' },
  { id: 3, symbol: 'HDFCBANK.BSE', name: 'HDFC Bank', asset_type: 'Stock', units: 32, average_cost: 1602.15, currency: 'INR' },
  { id: 4, symbol: 'NIFTYBEES.BSE', name: 'Nippon India ETF Nifty 50', asset_type: 'ETF', units: 120, average_cost: 231.5, currency: 'INR' },
  { id: 5, symbol: 'PARAGPARIKH', name: 'Parag Parikh Flexi Cap', asset_type: 'Mutual fund', units: 860, average_cost: 69.2, currency: 'INR' },
  { id: 6, symbol: 'GOLDBEES.BSE', name: 'Nippon India ETF Gold BeES', asset_type: 'Gold', units: 210, average_cost: 55.3, currency: 'INR' },
  { id: 7, symbol: 'GOLD', name: 'Digital gold', asset_type: 'Gold', units: 24.5, average_cost: 6380, currency: 'INR' },
  { id: 8, symbol: 'BTC', name: 'Bitcoin', asset_type: 'Crypto', units: 0.012, average_cost: 4820000, currency: 'INR' }
];
const demoDividends = [{ amount: 2840, date: '2026-09-30', name: 'Reliance Industries' }, { amount: 1960, date: '2026-08-14', name: 'TCS' }, { amount: 1240, date: '2026-07-02', name: 'HDFC Bank' }];
let memoryAssets = [...seed];
const assetsList = async userId => pool ? (await pool.query('SELECT * FROM assets WHERE user_id=$1 ORDER BY id', [userId])).rows : memoryAssets;

async function seedDatabaseOnce() {
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO app_settings(key, value) VALUES ('demo_holdings_seeded', 'false') ON CONFLICT (key) DO NOTHING");
    const setting = await client.query("SELECT value FROM app_settings WHERE key = 'demo_holdings_seeded' FOR UPDATE");
    if (setting.rows[0]?.value !== 'true') {
      const count = Number((await client.query('SELECT COUNT(*) FROM assets')).rows[0].count);
      if (count === 0) {
        for (const asset of seed) {
          await client.query(
            'INSERT INTO assets(symbol, name, asset_type, units, average_cost, currency) VALUES($1, $2, $3, $4, $5, $6)',
            [asset.symbol, asset.name, asset.asset_type, asset.units, asset.average_cost, asset.currency]
          );
        }
      }
      await client.query("UPDATE app_settings SET value = 'true' WHERE key = 'demo_holdings_seeded'");
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', database: Boolean(pool), marketData: process.env.UPSTOX_ANALYTICS_TOKEN ? 'upstox' : process.env.ALPHA_VANTAGE_API_KEY ? 'alpha_vantage' : 'demo' }));
app.get('/api/assets', requireAuth, async (req, res) => {
  try {
    const assets = await assetsList(req.user.id);
    const enriched = await Promise.all(assets.map(async asset => ({ ...asset, ...(await getQuote(asset.symbol)) })));
    res.json(enriched);
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.post('/api/assets', requireAuth, async (req, res) => {
  const { symbol, name, asset_type, units, average_cost, currency = 'INR' } = req.body;
  if (!symbol || !name || !asset_type || Number(units) <= 0 || Number(average_cost) < 0) return res.status(400).json({ error: 'symbol, name, asset_type, positive units, and average_cost are required' });
  try {
    const values = [symbol.toUpperCase(), name, asset_type, units, average_cost, currency];
    if (pool) { const row = (await pool.query('INSERT INTO assets(symbol,name,asset_type,units,average_cost,currency,user_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *', [...values, req.user.id])).rows[0]; return res.status(201).json(row); }
    const row = { id: Date.now(), symbol: values[0], name, asset_type, units: Number(units), average_cost: Number(average_cost), currency };
    memoryAssets.push(row); res.status(201).json(row);
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.delete('/api/assets/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'A valid holding id is required.' });
  try {
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query('SELECT id FROM assets WHERE id = $1 AND user_id=$2 FOR UPDATE', [id, req.user.id]);
        if (!existing.rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Holding not found.' });
        }
        // Delete dependent rows explicitly as well, so this works with databases
        // created before the foreign keys were configured with ON DELETE CASCADE.
        await client.query('DELETE FROM dividends WHERE asset_id = $1', [id]);
        await client.query('DELETE FROM price_history WHERE asset_id = $1', [id]);
        await client.query('DELETE FROM assets WHERE id = $1', [id]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    } else {
      const existing = memoryAssets.some(asset => Number(asset.id) === id);
      if (!existing) return res.status(404).json({ error: 'Holding not found.' });
      memoryAssets = memoryAssets.filter(asset => Number(asset.id) !== id);
    }
    res.json({ deleted: true, id });
  } catch (error) {
    console.error(`Failed to delete holding ${id}:`, error);
    res.status(500).json({ error: 'Database could not delete this holding.' });
  }
});
app.get('/api/dividends', requireAuth, async (req, res) => {
  if (pool) return res.json((await pool.query('SELECT d.*, a.name FROM dividends d JOIN assets a ON a.id=d.asset_id WHERE a.user_id=$1 ORDER BY received_on DESC', [req.user.id])).rows);
  res.json(demoDividends);
});
app.get('/api/summary', requireAuth, async (req, res) => {
  try {
    const assets = await assetsList(req.user.id);
    const rows = await Promise.all(assets.map(async a => ({ ...a, ...(await getQuote(a.symbol)) })));
    const invested = rows.reduce((sum, a) => sum + Number(a.units) * Number(a.average_cost), 0);
    const priced = rows.filter(a => a.price !== null && a.price !== undefined && Number.isFinite(Number(a.price)));
    const quotesComplete = priced.length === rows.length;
    const value = rows.reduce((sum, a) => {
      const hasQuote = a.price !== null && a.price !== undefined && Number.isFinite(Number(a.price));
      return sum + Number(a.units) * (hasQuote ? Number(a.price) : Number(a.average_cost));
    }, 0);
    const dailyComplete = quotesComplete && rows.every(a => a.change !== null && a.change !== undefined && Number.isFinite(Number(a.change)));
    const daily = dailyComplete ? rows.reduce((sum, a) => sum + Number(a.units) * Number(a.price) * Number(a.change) / (100 + Number(a.change)), 0) : null;
    const dividends = pool ? Number((await pool.query('SELECT COALESCE(SUM(d.amount),0) total FROM dividends d JOIN assets a ON a.id=d.asset_id WHERE a.user_id=$1', [req.user.id])).rows[0].total) : demoDividends.reduce((s, d) => s + d.amount, 0);
    res.json({ value, invested, gain: value - invested, daily, dailyPercent: dailyComplete && value ? daily / (value - daily) * 100 : null, quotesComplete, unpricedAssets: rows.length - priced.length, dividends, dividendYield: invested ? dividends / invested * 100 : 0, marketData: process.env.UPSTOX_ANALYTICS_TOKEN ? 'upstox' : process.env.ALPHA_VANTAGE_API_KEY ? 'alpha_vantage' : 'demo' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.get('/api/history', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT COALESCE(SUM(units*average_cost),0) AS invested FROM assets WHERE user_id=$1', [req.user.id]);
    const start = Math.max(1, Number(result.rows[0].invested));
    const now = Date.now();
    res.json(Array.from({ length: 24 }, (_, i) => ({ time: new Date(now - (23 - i) * 3600000).toISOString(), value: start * (0.985 + 0.015 * i / 23 + Math.sin(i * .68) * 0.008) })));
  } catch (error) { res.status(500).json({ error: error.message }); }
});

const port = process.env.PORT || 4000;
initializeDatabase().then(seedDatabaseOnce).then(() => app.listen(port, () => console.log(`Folio API listening on ${port}`))).catch(error => { console.error(error); process.exit(1); });

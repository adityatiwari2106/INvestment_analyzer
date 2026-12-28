import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Activity, ArrowDownRight, ArrowUpRight, Bell, ChevronDown, CircleHelp, LayoutDashboard, LogOut, Moon, Plus, Search, Settings2, Sparkles, Sun, Trash2, Wallet, X } from 'lucide-react';
import AuthPage from './Auth.jsx';

const money = n => n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n));
const percent = n => n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : `${Number(n) >= 0 ? '+' : ''}${Number(n).toFixed(2)}%`;
const icons = { Stock: '▥', ETF: '◉', 'Mutual fund': '◌', Gold: '✦', Crypto: '₿', Other: '◈' };
const palette = ['#4867ef','#30a77b','#d9a13b','#8e6ce0','#46b5c1','#e67e62'];

export default function App() {
  const [user, setUser] = useState(null), [authChecked, setAuthChecked] = useState(false);
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('folio-theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } });
  const [assets, setAssets] = useState([]), [summary, setSummary] = useState(null), [history, setHistory] = useState([]), [dividends, setDividends] = useState([]);
  const [range, setRange] = useState('1D'), [filter, setFilter] = useState('All assets'), [query, setQuery] = useState(''), [showAdd, setShowAdd] = useState(false), [form, setForm] = useState({ symbol:'', name:'', asset_type:'Stock', units:'', average_cost:'' }), [notice, setNotice] = useState('');
  async function refresh() {
    const [a,s,h,d] = await Promise.all(['/api/assets','/api/summary','/api/history','/api/dividends'].map(async p => {
      const response = await fetch(p);
      if (!response.ok) throw new Error(`Failed to refresh portfolio data (${response.status}).`);
      return response.json();
    }));
    setAssets(a); setSummary(s); setHistory(h); setDividends(d);
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('folio-theme', theme); } catch {}
  }, [theme]);
  useEffect(() => {
    let active = true;
    fetch('/api/auth/me').then(async response => {
      if (response.status === 401) return null;
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not verify your session.');
      return result.user;
    }).then(currentUser => { if (active && currentUser) setUser(currentUser); })
      .catch(error => console.error('Could not restore the sign-in session:', error))
      .finally(() => { if (active) setAuthChecked(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!user) return;
    refresh().catch(error => console.error(error));
    const timer = setInterval(() => refresh().catch(error => console.error(error)), 60000);
    return () => clearInterval(timer);
  }, [user]);
  const data = useMemo(() => assets.map(a => {
    const hasQuote = a.price !== null && a.price !== undefined && Number.isFinite(Number(a.price));
    const marketPrice = hasQuote ? Number(a.price) : Number(a.average_cost);
    const value = Number(a.units) * marketPrice;
    const investedValue = Number(a.units) * Number(a.average_cost);
    return { ...a, hasQuote, marketPrice, value, invested: investedValue, pnl: value - investedValue };
  }), [assets]);
  const total = summary ? summary.value : data.reduce((s,a)=>s+(a.value ?? 0),0);
  const invested = summary ? summary.invested : data.reduce((s,a)=>s+a.invested,0);
  const gain = summary ? summary.gain : (data.every(a=>a.hasQuote) ? total-invested : null);
  const daily = summary ? summary.daily : (data.every(a=>a.hasQuote) ? data.reduce((s,a)=>s+a.value*a.change/(100+a.change),0) : null);
  const dailyPct = summary ? summary.dailyPercent : (daily !== null && total ? daily/(total-daily)*100 : null);
  const divTotal = summary?.dividends ?? dividends.reduce((s,d)=>s+Number(d.amount),0), divPct = invested ? divTotal/invested*100 : 0;
  const filtered = data.filter(a => (filter==='All assets'||a.asset_type===filter) && `${a.name} ${a.symbol}`.toLowerCase().includes(query.toLowerCase()));
  const movers = data.filter(a=>a.change!==null && a.change!==undefined).sort((a,b)=>b.change-a.change), top = movers[0], low = movers[movers.length-1];
  const hasUpstoxQuote = data.some(a => a.source === 'upstox') || summary?.marketData === 'upstox';
  const hasAmfiQuote = data.some(a => a.source === 'amfi');
  const hasProviderQuote = data.some(a => a.source === 'alpha_vantage' || a.source === 'upstox' || a.source === 'amfi');
  const providerName = hasUpstoxQuote ? (hasAmfiQuote ? 'Upstox + AMFI' : 'Upstox') : hasAmfiQuote ? 'AMFI NAV' : hasProviderQuote ? 'Alpha Vantage' : 'Demo quotes';
  const quotePending = data.some(a => a.source === 'pending');
  const demoCount = data.filter(a => a.source?.includes('demo')).length;
  const allocation = Object.entries(data.reduce((o,a)=>{ if(a.value!==null) o[a.asset_type]=(o[a.asset_type]||0)+a.value; return o; },{}));
  const chart = history.length ? history.map((p,i)=>({ ...p, label: range==='1D' ? new Date(p.time).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}) : new Date(Date.now()-(history.length-1-i)*3600000*4).toLocaleDateString('en-IN',{day:'numeric',month:'short'}), value: p.value * total / (history.at(-1).value || total) })) : Array.from({length:24},(_,i)=>({label:`${9+i}:00`,value: total*.94+(total*.06*i/23)+Math.sin(i*.62)*total*.008}));
  async function addAsset(e) {
    e.preventDefault();
    try {
      const response = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Could not add this holding (${response.status}).`);
      setShowAdd(false);
      setForm({ symbol: '', name: '', asset_type: 'Stock', units: '', average_cost: '' });
      await refresh();
      setNotice('Asset added to your portfolio');
    } catch (error) {
      setNotice(error.message || 'Could not add this holding');
    }
    setTimeout(() => setNotice(''), 3000);
  }
  async function deleteHolding(asset) {
    if (!window.confirm(`Delete ${asset.name} from your portfolio?`)) return;
    try {
      const response = await fetch(`/api/assets/${asset.id}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Could not delete this holding (${response.status}).`);
      setAssets(previous => previous.filter(item => item.id !== asset.id));
      await refresh().catch(error => console.error('Holding was deleted, but dashboard refresh failed:', error));
      setNotice(`${asset.name} deleted from your portfolio`);
      setTimeout(() => setNotice(''), 3000);
    } catch (error) {
      setNotice(error.message || 'Could not delete this holding');
      setTimeout(() => setNotice(''), 3000);
    }
  }
  function onAuthenticated(account) {
    setAssets([]); setSummary(null); setHistory([]); setDividends([]); setUser(account);
  }
  async function signOut() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Could not sign out. Try again.');
      setUser(null); setAssets([]); setSummary(null); setHistory([]); setDividends([]);
    } catch (error) {
      setNotice(error.message || 'Could not sign out');
      setTimeout(() => setNotice(''), 3000);
    }
  }
  if (!authChecked) return <div className="auth-loading">Opening your private portfolio…</div>;
  if (!user) return <AuthPage onAuthenticated={onAuthenticated} theme={theme} onToggleTheme={()=>setTheme(current=>current==='dark'?'light':'dark')}/>;
  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark"><Activity size={19}/></span>folio<span className="brand-dot">.</span></div><div className="workspace"><div className="avatar">{user.name.slice(0,1).toUpperCase()}</div><div><b>{user.name}'s portfolio</b><small>Personal workspace</small></div><ChevronDown size={15}/></div><div className="nav-label">WORKSPACE</div><nav><a className="active"><LayoutDashboard size={17}/> Overview</a><a onClick={()=>document.getElementById('holdings')?.scrollIntoView({behavior:'smooth'})}><Wallet size={17}/> Holdings</a><a onClick={()=>document.getElementById('income')?.scrollIntoView({behavior:'smooth'})}><Activity size={17}/> Income</a></nav><div className="side-bottom"><div className="side-card"><Sparkles size={17}/><strong>Your money, in focus.</strong><span>One clear view of everything you own.</span></div><a><CircleHelp size={17}/> Help & support</a><a><Settings2 size={17}/> Settings</a><div className="user-row"><div className="avatar user-avatar">{user.name.slice(0,1).toUpperCase()}</div><div><b>{user.name}</b><small>{user.email}</small></div><button type="button" className="logout-button" title="Sign out" aria-label="Sign out" onClick={signOut}><LogOut size={15}/></button></div></div></aside>
    <main className="main"><header className="topbar"><div className="crumb">Portfolio <span>/</span> <b>Overview</b></div><div className="top-actions"><div className="market-status"><i/> {hasProviderQuote?(demoCount?`${providerName} · ${demoCount} demo`:`${providerName} quotes`):quotePending?'Loading provider quotes':providerName}</div><button className="theme-toggle" type="button" aria-label={`Switch to ${theme==='dark'?'light':'dark'} mode`} title={`Switch to ${theme==='dark'?'light':'dark'} mode`} onClick={()=>setTheme(current=>current==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={16}/>:<Moon size={16}/>}</button><button className="icon-button" aria-label="Notifications"><Bell size={18}/><i/></button><div className="date-pill">Today, Nov 6 <ChevronDown size={14}/></div></div></header>
      <section className="welcome"><div><div className="eyebrow">THURSDAY, NOVEMBER 6, 2026</div><h1>Good morning, {user.name.split(' ')[0]} <span>✳</span></h1><p>Here's how your portfolio is doing today.</p></div><button className="primary" onClick={()=>setShowAdd(true)}><Plus size={17}/> Add investment</button></section>
      <section className="overview-grid"><article className="card net-card"><div className="card-head"><div><div className="metric-label">TOTAL PORTFOLIO VALUE <span className="info">i</span></div><div className="big-value">{money(total)}</div></div><button className="dots">···</button></div><div className="value-sub"><span className={daily===null?'muted':daily>=0?'positive':'negative'}>{daily===null?'—':<>{daily>=0?<ArrowUpRight size={15}/>:<ArrowDownRight size={15}/>} {money(Math.abs(daily))} ({percent(dailyPct)})</>}</span><span>today</span><i/> <span className="muted">{money(gain)} overall return</span></div><div className="chart-area"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chart} margin={{top:12,right:3,left:0,bottom:0}}><defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={theme==='dark'?'#8193ff':'#6179f6'} stopOpacity={.2}/><stop offset="95%" stopColor={theme==='dark'?'#8193ff':'#6179f6'} stopOpacity={0}/></linearGradient></defs><CartesianGrid vertical={false} stroke={theme==='dark'?'#2c303a':'#edf0f5'}/><XAxis dataKey="label" tickLine={false} axisLine={false} tick={{fontSize:10,fill:theme==='dark'?'#a5abba':'#9aa1b1'}} tickMargin={12} interval={5}/><Tooltip formatter={v=>money(v)} labelStyle={{color:'#252b38'}} contentStyle={{border:theme==='dark'?'1px solid #343944':'1px solid #eceef2',background:theme==='dark'?'#20232c':'#fff',color:theme==='dark'?'#e8eaf0':'#252b38',borderRadius:10,fontSize:12,boxShadow:'0 5px 18px #14204412'}}/><Area type="monotone" dataKey="value" stroke="#6179f6" strokeWidth={2.5} fill="url(#fill)" activeDot={{r:4,strokeWidth:0}}/></AreaChart></ResponsiveContainer></div><div className="range-row">{['1D','1W','1M','3M','1Y','ALL'].map(r=><button className={range===r?'selected':''} onClick={()=>setRange(r)} key={r}>{r}</button>)}<span className="chart-note"><i/> Live portfolio value</span></div></article>
        <article className="card return-card"><div className="section-title">Returns <button className="dots">···</button></div><div className="return-block"><span className="mini-label">TOTAL GAIN / LOSS</span><strong className={gain===null?'muted':gain>=0?'positive':'negative'}>{gain===null?'':gain>0?'+':''}{money(gain)}</strong><div className="return-track"><i style={{width:`${Math.min(100,gain===null?0:Math.abs(gain)/Math.max(invested,1)*300)}%`}}/></div><div className="return-foot"><span>On {money(invested)} invested</span><b>{percent(gain===null?null:gain/invested*100)}</b></div></div><div className="return-divider"/><div className="dividend-block"><div className="dividend-icon">↓</div><div><span className="mini-label">DIVIDENDS EARNED</span><strong>{money(divTotal)}</strong><span className="yield">{divPct.toFixed(2)}% of invested</span></div><button onClick={()=>document.getElementById('income')?.scrollIntoView({behavior:'smooth'})}>View income <span>↗</span></button></div></article></section>
      <section className="mover-row"><div className="mover-intro"><div className="eyebrow">IN YOUR PORTFOLIO</div><h2>Today's movers</h2></div><div className="mover-card gain-card"><div className="mover-icon up"><ArrowUpRight size={17}/></div><div className="mover-info"><span>TOP GAINER</span><b>{top?.name}</b><small>{top?.symbol}</small></div><strong className="positive">{percent(top?.change)}</strong></div><div className="mover-card loss-card"><div className="mover-icon down"><ArrowDownRight size={17}/></div><div className="mover-info"><span>TOP LOSER</span><b>{low?.name}</b><small>{low?.symbol}</small></div><strong className="negative">{percent(low?.change)}</strong></div><div className="market-caption"><span className="market-pulse"/> {hasProviderQuote?'Provider quotes · cached daily':'Quote feed · refreshes daily'}</div></section>
      <section className="lower-grid"><article className="card holdings-card" id="holdings"><div className="table-heading"><div><h2>Your holdings</h2><p>All the assets in your portfolio</p></div><button className="outline" onClick={()=>setShowAdd(true)}><Plus size={15}/> Add holding</button></div><div className="table-tools"><div className="tabs">{['All assets','Stock','Mutual fund','Gold','ETF','Crypto'].map(t=><button key={t} className={filter===t?'tab-active':''} onClick={()=>setFilter(t)}>{t}</button>)}</div><label className="search"><Search size={15}/><input placeholder="Search holdings" value={query} onChange={e=>setQuery(e.target.value)}/></label></div><div className="table-scroll"><table><thead><tr><th>ASSET</th><th>PRICE</th><th>DAY CHANGE</th><th>UNITS</th><th>AVG. COST</th><th>MARKET VALUE</th><th>RETURN</th><th className="delete-head" aria-label="Delete holding"></th></tr></thead><tbody>{filtered.map((a,i)=><tr key={a.id}><td><div className="asset-cell"><div className={`asset-logo logo-${a.asset_type.replace(' ','').toLowerCase()}`} style={{'--accent':palette[i%palette.length]}}>{icons[a.asset_type]||'◈'}</div><div><b>{a.name}</b><small>{a.symbol} <span>·</span> {a.asset_type}{a.hasQuote?null:<em className="quote-inline">Quote unavailable · avg. cost used</em>}</small></div></div></td><td className="numeric">{money(a.marketPrice)}</td><td>{a.change==null?<span className="quote-unavailable">Unavailable</span>:<span className={`change-tag ${a.change>=0?'up-tag':'down-tag'}`}>{a.change>=0?<ArrowUpRight size={12}/>:<ArrowDownRight size={12}/>} {percent(a.change)}</span>}</td><td className="numeric">{Number(a.units).toLocaleString('en-IN',{maximumFractionDigits:3})}</td><td className="numeric">{money(a.average_cost)}</td><td className="numeric value-cell">{money(a.value)}</td><td>{<div className={`return-cell ${a.pnl>=0?'positive':'negative'}`}><b>{a.pnl>=0?'+':''}{money(a.pnl)}</b><small>{percent(a.pnl/a.invested*100)}</small></div>}</td><td className="action-cell"><button className="delete-holding" aria-label={`Delete ${a.name}`} title={`Delete ${a.name}`} onClick={()=>deleteHolding(a)}><Trash2 size={15}/></button></td></tr>)}</tbody></table>{!filtered.length&&<div className="empty">No holdings match your search.</div>}</div><div className="table-foot">Showing {filtered.length} of {assets.length} assets <button onClick={()=>setFilter('All assets')}>View all holdings <span>→</span></button></div></article>
        <div className="right-stack"><article className="card allocation-card"><div className="mini-heading"><div><h3>Asset allocation</h3><p>By current value</p></div><button className="dots">···</button></div><div className="donut-wrap"><div className="donut" style={{background:`conic-gradient(${allocation.map(([,v],i)=>`${palette[i%palette.length]} 0 ${(v/total*100)}%`).join(', ')})`}}><div><b>{allocation.length}</b><span>asset types</span></div></div><div className="legend">{allocation.map(([name,v],i)=><div key={name}><i style={{background:palette[i%palette.length]}}/><span>{name}</span><b>{(v/total*100).toFixed(0)}%</b></div>)}</div></div></article><article className="card income-card" id="income"><div className="mini-heading"><div><h3>Recent income</h3><p>Dividend payouts</p></div><button className="text-link" onClick={()=>setNotice('Showing recent dividend income')}>See all ↗</button></div>{dividends.slice(0,3).map((d,i)=><div className="income-row" key={i}><div className="income-mark">₹</div><div className="income-desc"><b>{d.name||'Portfolio dividend'}</b><small>{new Date(d.date||d.received_on).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}</small></div><strong>+{money(d.amount)}</strong></div>)}<div className="income-total"><span>Total income received</span><b>{money(divTotal)}</b></div></article></div></section>
      <footer><span>© 2026 Folio</span><span>Market data for informational purposes <i/> Last synced just now</span></footer>
    </main>
    {showAdd&&<div className="modal-backdrop" onClick={()=>setShowAdd(false)}><div className="modal" onClick={e=>e.stopPropagation()}><div className="modal-title"><div><h2>Add an investment</h2><p>Enter the details to add it to your portfolio.</p></div><button onClick={()=>setShowAdd(false)}><X size={18}/></button></div><form onSubmit={addAsset}><label>Asset name<input required value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="e.g. Apple Inc."/></label><div className="form-row"><label>Symbol<input required value={form.symbol} onChange={e=>setForm({...form,symbol:e.target.value.toUpperCase()})} placeholder="e.g. AAPL"/></label><label>Type<select value={form.asset_type} onChange={e=>setForm({...form,asset_type:e.target.value})}>{['Stock','Mutual fund','ETF','Gold','Crypto','Other'].map(t=><option>{t}</option>)}</select></label></div><div className="form-row"><label>Units<input required type="number" min="0.000001" step="any" value={form.units} onChange={e=>setForm({...form,units:e.target.value})} placeholder="0"/></label><label>Average buy price<input required type="number" min="0" step="any" value={form.average_cost} onChange={e=>setForm({...form,average_cost:e.target.value})} placeholder="₹ 0.00"/></label></div><button className="primary submit" type="submit"><Plus size={16}/> Add to portfolio</button></form></div></div>}{notice&&<div className="toast">✓ &nbsp;{notice}</div>}
  </div>;
}

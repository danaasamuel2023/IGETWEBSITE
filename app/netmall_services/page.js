'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import AdminLayout from '@/components/adminWraper';

const API = 'https://iget.onrender.com/api/admin/netmall';

const card = 'bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden';
const cardHead = 'px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3';
const input = 'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed';
const btnPrimary = `${btn} bg-blue-600 hover:bg-blue-700 text-white`;
const btnSecondary = `${btn} border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700`;
const btnSmall = 'rounded-md px-2 py-1 text-xs font-medium border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50';

// Always the newest build (public repo holds only the APK, no code)
const APK_URL = 'https://github.com/danaasamuel2023/netmall-agent-releases/releases/latest/download/NetMall-Agent.apk';

const STATE = {
  queued: ['Waiting', 'text-gray-500 dark:text-gray-400'],
  sending: ['Phone running it…', 'text-blue-600 dark:text-blue-400'],
  sent: ['Delivered', 'text-green-600 dark:text-green-400'],
  failed: ['Not bought', 'text-red-600 dark:text-red-400'],
  unknown: ['Unclear — check', 'text-amber-600 dark:text-amber-400']
};
const TABS = [
  ['', 'Recent'], ['queued', 'Waiting'], ['failed', 'Not bought'], ['unknown', 'Unclear'], ['completed', 'Delivered'], ['refunded', 'Refunded']
];

const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '—');
const ago = (d) => {
  if (!d) return 'never';
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
};
const stateOf = (o) => (o.status === 'completed' ? 'sent' : o.status === 'refunded' ? null : (o.ussdSubmission?.state || 'queued'));

export default function NetMallPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [orders, setOrders] = useState([]);
  const [tab, setTab] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [pairCode, setPairCode] = useState(null);
  const [form, setForm] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const call = useCallback(async (method, path, body) => {
    const token = localStorage.getItem('igettoken');
    if (!token) throw new Error('Not signed in');
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) throw new Error(json.message || `Request failed (${res.status})`);
    return json;
  }, []);

  const load = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const [status, list] = await Promise.all([call('GET', '/status'), call('GET', `/orders?limit=50&state=${tab}`)]);
      setData(status.data);
      setOrders(list.data || []);
      setForm(f => f || {
        ussdCode: status.data.config.ussdCode, menuOption: status.data.config.menuOption,
        offerMatch: status.data.config.offerMatch, successMatch: status.data.config.successMatch,
        costPerUnit: status.data.config.costPerUnit, lowBalanceAt: status.data.config.lowBalanceAt
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [call, tab]);

  useEffect(() => {
    const user = JSON.parse(localStorage.getItem('userData') || 'null');
    if (!user || !(user.id || user._id) || !['admin', 'Editor'].includes(user.role)) {
      router.push('/Signin');
      return;
    }
    setIsAdmin(user.role === 'admin');
    load();
    const t = setInterval(() => load(true), 15000);
    return () => clearInterval(t);
  }, [router, load]);

  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    try {
      const r = await fn();
      setSuccess(r?.message || 'Done');
      setTimeout(() => setSuccess(null), 5000);
      await load(true);
      return r;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const toggleLane = () => run('lane', () => call('PUT', '/config', { enabled: !data.config.enabled }));
  const toggleAutoRefund = () => run('autorefund', () => call('PUT', '/config', { autoRefundNotOffered: !data.config.autoRefundNotOffered }));
  const saveConfig = () => run('config', () => call('PUT', '/config', form));
  const newPairCode = async () => {
    const r = await run('pair', () => call('POST', '/pair-code'));
    if (r?.data) setPairCode(r.data);
  };
  const deviceAction = (d, body, key) => run(key, () => call('PATCH', `/devices/${d.id}`, body));
  const removeDevice = (d) => {
    if (!window.confirm(`Remove ${d.name}? It stops delivering at once and must be paired again.`)) return;
    run(`rm-${d.id}`, () => call('DELETE', `/devices/${d.id}`));
  };
  const retry = (o, force) => {
    if (force && !window.confirm('This order is UNCLEAR — MTN may already have delivered it. Check the dealer\'s last transactions first. Send it again?')) return;
    run(`retry-${o._id}`, () => call('POST', `/orders/${o._id}/retry`, { force }));
  };
  const refund = (o) => {
    if (!window.confirm(`Refund order ${o.orderReference} to the buyer's wallet?`)) return;
    run(`refund-${o._id}`, () => call('POST', `/orders/${o._id}/refund`, { reason: 'Refunded by Editor' }));
  };
  const markDelivered = (o) => {
    const mtnRef = window.prompt('MTN Ref from the dealer transactions (optional):', '');
    if (mtnRef === null) return;
    run(`done-${o._id}`, () => call('POST', `/orders/${o._id}/mark-delivered`, { mtnRef }));
  };

  if (loading && !data) {
    return <AdminLayout><div className="p-8 text-center text-sm text-gray-500">Loading NetMall…</div></AdminLayout>;
  }
  if (!data) {
    return <AdminLayout><div className="p-8 text-center text-sm text-red-600">{error || 'Could not load'}</div></AdminLayout>;
  }

  const { config, devices, queue, bundles } = data;
  const online = devices.filter(d => d.online && d.enabled && !d.paused);
  const lowBalance = devices.some(d => d.balance != null && d.balance < config.lowBalanceAt);

  return (
    <AdminLayout>
      <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-gray-900 dark:text-white">NetMall</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">890MB 3-day MTN pack, delivered by the phone app through {config.ussdCode}</p>
          </div>
          {isAdmin && (
            <button onClick={toggleLane} disabled={busy === 'lane'}
              className={`${btn} ${config.enabled ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-500 hover:bg-gray-600'} text-white`}>
              {config.enabled ? 'Delivery ON — turn off' : 'Delivery OFF — turn on'}
            </button>
          )}
        </div>

        {error && <div className="rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 px-4 py-3 text-sm">{error}</div>}
        {success && <div className="rounded-lg bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 px-4 py-3 text-sm">{success}</div>}
        {config.enabled && online.length === 0 && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 px-4 py-3 text-sm">
            Delivery is ON but no phone is online — NetMall orders are waiting.
          </div>
        )}
        {lowBalance && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 px-4 py-3 text-sm">
            Dealer balance is below GHS {config.lowBalanceAt}. Top up the dealer SIM.
          </div>
        )}
        {!config.enabled && (
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 px-4 py-3 text-sm">
            While delivery is OFF, phones take no orders and NetMall orders stay pending for Editors.
            While it is ON, do not deliver NetMall orders by hand — the phone will send them too.
          </div>
        )}

        {/* Queue */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            ['Waiting', queue.waiting], ['Running', queue.sending], ['Not bought', queue.failed],
            ['Unclear', queue.unknown], ['Delivered 24h', queue.sent24h], ['Refunded 24h', queue.refunded24h]
          ].map(([label, n]) => (
            <div key={label} className={`${card} px-4 py-3`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
              <p className="text-2xl font-semibold text-gray-900 dark:text-white">{n}</p>
            </div>
          ))}
        </div>

        {/* Phones */}
        <div className={card}>
          <div className={cardHead}>
            <h2 className="font-semibold text-gray-900 dark:text-white">Phones</h2>
            <div className="flex flex-wrap gap-2">
              <a href={APK_URL} className={btnSecondary}>Download app (APK)</a>
              {isAdmin && <button onClick={newPairCode} disabled={busy === 'pair'} className={btnSecondary}>Pair a phone</button>}
            </div>
          </div>
          <p className="px-5 pt-3 text-xs text-gray-500 dark:text-gray-400">
            Open this page on the phone and tap <b>Download app</b>, then allow &quot;Install unknown apps&quot;.
            In the app: Settings → phone name, dealer SIM, dealer PIN and the pairing code; allow calls; turn on <b>NetMall USSD</b> in Accessibility; run a Test.
          </p>
          {pairCode && (
            <div className="px-5 py-3 bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-300">
              Type this code in the NetMall Agent app (Settings → Pairing code):{' '}
              <span className="font-mono text-lg font-bold tracking-widest">{pairCode.code}</span>{' '}
              — works once, until {new Date(pairCode.expiresAt).toLocaleTimeString()}.
            </div>
          )}
          {devices.length === 0 ? (
            <p className="px-5 py-6 text-sm text-gray-500">No phone paired yet.</p>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {devices.map(d => (
                <div key={d.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 dark:text-white">
                      <span className={`inline-block w-2 h-2 rounded-full mr-2 ${d.online ? 'bg-green-500' : 'bg-gray-400'}`} />
                      {d.name}
                      {!d.enabled && <span className="ml-2 text-xs text-gray-500">(switched off)</span>}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {d.online ? 'Online' : `Last seen ${ago(d.lastSeenAt)}`} · SIM {Number(d.simSlot || 0) + 1} · app {d.appVersion || '?'} · {d.sentCount} delivered
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Dealer balance: {d.balance != null ? `GHS ${Number(d.balance).toFixed(2)} (${ago(d.balanceAt)})` : '—'}
                    </p>
                    {d.paused && <p className="text-xs text-red-600 dark:text-red-400">Paused: {d.pausedReason}</p>}
                  </div>
                  {isAdmin && (
                    <div className="flex gap-2">
                      {d.paused && <button className={btnSmall} disabled={!!busy} onClick={() => deviceAction(d, { resume: true }, `res-${d.id}`)}>Resume</button>}
                      <button className={btnSmall} disabled={!!busy} onClick={() => deviceAction(d, { enabled: !d.enabled }, `en-${d.id}`)}>{d.enabled ? 'Switch off' : 'Switch on'}</button>
                      <button className={`${btnSmall} text-red-600`} disabled={!!busy} onClick={() => removeDevice(d)}>Remove</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Prices */}
        <div className={card}>
          <div className={cardHead}>
            <h2 className="font-semibold text-gray-900 dark:text-white">Prices</h2>
            <a href="/update-prices" className={btnSecondary}>Edit prices per role</a>
          </div>
          <div className="px-5 py-4 text-sm text-gray-700 dark:text-gray-300 space-y-1">
            {bundles.length === 0 ? (
              <p>No NetMall bundle yet. Add one on <a className="text-blue-600 underline" href="/addbundle">Add bundle</a> with type <b>netmall</b> and capacity <b>890</b>, then set role prices.</p>
            ) : bundles.map(b => (
              <div key={b._id}>
                <p className="font-medium">{b.capacity}MB {b.isActive ? '' : '(inactive)'} · stock {b.stockUnits?.available ?? 0}{b.stockStatus?.isOutOfStock ? ' · OUT OF STOCK' : ''}</p>
                <p className="text-xs text-gray-500">
                  Default GHS {Number(b.price).toFixed(2)}
                  {Object.entries(b.rolePricing || {}).filter(([, v]) => v != null).map(([r, v]) => ` · ${r} GHS ${Number(v).toFixed(2)}`).join('')}
                  {' '}— MTN cost GHS {Number(config.costPerUnit).toFixed(2)} per pack
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Orders */}
        <div className={card}>
          <div className={`${cardHead} flex-wrap`}>
            <h2 className="font-semibold text-gray-900 dark:text-white">Orders</h2>
            <div className="flex flex-wrap gap-1">
              {TABS.map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${tab === k ? 'bg-blue-600 text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40">
                <tr>
                  <th className="px-4 py-2">Order</th><th className="px-4 py-2">Number</th><th className="px-4 py-2">Buyer</th>
                  <th className="px-4 py-2">State</th><th className="px-4 py-2">MTN / note</th><th className="px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {orders.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No orders</td></tr>}
                {orders.map(o => {
                  const st = stateOf(o);
                  const [label, cls] = st ? STATE[st] : ['Refunded', 'text-gray-500'];
                  const sub = o.ussdSubmission || {};
                  const pending = o.status === 'pending';
                  const qty = Number(o.metadata?.quantity) || 1;
                  return (
                    <tr key={o._id} className="align-top">
                      <td className="px-4 py-2">
                        <p className="font-mono text-gray-900 dark:text-white">{o.orderReference}</p>
                        <p className="text-xs text-gray-500">{fmtDate(o.createdAt)}{qty > 1 ? ` · ${sub.unitsDone || 0}/${qty} sent` : ''}</p>
                      </td>
                      <td className="px-4 py-2 font-mono">{o.recipientNumber}</td>
                      <td className="px-4 py-2 text-xs">{o.user?.username || '—'}<br />GHS {Number(o.price).toFixed(2)}</td>
                      <td className={`px-4 py-2 font-medium ${cls}`}>{label}</td>
                      <td className="px-4 py-2 text-xs text-gray-600 dark:text-gray-300 max-w-xs">
                        {(sub.mtnRefs || []).length > 0 && <p>Ref {sub.mtnRefs.join(', ')}</p>}
                        {(sub.lastError || o.failureReason) && <p className="text-gray-500">{sub.lastError || o.failureReason}</p>}
                        {sub.lastMessage && st !== 'sent' && (
                          <details><summary className="cursor-pointer text-gray-400">MTN said</summary><pre className="whitespace-pre-wrap">{sub.lastMessage}</pre></details>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {pending && (
                          <div className="flex flex-wrap gap-1">
                            {st === 'failed' && <button className={btnSmall} disabled={!!busy} onClick={() => retry(o, false)}>Retry</button>}
                            {st === 'unknown' && <button className={btnSmall} disabled={!!busy} onClick={() => retry(o, true)}>Send again</button>}
                            {['failed', 'unknown'].includes(st) && <button className={btnSmall} disabled={!!busy} onClick={() => markDelivered(o)}>Delivered</button>}
                            {st !== 'sending' && <button className={`${btnSmall} text-red-600`} disabled={!!busy} onClick={() => refund(o)}>Refund</button>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Settings */}
        {isAdmin && form && (
          <div className={card}>
            <div className={cardHead}><h2 className="font-semibold text-gray-900 dark:text-white">USSD settings</h2></div>
            <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              {[
                ['ussdCode', 'USSD code'], ['menuOption', 'Main-menu option for Just4U'], ['offerMatch', 'Offer line to pick (text)'],
                ['successMatch', 'Success message starts with'], ['costPerUnit', 'MTN cost per pack (GHS)'], ['lowBalanceAt', 'Warn when dealer balance below']
              ].map(([k, label]) => (
                <label key={k} className="space-y-1">
                  <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
                  <input className={input} value={form[k] ?? ''} onChange={e => setForm({ ...form, [k]: e.target.value })} />
                </label>
              ))}
            </div>
            <div className="px-5 pb-4 flex flex-wrap items-center gap-4">
              <button onClick={saveConfig} disabled={busy === 'config'} className={btnPrimary}>Save settings</button>
              <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="checkbox" checked={!!config.autoRefundNotOffered} onChange={toggleAutoRefund} disabled={busy === 'autorefund'} />
                Refund at once when MTN does not offer the pack to a number
              </label>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

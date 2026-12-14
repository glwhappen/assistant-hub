import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Assistant } from '../mocks/assistants';

type Totals = { cost: number; calls: number; input: number; output: number };
type UsageData = {
  today: Totals;
  total: Totals;
  byUser: { id: string; username: string; cost: number; calls: number }[];
  byAssistant: Record<string, Totals & { model?: string }>;
  days: (Totals & { day: string })[];
};

function lastWeek(days: UsageData['days'], now: Date) {
  const costs = new Map(days.map(row => [row.day, row.cost]));
  return Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() - offset);
    const day = date.toISOString().slice(0, 10);
    return { day, cost: costs.get(day) ?? 0 };
  });
}

function Share({ cost, total, locale }: { cost: number; total: number; locale: string }) {
  const fraction = total > 0 ? cost / total : 0;
  return <div className="usage-share">
    <span>{new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(fraction)}</span>
    <div className="usage-track" aria-hidden="true"><i style={{ width: Math.min(100, fraction * 100) + '%' }} /></div>
  </div>;
}

export function Usage({ assistants, onBack }: { assistants: Assistant[]; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ data: UsageData; date: Date } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const res = await fetch('/api/usage', { signal: controller.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data: UsageData = await res.json();
      const date = Date.parse(res.headers.get('Date') ?? '');
      if (!controller.signal.aborted) setResult({ data, date: new Date(Number.isFinite(date) ? date : Date.now()) });
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [revision]);

  function refresh() {
    setResult(null);
    setFailed(false);
    setRevision(value => value + 1);
  }

  const data = result?.data;
  const week = result ? lastWeek(result.data.days, result.date) : [];
  const peak = Math.max(0, ...week.map(row => row.cost));
  const ranking = data ? Object.entries(data.byAssistant).sort(([, a], [, b]) => b.cost - a.cost) : [];
  const users = [...(data?.byUser ?? [])].sort((a, b) => b.cost - a.cost);
  const attributedCost = users.reduce((sum, row) => sum + row.cost, 0);
  return <main className="create usage-page">
    <header className="create-head">
      <button className="icon-btn" aria-label={t('back')} onClick={onBack}><ArrowLeft size={18} /></button>
      <h1 className="head-title">{t('usageTitle')}</h1>
      <button className="btn head-more" disabled={!data && !failed} onClick={refresh}>{t('refresh')}</button>
    </header>
    <div className="set-body usage-body">
      {failed ? <p role="alert">{t('loadFailed')}</p> : !data ? <p role="status">{t('loading')}</p> : <>
        <section className="usage-metrics">
          <div><h2>{t('usageTodayCost')}</h2><strong>{money.format(data.today.cost)}</strong></div>
          <div><h2>{t('usageTodayCalls')}</h2><strong>{data.today.calls.toLocaleString(locale)}</strong></div>
          <div><h2>{t('usageTotalCost')}</h2><strong>{money.format(data.total.cost)}</strong>
            <small>{t('usageTodayShare')}</small><Share cost={data.today.cost} total={data.total.cost} locale={locale} /></div>
        </section>
        <section className="usage-section">
          <h2>{t('usageWeek')}</h2>
          {Object.values(data.today).every(value => value === 0) ? <p role="status">{t('usageEmpty')}</p> : <>
            <small>{t('usageAxis')}</small>
            <div className="usage-chart">{week.map(({ day, cost }) => <div key={day} className="usage-column">
              <span>{money.format(cost)}</span>
              <div className="usage-bar-slot"><i style={{ height: (peak ? cost / peak * 100 : 0) + '%' }} /></div>
              <time dateTime={day}>{day.slice(5)}</time>
            </div>)}</div>
            <small className="usage-axis">{t('usageDate')}</small>
          </>}
        </section>
        <section className="usage-section">
          <h2>{t('usageRank')}</h2>
          {ranking.length === 0 ? <p>{t('usageNoAssistants')}</p> : <table>
            <thead><tr>{['usageAssistant','usageModel','usageCalls','usageCost','usageShare'].map(key => <th scope="col" key={key}>{t(key)}</th>)}</tr></thead>
            <tbody>{ranking.map(([slug, row]) => {
              const name = assistants.find(item => item.id === slug)?.name;
              return <tr key={slug}><th scope="row">{name?.[locale === 'en' ? 'en' : 'zh'] || slug}</th>
                <td>{row.model || t('usageUnknown')}</td><td>{row.calls.toLocaleString(locale)}</td>
                <td>{money.format(row.cost)}</td><td><Share cost={row.cost} total={data.total.cost} locale={locale} /></td>
              </tr>;
            })}</tbody>
          </table>}
        </section>
        <section className="usage-section">
          <h2>{t('userRanking')}</h2>
          {users.length === 0 ? <p>{t('noUserUsage')}</p> : <table>
            <thead><tr>{['usageUser', 'usageCalls', 'usageCost', 'usageShare'].map(key => <th key={key} scope="col">{t(key)}</th>)}</tr></thead>
            <tbody>{users.map(row => <tr key={row.id}><th scope="row" style={{ overflowWrap: 'anywhere' }}>{row.username}</th>
              <td>{row.calls.toLocaleString(locale)}</td><td>{money.format(row.cost)}</td>
              <td><Share cost={row.cost} total={attributedCost} locale={locale} /></td></tr>)}</tbody>
          </table>}
        </section>
      </>}
    </div>
  </main>;
}

const defaults = { dailyCost: 1, monthlyCost: 10 };

export function userDay(now) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

export function resetAt(now, period, utc = false) {
  const date = new Date(now);
  if (utc) {
    if (period === 'monthly') date.setUTCMonth(date.getUTCMonth() + 1, 1);
    else date.setUTCDate(date.getUTCDate() + 1);
    date.setUTCHours(0, 0, 0, 0);
  } else {
    if (period === 'monthly') date.setMonth(date.getMonth() + 1, 1);
    else date.setDate(date.getDate() + 1);
    date.setHours(0, 0, 0, 0);
  }
  return date.toISOString();
}

export function personalUsage(user, ledger, now) {
  const settings = user.role === 'admin' ? {} : user.quota === undefined ? defaults : user.quota;
  function limit(value) {
    if (value == null) return null;
    if (!Number.isFinite(value) || value < 0) throw new Error('Invalid user quota');
    return value;
  }
  const day = userDay(now);
  const days = ledger.byUserDay?.[user.id] ?? {};
  const month = { cost: 0, calls: 0 };
  for (const [key, row] of Object.entries(days)) {
    if (key.slice(0, 7) === day.slice(0, 7)) {
      month.cost += row.cost;
      month.calls += row.calls;
    }
  }
  return {
    today: days[day] ?? { cost: 0, calls: 0 }, month,
    quota: { daily: limit(settings?.dailyCost), monthly: limit(settings?.monthlyCost) },
    resetAt: { daily: resetAt(now, 'daily'), monthly: resetAt(now, 'monthly') },
  };
}

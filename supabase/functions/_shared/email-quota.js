// Server only. Resend GET /usage requires a full-access key from the same team.
export const EMAIL_RESERVE = 20;
export const DAILY_LIMIT = 100;
export const MONTHLY_LIMIT = 3000;

function period(raw, cap, now) {
  const reset = Date.parse(raw?.resets_at);
  if (!Number.isSafeInteger(raw?.used) || raw.used < 0 || !Number.isFinite(reset) || reset <= now ||
      !(raw.limit === null || (Number.isSafeInteger(raw.limit) && raw.limit >= 0))) throw Error('Invalid quota response');
  return { used: raw.used, limit: Math.min(cap, raw.limit ?? cap), reset: new Date(reset).toISOString() };
}
export function parseQuota(data, now = Date.now()) {
  return {daily: period(data?.emails?.daily, DAILY_LIMIT, now), monthly: period(data?.emails?.monthly, MONTHLY_LIMIT, now)};
}
export async function fetchSurveyQuota(apiKey, fetcher = fetch) {
  try {
    const response = await fetcher('https://api.resend.com/usage', {headers:{Authorization:`Bearer ${apiKey}`, 'User-Agent':'DUBRAL/18'}, signal:AbortSignal.timeout(6000)});
    if (!response.ok) return null;
    return parseQuota(await response.json());
  } catch { return null; }
}
export function quotaArgs(quota) {
  return {p_daily_used:quota.daily.used,p_daily_limit:quota.daily.limit,p_daily_reset:quota.daily.reset,
    p_monthly_used:quota.monthly.used,p_monthly_limit:quota.monthly.limit,p_monthly_reset:quota.monthly.reset};
}
export function quotaPreview(quota, capacity) {
  if (!quota || !capacity || !Number.isInteger(capacity.daily_remaining) || !Number.isInteger(capacity.monthly_remaining)) return {available:false,reserve:EMAIL_RESERVE};
  return {available:true,reserve:EMAIL_RESERVE,daily_remaining:capacity.daily_remaining,monthly_remaining:capacity.monthly_remaining,
    daily_limit:quota.daily.limit,monthly_limit:quota.monthly.limit,daily_reset:quota.daily.reset,monthly_reset:quota.monthly.reset};
}
export async function retryAfterLimit(response, quota, now = Date.now()) {
  // 429 is an explicit rejection. It does not consume a delivery attempt.
  let code;
  try { const body=await response.json(); code=body?.name ?? body?.code; } catch { /* unknown 429: retry safely */ }
  const next = new Date(now + 5*60*1000).toISOString();
  if (code==='daily_quota_exceeded') return quota && Date.parse(quota.daily.reset)>now ? quota.daily.reset : next;
  if (code==='monthly_quota_exceeded') return quota && Date.parse(quota.monthly.reset)>now ? quota.monthly.reset : next;
  const seconds=Number(response.headers?.get('retry-after'));
  return Number.isFinite(seconds) && seconds>300 ? new Date(now+Math.min(seconds,86400)*1000).toISOString() : next;
}

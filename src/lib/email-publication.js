import { getSurveyRecipients } from './survey-targeting.js';

export function countNotificationRecipients(employees, survey) {
  return new Set(getSurveyRecipients(employees,survey).filter(e=>typeof e.email==='string' && e.email.trim()).map(e=>e.email.trim().toLowerCase())).size;
}
export function publicationEstimate(quota, count, {startDate, endDate, now=Date.now()}={}) {
  if (!quota?.available || !Number.isInteger(count) || count<0 || !Number.isInteger(quota.daily_remaining) || !Number.isInteger(quota.monthly_remaining)) return null;
  const dailyReset=Date.parse(quota.daily_reset), monthlyReset=Date.parse(quota.monthly_reset);
  if (!(dailyReset>now && monthlyReset>now)) return null;
  const future=Date.parse(startDate)>now;
  const capacity=Math.max(0,Math.min(quota.daily_remaining,quota.monthly_remaining));
  const today=Math.min(count,capacity), pending=count-today;
  // If monthly capacity is consumed first, wait for the real billing renewal.
  const next=pending>0 ? Math.max(quota.monthly_remaining<=today?monthlyReset:0,quota.daily_remaining<=today?dailyReset:0) : null;
  const suggested=next===null||today>0 ? (pending>0&&quota.monthly_remaining>=count&&today>0?Math.max(now,dailyReset-30*60000):now) : next+5*60000;
  const expiresBeforeNext=next!==null&&Number.isFinite(Date.parse(endDate))&&Date.parse(endDate)<=next;
  return {today,pending,next,suggested:expiresBeforeNext?now:suggested,future,expiresBeforeNext};
}

import { api } from './api.js';
import { demoApi, isDemoMode } from './demo.js';
import { setClockOffset } from './format.js';

const dataApi = isDemoMode() ? demoApi : api;

export const demo = isDemoMode();
export const demoForced = typeof window !== 'undefined' && window.GDJT_DEMO === true;
export let connected = false;
export let state = null;
export let lastError = null;
export let config = null;
export let configSummary = null;
export let lectures = null;
export let lecturesError = null;
export let lecturesLoading = false;
export let records = null;
export let recordsSummary = null;

const listeners = new Set();
let pollTimer = null;
let stateInFlight = false;
let lecturesInFlight = null;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(type, payload) {
  for (const fn of listeners) {
    try {
      fn(type, payload);
    } catch (error) {
      console.error('[store] listener error', error);
    }
  }
}

function scheduleNext() {
  clearTimeout(pollTimer);
  const delay = document.hidden ? 9000 : 2200;
  pollTimer = setTimeout(() => refreshState({ silent: true }), delay);
}

export async function refreshState({ silent = false } = {}) {
  if (stateInFlight) return state;
  stateInFlight = true;
  try {
    const data = await dataApi.state();
    state = data;
    connected = true;
    lastError = null;
    setClockOffset(Number(data.server_now || data.now) - Number(data.now || 0));
    emit('state', data);
    return data;
  } catch (error) {
    connected = false;
    lastError = error;
    if (!silent || !state) emit('error', error);
    return null;
  } finally {
    stateInFlight = false;
    scheduleNext();
  }
}

export function startPolling() {
  refreshState();
  clearTimeout(pollTimer);
  scheduleNext();
}

export function stopPolling() {
  clearTimeout(pollTimer);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshState({ silent: true });
});

export async function loadConfig(force = false) {
  if (config && !force) return config;
  const res = await dataApi.getConfig();
  config = res.config;
  configSummary = res.summary;
  emit('config', res);
  return config;
}

export async function saveConfig(nextConfig) {
  const res = await dataApi.saveConfig(nextConfig);
  config = res.config;
  configSummary = res.summary || null;
  emit('config', res);
  refreshState({ silent: true });
  return res;
}

export async function startMonitor() {
  const res = await dataApi.startMonitor();
  emit('monitor', res);
  await refreshState({ silent: true });
  return res;
}

export async function stopMonitor() {
  const res = await dataApi.stopMonitor();
  emit('monitor', res);
  await refreshState({ silent: true });
  return res;
}

export async function restartMonitor() {
  const res = await dataApi.restartMonitor();
  emit('monitor', res);
  await refreshState({ silent: true });
  return res;
}

export async function loadLectures({ force = false } = {}) {
  if (lecturesInFlight) return lecturesInFlight;
  lecturesLoading = true;
  lecturesError = null;
  emit('lectures:loading', true);
  lecturesInFlight = (async () => {
    try {
      const res = await dataApi.lectures(force);
      lectures = res;
      lecturesError = null;
      emit('lectures', res);
      return res;
    } catch (error) {
      lecturesError = error;
      emit('lectures:error', error);
      throw error;
    } finally {
      lecturesLoading = false;
      lecturesInFlight = null;
      emit('lectures:loading', false);
    }
  })();
  return lecturesInFlight;
}

export async function probeLecture(uid) {
  const res = await dataApi.probe(uid);
  if (lectures?.rows) {
    const row = lectures.rows.find((r) => r.uid === uid);
    if (row) row.probe = res.probe;
  }
  emit('probe', { uid, probe: res.probe });
  return res.probe;
}

export async function loadRecords() {
  const res = await dataApi.records();
  records = res.records;
  recordsSummary = res.summary;
  emit('records', res);
  return res;
}

export async function deleteRecord(uid) {
  const res = await dataApi.deleteRecord(uid);
  recordsSummary = res.summary;
  await loadRecords();
  return res;
}

export async function clearRecords(scope) {
  const res = await dataApi.clearRecords(scope);
  recordsSummary = res.summary;
  await loadRecords();
  await refreshState({ silent: true });
  return res;
}

export async function loadLogs(lines = 300) {
  return dataApi.logs(lines);
}

export async function monitorOutput() {
  return dataApi.monitorOutput();
}

export async function runJob(kind, message = '', onUpdate = null, { timeout = 220000 } = {}) {
  const started = await dataApi.startJob(kind, message);
  let job = started.job;
  onUpdate?.(job);
  const deadline = Date.now() + timeout;
  while (job.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const res = await dataApi.job(job.id);
    job = res.job;
    onUpdate?.(job);
  }
  return job;
}

export function enterDemo() {
  const url = new URL(location.href);
  url.searchParams.set('demo', '1');
  location.href = url.toString();
}

export function exitDemo() {
  const url = new URL(location.href);
  url.searchParams.delete('demo');
  if (url.pathname.endsWith('/preview') || url.pathname.endsWith('/preview.html')) {
    url.pathname = url.pathname.replace(/preview(\.html)?$/, '');
  }
  location.href = url.toString();
}

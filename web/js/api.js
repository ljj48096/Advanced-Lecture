export class ApiError extends Error {
  constructor(message, { code = 'error', status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function request(path, { method = 'GET', body = null, timeout = 20000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      throw new ApiError('本地控制台返回了无法解析的内容', { code: 'bad_response', status: res.status });
    }
    if (!res.ok || data?.ok === false) {
      throw new ApiError(data?.error || `请求失败（HTTP ${res.status}）`, {
        code: data?.code || 'http_error',
        status: res.status,
      });
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') {
      throw new ApiError('请求超时，本地控制台没有响应', { code: 'timeout' });
    }
    throw new ApiError('无法连接本地控制台，请确认 webui.py 仍在运行', { code: 'offline' });
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  state: () => request('/api/state', { timeout: 8000 }),
  health: () => request('/api/health', { timeout: 4000 }),
  getConfig: () => request('/api/config'),
  saveConfig: (config) => request('/api/config', { method: 'PUT', body: { config }, timeout: 15000 }),
  startMonitor: () => request('/api/monitor/start', { method: 'POST', body: {} }),
  stopMonitor: () => request('/api/monitor/stop', { method: 'POST', body: {}, timeout: 15000 }),
  restartMonitor: () => request('/api/monitor/restart', { method: 'POST', body: {}, timeout: 25000 }),
  lectures: (refresh = false) => request(`/api/lectures${refresh ? '?refresh=1' : ''}`, { timeout: 60000 }),
  probe: (uid) => request('/api/lectures/probe', { method: 'POST', body: { uid }, timeout: 30000 }),
  records: () => request('/api/records'),
  deleteRecord: (uid) => request('/api/records/delete', { method: 'POST', body: { uid } }),
  clearRecords: (scope) => request('/api/records/clear', { method: 'POST', body: { scope } }),
  logs: (lines = 300) => request(`/api/logs?lines=${lines}`, { timeout: 10000 }),
  monitorOutput: () => request('/api/monitor/output'),
  startJob: (kind, message = '') =>
    request('/api/jobs', { method: 'POST', body: { kind, message }, timeout: 10000 }),
  job: (id) => request(`/api/jobs/${encodeURIComponent(id)}`, { timeout: 10000 }),
  jobs: () => request('/api/jobs'),
};

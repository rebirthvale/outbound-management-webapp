// The only file that talks to the backend, and only to the API Gateway.
const BASE_URL = `${location.protocol}//${location.hostname}:${window.GATEWAY_PORT}/api/v1`;

// The session (JWT and user) is kept for this browser tab only.
export const session = {
  get: () => JSON.parse(sessionStorage.getItem('session') || 'null'),
  set: (value) => sessionStorage.setItem('session', JSON.stringify(value)),
  clear: () => sessionStorage.removeItem('session'),
};

export class ApiError extends Error {
  constructor(status, body, correlationId) {
    super(body.message || 'Something went wrong');
    this.status = status; // 0 = the gateway could not be reached
    this.body = body;
    this.correlationId = correlationId;
  }
}

async function request(method, path, body, headers = {}) {
  const token = session.get()?.token;
  let response;
  try {
    response = await fetch(BASE_URL + path, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { message: 'The server cannot be reached. Check that it is running, then try again.' });
  }
  const data = await response.json().catch(() => ({}));
  const correlationId = response.headers.get('X-Correlation-Id');
  if (!response.ok) {
    // An expired token: go back to the login screen.
    if (response.status === 401 && token) {
      session.clear();
      window.dispatchEvent(new Event('session-expired'));
    }
    throw new ApiError(response.status, data, correlationId);
  }
  return { ...data, correlationId };
}

const query = (filters) => new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();

export const api = {
  login: (username, password) => request('POST', '/auth/login', { username, password }),
  listItems: () => request('GET', '/inventory/items'),
  getStock: (itemId) => request('GET', `/inventory/items/${encodeURIComponent(itemId)}/stock`),
  listTransactions: (filters) => request('GET', `/outbound-transactions?${query(filters)}`),
  getTransaction: (id) => request('GET', `/outbound-transactions/${id}`),
  createOutbound: (data, idempotencyKey) => request('POST', '/outbounds', data, { 'Idempotency-Key': idempotencyKey }),
  editOutbound: (id, data) => request('PATCH', `/outbounds/${id}`, data),
  confirm: (id, data) => request('PATCH', `/outbound-transactions/${id}/confirm`, data),
  flagForReview: (id, data) => request('PATCH', `/outbound-transactions/${id}/review`, data),
  listActivityLogs: (filters) => request('GET', `/activity-logs?${query(filters)}`),
};

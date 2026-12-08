import type { CatalogResp, ProductDetailResp } from '../../frontend/packages/shared/src/types/catalog';
import type { LoginResp } from '../../frontend/packages/shared/src/types/auth';
import type { CreateOrderResp, OrderListResp, OrderDetailResp } from '../../frontend/packages/shared/src/types/order';

export type OrderInput = { request_id: string; product_id: number; amount: number; expected_price_fen: number };
type OrderLookup = { request_id: string; status: string; order_id?: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function gatewayOrigin(value: string | undefined): string {
  if (!value) throw new Error('请设置 EXPO_PUBLIC_FLASH_MALL_API_URL。');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('网关地址只能填写 HTTP(S) origin，例如 https://mall.example.com。');
  }
  return url.origin;
}

export function createApi(base: string, transport: typeof fetch = fetch, timeoutMs = 12_000) {
  const origin = gatewayOrigin(base);

  async function request<T>(path: string, token?: string, body?: object): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await transport(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      let payload: unknown;
      try { payload = await response.json(); } catch {
        throw new ApiError(response.ok ? '网关未返回有效 JSON。' : '请求失败。', response.status);
      }
      const envelope = isRecord(payload) && typeof payload.code === 'string' &&
        typeof payload.message === 'string' ? payload : null;
      if (!response.ok || (envelope && envelope.code !== 'OK')) {
        const message = isRecord(payload) ? payload.message ?? payload.error : undefined;
        throw new ApiError(typeof message === 'string' && message ? message : '请求失败。',
          response.status, envelope ? envelope.code as string : undefined);
      }
      const data: unknown = envelope ? envelope.data : payload;
      if (!isRecord(data)) throw new ApiError('网关响应缺少数据。');
      return data as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(controller.signal.aborted ? '网关响应超时。' : '无法连接网关，请检查网络和地址。');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    origin,
    catalog: () => request<CatalogResp>('/api/shop/catalog'),
    product: (id: number) => request<ProductDetailResp>('/api/shop/products/detail?product_id=' + id),
    login: async (phone: string, password: string) => {
      const session = await request<LoginResp>('/api/auth/login', undefined, {phone, password});
      if (!session.access_token || !Number.isSafeInteger(session.user_id) || session.user_id <= 0) {
        throw new ApiError('登录响应缺少有效会话。');
      }
      return session;
    },
    logout: (token: string) => request<object>('/api/auth/logout', token, {}),
    createOrder: (token: string, input: OrderInput) =>
      request<CreateOrderResp>('/api/order/create', token, input),
    orderStatus: (token: string, requestId: string) =>
      request<OrderLookup>('/api/order/status?request_id=' + encodeURIComponent(requestId), token),
    orders: (token: string) => request<OrderListResp>('/api/orders', token),
    order: (token: string, id: string) =>
      request<OrderDetailResp>('/api/orders/detail?order_id=' + encodeURIComponent(id), token),
  };
}

export type MallApi = ReturnType<typeof createApi>;

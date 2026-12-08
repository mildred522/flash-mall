import { ApiError, type OrderInput, type MallApi } from './api.ts';

export type AttemptStore = {
  load(): Promise<OrderInput | null>;
  save(input: OrderInput): Promise<void>;
  clear(): Promise<void>;
};

// A restored attempt is looked up first. A replay always sends the original
// body and request_id, even if the catalog price changes in the meantime.
export async function submitOrder(
  api: Pick<MallApi, 'orderStatus' | 'createOrder'>,
  token: string,
  store: AttemptStore,
  draft?: OrderInput,
): Promise<string> {
  const pending = await store.load();
  const input = pending ?? draft;
  if (!input) throw new Error('没有待恢复的下单请求。');
  if (pending) {
    const known = await api.orderStatus(token, pending.request_id);
    if (known.request_id !== pending.request_id) {
      throw new ApiError('返回的订单状态与原请求不匹配。');
    }
    if (known.order_id) {
      await store.clear();
      return known.order_id;
    }
    if (known.status !== 'processing') {
      throw new ApiError('无法确认原下单请求的状态。');
    }
  } else {
    // If persistence fails, do not submit an order we cannot recover.
    await store.save(input);
  }

  let result;
  try {
    result = await api.createOrder(token, input);
  } catch (error) {
    // A definite 4xx business rejection ends this attempt. A timeout, bad
    // gateway, rate limit, or session expiry never means the order failed.
    if (error instanceof ApiError && error.code && [400, 404, 409].includes(error.status) &&
        error.code !== 'INTERNAL' && error.code !== 'ORDER_CREATE_FAILED') {
      await store.clear();
    }
    throw error;
  }
  if (!result.order_id) throw new ApiError('下单结果尚未确认。');
  await store.clear();
  return result.order_id;
}

import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { OrderInput } from './api.ts';
import type { AttemptStore } from './checkout.ts';

export async function attemptStore(origin: string, userId: number): Promise<AttemptStore> {
  const scope = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([origin, userId]));
  const key = 'flash.mall.order.' + scope;
  return {
    async load() {
      const value = await SecureStore.getItemAsync(key);
      if (!value) return null;
      const input: OrderInput = JSON.parse(value);
      if (typeof input?.request_id !== 'string' || !input.request_id ||
          !Number.isSafeInteger(input.product_id) || input.product_id < 1 ||
          !Number.isSafeInteger(input.amount) || input.amount < 1 ||
          !Number.isSafeInteger(input.expected_price_fen) || input.expected_price_fen < 0) {
        throw new Error('无法读取本机的待确认订单，未发出新的下单请求。');
      }
      return input;
    },
    save: (input) => SecureStore.setItemAsync(key, JSON.stringify(input)),
    clear: () => SecureStore.deleteItemAsync(key),
  };
}

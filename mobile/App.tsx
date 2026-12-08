import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import type { LoginResp } from '../frontend/packages/shared/src/types/auth';
import { ApiError, createApi, type MallApi, type OrderInput } from './src/api.ts';
import { attemptStore } from './src/attempt-store.ts';
import { submitOrder } from './src/checkout.ts';

type Destination = { page: 'catalog' } | { page: 'product'; id: number } |
  { page: 'orders' } | { page: 'order'; id: string };
type Route = Destination | {page: 'login'; next: Destination};
const catalog: Destination = {page: 'catalog'};
const orders: Destination = {page: 'orders'};
const money = (fen: number) => '¥' + (fen / 100).toFixed(2);
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const configured = (() => {
  try { return {api: createApi(process.env.EXPO_PUBLIC_FLASH_MALL_API_URL ?? '')} as const; }
  catch (error) { return {error: message(error)} as const; }
})();

function Button({label, onPress, disabled = false, secondary = false}: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
    style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]} onPress={onPress}>
    <Text style={[styles.buttonLabel, secondary && styles.secondaryLabel]}>{label}</Text>
  </Pressable>;
}

function useLoad<T>(load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ loading: boolean; data?: T; error?: unknown }>({loading: true});
  useEffect(() => {
    let active = true;
    setResult({loading: true});
    load().then(data => { if (active) setResult({loading: false, data}); },
      error => { if (active) setResult({loading: false, error}); });
    return () => { active = false; };
  }, [load, attempt]);
  return {...result, refresh: () => setAttempt(value => value + 1)};
}

function Load<T>({state, onUnauthorized, children}: {
  state: ReturnType<typeof useLoad<T>>; onUnauthorized?: () => void; children: (data: T) => ReactNode;
}) {
  if (state.loading) return <ActivityIndicator accessibilityLabel="正在加载" style={styles.loading}/>;
  if (state.error) return <View style={styles.panel}>
    <Text accessibilityRole="alert">{message(state.error)}</Text>
    {state.error instanceof ApiError && state.error.status === 401 && onUnauthorized ?
      <Button label="重新登录" onPress={onUnauthorized}/> : <Button label="重试" onPress={state.refresh}/>}
  </View>;
  return state.data !== undefined ? children(state.data) : null;
}

function ProductImage({path, origin}: {path?: string; origin: string}) {
  let uri: string | undefined;
  if (path) {
    try {
      const url = new URL(path, origin);
      // Do not forward credentials, or fetch cross-origin tracking URLs.
      if (url.origin === origin && !url.username && !url.password) uri = url.href;
    } catch { /* optional product image */ }
  }
  return uri ? <Image source={{uri}} style={styles.image} resizeMode="cover"/> : null;
}

function Catalog({api, open}: {api: MallApi; open: (id: number) => void}) {
  const load = useCallback(() => api.catalog(), [api]);
  const state = useLoad(load);
  return <Load state={state}>{({items}) => <FlatList
    contentContainerStyle={styles.list} data={items ?? []} keyExtractor={item => String(item.product_id)}
    ListEmptyComponent={<Text>暂无商品。</Text>}
    onRefresh={state.refresh} refreshing={false}
    renderItem={({item}) => <Pressable accessibilityRole="button" onPress={() => open(item.product_id)} style={styles.panel}>
      <ProductImage path={item.image_url} origin={api.origin}/>
      <Text style={styles.subtitle}>{item.name}</Text>
      <Text style={styles.price}>{money(item.final_price_fen)}</Text>
    </Pressable>}/>}</Load>;
}

function Login({api, onLogin, busy, lock}: {
  api: MallApi; onLogin: (session: LoginResp) => void; busy: boolean; lock: (job: () => Promise<void>) => void;
}) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  return <View style={styles.panel}>
    <Text style={styles.subtitle}>登录商城</Text>
    <TextInput style={styles.input} accessibilityLabel="手机号" placeholder="手机号"
      autoComplete="tel" keyboardType="phone-pad" value={phone} onChangeText={setPhone}/>
    <TextInput style={styles.input} accessibilityLabel="密码" placeholder="密码"
      autoComplete="current-password" secureTextEntry value={password} onChangeText={setPassword}/>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    <Button label={busy ? '登录中…' : '登录'} disabled={busy || !phone.trim() || !password} onPress={() => lock(async () => {
      setError('');
      try { onLogin(await api.login(phone.trim(), password)); }
      catch (failure) { setError(message(failure)); }
    })}/>
  </View>;
}

function Product({api, id, busy, buy, checkoutError}: {
  api: MallApi; id: number; busy: boolean; buy: (input: OrderInput) => void; checkoutError: string;
}) {
  const load = useCallback(() => api.product(id), [api, id]);
  const state = useLoad(load);
  return <Load state={state}>{({item}) => <View style={styles.panel}>
    <ProductImage path={item.image_url} origin={api.origin}/>
    <Text style={styles.subtitle}>{item.name}</Text>
    {!!item.merchant_name && <Text>{item.merchant_name}</Text>}
    {!!item.promotion_tag && <Text>{item.promotion_tag}</Text>}
    <Text style={styles.price}>{money(item.final_price_fen)}</Text>
    <Text>可用库存：{item.stock_available}</Text>
    <Text>每次下单 1 件，本版本不发起支付。</Text>
    {!!checkoutError && <Text accessibilityRole="alert" style={styles.error}>{checkoutError}</Text>}
    <Button label="刷新价格和库存" disabled={busy} onPress={state.refresh} secondary/>
    <Button label={busy ? '正在确认…' : '确认下单'} disabled={busy || item.stock_available <= 0}
      onPress={() => buy({request_id: Crypto.randomUUID(), product_id: item.product_id,
        amount: 1, expected_price_fen: item.final_price_fen})}/>
  </View>}</Load>;
}

function OrderList({api, session, open, reauth, recover, busy, checkoutError, checkoutRevision}: {
  api: MallApi; session: LoginResp; open: (id: string) => void; reauth: () => void;
  recover: () => void; busy: boolean; checkoutError: string; checkoutRevision: number;
}) {
  const load = useCallback(async () => {
    const list = await api.orders(session.access_token);
    const store = await attemptStore(api.origin, session.user_id);
    return {items: list.items, pending: await store.load()};
  }, [api, session, checkoutRevision]);
  const state = useLoad(load);
  return <Load state={state} onUnauthorized={reauth}>{({items, pending}) => <FlatList
    contentContainerStyle={styles.list} data={items ?? []} keyExtractor={item => item.order_id}
    onRefresh={state.refresh} refreshing={false}
    ListHeaderComponent={<View style={styles.panel}>
      <Text style={styles.subtitle}>我的订单</Text>
      {!!checkoutError && <Text accessibilityRole="alert" style={styles.error}>{checkoutError}</Text>}
      {!!pending && <Button label="查询并恢复待确认订单" onPress={recover} disabled={busy}/>}
    </View>}
    ListEmptyComponent={<Text>暂无订单。</Text>}
    renderItem={({item}) => <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(item.order_id)} style={styles.panel}>
      <Text style={styles.subtitle}>{item.product_name}</Text>
      <Text>{item.status_text} · {money(item.payable_amount_fen)}</Text>
      <Text selectable>{item.order_id}</Text>
    </Pressable>}/>}</Load>;
}

function Order({api, id, token, reauth}: {api: MallApi; id: string; token: string; reauth: () => void}) {
  const load = useCallback(() => api.order(token, id), [api, id, token]);
  const state = useLoad(load);
  return <Load state={state} onUnauthorized={reauth}>{item => <View style={styles.panel}>
    <Text style={styles.subtitle}>订单详情</Text>
    <Text>{item.product_name} × {item.amount}</Text>
    <Text style={styles.price}>{money(item.payable_amount_fen)}</Text>
    <Text>订单状态：{item.status_text}</Text>
    <Text>支付状态：{item.payment_status_text || '未支付'}</Text>
    <Text selectable>订单号：{item.order_id}</Text>
    <Button label="刷新订单状态" onPress={state.refresh} secondary/>
  </View>}</Load>;
}

function Mall({api}: {api: MallApi}) {
  const [route, setRoute] = useState<Route>(catalog);
  const [session, setSession] = useState<LoginResp | null>(null);
  const [checkoutError, setCheckoutError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkoutRevision, setCheckoutRevision] = useState(0);
  const locked = useRef(false);
  const lock = (job: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    void job().finally(() => { locked.current = false; setBusy(false); });
  };
  const go = (next: Destination) => {
    setCheckoutError('');
    setRoute(!session && (next.page === 'orders' || next.page === 'order') ? {page: 'login', next} : next);
  };
  const reauth = (next: Destination) => { setSession(null); setRoute({page: 'login', next}); };
  const checkout = (next: Destination, input?: OrderInput) => {
    if (!session) { setRoute({page: 'login', next}); return; }
    lock(async () => {
      setCheckoutError('');
      try {
        const store = await attemptStore(api.origin, session.user_id);
        if (input && await store.load()) {
          setCheckoutError('有一笔未确认订单，请从“我的订单”恢复。本次没有创建新订单。');
          return;
        }
        const orderId = await submitOrder(api, session.access_token, store, input);
        go({page: 'order', id: orderId});
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) { reauth(next); return; }
        setCheckoutError(message(error) + ' 可在“我的订单”查看待确认请求。');
      } finally {
        setCheckoutRevision(revision => revision + 1);
      }
    });
  };

  let screen;
  switch (route.page) {
    case 'catalog': screen = <Catalog api={api} open={id => go({page: 'product', id})}/>; break;
    case 'product': screen = <Product key={route.id} api={api} id={route.id} busy={busy} checkoutError={checkoutError}
      buy={input => checkout(route, input)}/>; break;
    case 'login': screen = <Login api={api} busy={busy} lock={lock} onLogin={value => {
      setSession(value); setRoute(route.next); setCheckoutError('');
    }}/>; break;
    case 'orders': screen = session && <OrderList api={api} session={session} reauth={() => reauth(route)}
      open={id => go({page: 'order', id})} busy={busy} checkoutError={checkoutError} checkoutRevision={checkoutRevision}
      recover={() => checkout(orders)}/>; break;
    case 'order': screen = session && <Order key={route.id} api={api} id={route.id} token={session.access_token}
      reauth={() => reauth(route)}/>; break;
  }
  return <SafeAreaView style={styles.root}>
    <View style={styles.bar}>
      <Text style={styles.title}>Flash Mall</Text>
      <View style={styles.nav}>
        <Button label="商品" secondary disabled={busy} onPress={() => go(catalog)}/>
        <Button label="我的订单" secondary disabled={busy} onPress={() => go(orders)}/>
        {session && <Button label="退出" secondary disabled={busy} onPress={() => lock(async () => {
          try { await api.logout(session.access_token); } catch { /* clear local session regardless */ }
          setSession(null); setCheckoutError(''); setRoute(catalog);
        })}/>}
      </View>
    </View>
    {screen}
  </SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider>{configured.api ? <Mall api={configured.api}/> :
    <SafeAreaView style={styles.root}><View style={styles.panel}><Text accessibilityRole="alert">{configured.error}</Text></View></SafeAreaView>}
  </SafeAreaProvider>;
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#f6f3ee'},
  bar: {padding: 16, gap: 12, borderBottomWidth: 1, borderColor: '#dfd8ce'},
  nav: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  title: {fontSize: 24, fontWeight: '800', color: '#28211c'},
  subtitle: {fontSize: 18, fontWeight: '700', color: '#28211c'},
  list: {padding: 12, gap: 8},
  panel: {marginHorizontal: 8, marginTop: 8, padding: 14, gap: 10, borderRadius: 12, backgroundColor: '#fff'},
  button: {paddingHorizontal: 14, paddingVertical: 11, borderRadius: 8, backgroundColor: '#a43826', alignSelf: 'flex-start'},
  buttonLabel: {fontWeight: '700', color: '#fff'},
  secondary: {backgroundColor: '#f0e5da'},
  secondaryLabel: {color: '#642e23'},
  disabled: {opacity: 0.55},
  input: {borderWidth: 1, borderColor: '#aaa097', padding: 12, borderRadius: 8, color: '#28211c'},
  price: {fontSize: 20, fontWeight: '800', color: '#a43826'},
  error: {color: '#992c20'},
  loading: {padding: 24},
  image: {width: '100%', height: 140, borderRadius: 8, backgroundColor: '#f0e5da'},
});

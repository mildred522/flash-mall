# Flash-Mall Mobile

独立的 Expo / React Native 商城客户端。第一期覆盖「浏览商品 → 查看详情 → 登录 → 下单 → 查询订单」，复用现有 Hertz 网关、订单 RPC 和库存链路。不调用支付、不修改后端或 Web 端。类型从 `frontend/packages/shared/src/types` 以 type-only 方式导入，不依赖 Web 的 `localStorage`。

## 本地运行

1. 按根目录 README 启动本地演示环境并确保 Hertz 在端口 8889 就绪。使用演示账号，不使用生产交易环境。
2. 在本目录使用 Node.js 24（至少 22.13）运行：

   ```sh
   npm ci
   cp .env.example .env
   ```

3. 将 `.env` 中的 URL 改成设备可到达的网关 origin。Android Studio 模拟器用 `http://10.0.2.2:8889`；iOS 模拟器可用 `http://127.0.0.1:8889`；真机应使用 HTTPS 或同网段、可访问的开发机地址。若在 WSL 中运行网关，先确认 Windows 主机能访问对应端口。
4. HTTPS 网关可以用匹配 SDK 的 Expo Go：`npm start`。本地 HTTP 如被系统拦截，使用匹配平台的开发构建：

   ```sh
   FLASH_MALL_ALLOW_LOCAL_HTTP=1 npx expo run:android
   # macOS + Xcode
   FLASH_MALL_ALLOW_LOCAL_HTTP=1 npx expo run:ios
   ```

   此配置仅用于开发。正式构建不要启用 HTTP 例外。Expo 公共环境变量会进入客户端包，不能放凭证。登录令牌只保存在内存，应用退出后重新登录。

## 接口契约

| 交互 | Hertz 接口 | 关键点 |
| --- | --- | --- |
| 浏览商品 | `GET /api/shop/catalog` | 复用橱窗商品 |
| 商品详情 | `GET /api/shop/products/detail?product_id=…` | 价格单位为分；显示其可用库存 |
| 登录 | `POST /api/auth/login` | 支持认证服务返回的平铺 JSON 与网关信封 |
| 下单 | `POST /api/order/create` | 请求包含 `request_id`、`product_id`、`amount=1`、`expected_price_fen`；服务端用令牌确定用户 |
| 恢复未确认请求 | `GET /api/order/status?request_id=…` | 查到订单就直接打开；否则由用户选择恢复后才重发原始请求 |
| 订单查询 | `GET /api/orders`、`GET /api/orders/detail?order_id=…` | 只读当前用户订单 |

提交前以网关和用户为范围把请求存入 SecureStore；超时、断网和登录过期不新建请求号。重新登录后从「我的订单」恢复。如果查不到原请求的结果，重发同一份请求，不用新价格或新请求号替换它。用户看到明确的价格或库存拒绝后，可回商品详情刷新再下单。客户端只防止本机连续提交；跨端幂等仍由后端负责。

## 验收

```sh
npm run typecheck
npm test
npm run bundle
```

自动测试用本地 HTTP 夹具覆盖完整接口调用顺序，以及超时后查询、同键重放、明确拒绝、会话失效和存储失败。双平台 `expo export` 检查 JS 打包，不等同于安装到设备或真实网关联调。

设备验收用演示环境：从商品详情登录并下单，确认订单详情和列表中的订单号一致，状态为待支付；在测试环境模拟“服务端已接收、客户端丢响应”，重启客户端并登录后恢复，核对同一请求仅对应一个订单。再用已下架或改价商品验证失败提示。请勿对生产环境执行此流程。

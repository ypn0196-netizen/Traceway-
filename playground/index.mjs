import { register } from './server/routes.mjs';
import { submitOrder, discountLabel, addItem } from './web/checkout.mjs';
import { loadReviews, loadCover, renderAddress } from './web/product.mjs';

const routes = [];
const add = method => (pattern, handler) => {
  const parts = pattern.split('/');
  routes.push({ method, parts, handler });
};
register({ get: add('GET'), post: add('POST') });

export function serve(method, path, body) {
  const parts = path.split('/');
  const route = routes.find(r => r.method === method && r.parts.length === parts.length &&
    r.parts.every((p, i) => p === ':id' || p === parts[i]));
  if (!route) return;
  return route.handler({ body, id: parts[route.parts.indexOf(':id')] });
}
const scenarios = {
  payment: ['checkout', '结算订单', '确认支付'],
  coupon: ['checkout', '选择优惠券', '使用优惠券'],
  reviews: ['products/928', '查看商品', '查看评价'],
  cart: ['products/203', '选择数量', '加入购物车'],
  image: ['catalog', '浏览新品', '查看商品图片'],
  address: ['checkout', '进入结算页', '计算预计送达时间'],
};
export async function runDemo(which, base, fixed, capture) {
  const scene = scenarios[which];
  if (!Array.isArray(scene)) throw new Error('未知演练步骤');
  const start = Date.now();
  const page = base + '/shop/' + scene[0];
  const common = {
    page, interaction: crypto.randomUUID(),
    crumbs: [
      { kind: 'navigation', at: start, label: '/shop/' + scene[0] },
      { kind: 'interaction', at: start, label: scene[1] },
      { kind: 'click', at: start, label: scene[2] },
    ],
  };
  let last;
  async function observe(path, init = {}) {
    const stack = new Error().stack;
    const url = base + path;
    const method = init.method || 'GET';
    const trace = 'shop-' + crypto.randomUUID().slice(0, 8);
    const request = await fetch(url, { ...init, headers: { 'content-type': 'application/json', 'x-request-id': trace } });
    const body = await request.clone().json();
    const amount = Number.isSafeInteger(body.amount) ? '实收 ' + body.amount + ' 分' : '';
    const message = [body.code, body.message, amount].filter(Boolean).join(' · ') || '请求成功';
    const frames = stack.split('\n').filter(s => s.includes('/web/')).join('\n');
    const result = capture({ ...common, url, message, method, trace, status: request.status,
      fields: init.body ? Object.keys(JSON.parse(init.body)) : undefined,
      duration: Date.now() - start, kind: which === 'image' && !request.ok ? 'resource' : 'request', stack: frames, ok: request.ok });
    last = { ...result, ok: request.ok, status: request.status, message };
    return request;
  }
  try {
    if (which === 'payment') await submitOrder(observe, { id: '1086', total: 128.5 }, fixed);
    if (which === 'cart') await addItem(observe, fixed);
    if (which === 'reviews') await loadReviews(observe, fixed);
    if (which === 'image') await loadCover(observe, fixed);
    if (which === 'coupon') return { ok: true, message: discountLabel(undefined, fixed) };
    if (which === 'address') return { ok: true, message: await renderAddress(observe, fixed) };
    return last;
  } catch (error) {
    if (which !== 'coupon' && which !== 'address') throw error;
    const message = error.name + ': ' + error.message;
    const result = capture({ ...common, kind: 'exception', message,
      stack: error.stack.split('\n').filter(s => s.includes('/web/')).join('\n') });
    return { ...result, ok: false, message };
  }
}
export const firstRun = ['image', 'reviews', 'cart', 'address', 'coupon', 'coupon', 'payment', 'payment', 'payment'];

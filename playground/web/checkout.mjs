export async function submitOrder(fetch, order, fixed) {
  const amount = fixed
    ? Math.round(order.total * 100)
    : order.total;

  return fetch(`/api/orders/${order.id}/pay`, {
    method: 'POST',
    body: JSON.stringify({ amount }),
  });
}

export function discountLabel(coupon, fixed) {
  if (fixed && !coupon) return '暂无可用优惠券';
  return `已优惠 ${coupon.percent}%`;
}

export async function addItem(fetch, fixed) {
  return fetch('/api/cart/items', {
    method: 'POST',
    body: JSON.stringify({ quantity: fixed ? 2 : 6 }),
  });
}

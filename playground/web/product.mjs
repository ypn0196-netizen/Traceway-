export function loadReviews(fetch, fixed) {
  const product = fixed ? '203' : '928';
  return fetch(`/api/products/${product}/reviews`);
}

export function loadCover(fetch, fixed) {
  return fetch(fixed ? '/assets/products/new.webp' : '/assets/products/old.webp');
}

export async function renderAddress(fetch, fixed) {
  const response = await fetch('/api/addresses/default');
  const { data } = await response.json();
  if (!data && !fixed) throw new Error('默认地址为空，无法计算预计送达时间');
  return data?.city || '请选择收货地址';
}

import { charge } from './payment.mjs';

export function register(app) {
  app.post('/api/orders/:id/pay', payOrder);
  app.get('/api/products/:id/reviews', loadReviews);
  app.post('/api/cart/items', addToCart);
  app.get('/assets/products/:id', productImage);
  app.get('/api/addresses/default', getAddress);
}

function payOrder({ id, body }) {
  return charge(id, body.amount);
}

function loadReviews({ id }) {
  if (id !== '203') {
    return { status: 404, body: { code: 'PRODUCT_NOT_FOUND', message: '当前商品已下架' } };
  }
  return { status: 200, body: { reviews: [] } };
}

function addToCart({ body }) {
  if (body.quantity > 3) {
    return { status: 409, body: { code: 'OUT_OF_STOCK', message: '库存不足，剩余 3 件' } };
  }
  return { status: 200, body: { message: '已加入购物车' } };
}

function productImage({ id }) {
  return { status: id === 'new.webp' ? 200 : 404, body: { message: '商品图片已迁移' } };
}

function getAddress() {
  return { status: 200, body: { data: null } };
}

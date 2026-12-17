const orders = new Map();

export function charge(orderId, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return {
      status: 422,
      body: {
        code: 'AMOUNT_UNIT_INVALID',
        message: '支付金额必须是以分为单位的正整数',
      },
    };
  }

  orders.set(orderId, { amount, paid: true });
  return { status: 200, body: { message: '支付成功', amount, orderId } };
}

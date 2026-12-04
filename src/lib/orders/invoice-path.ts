/**
 * Where the pro-forma PDF of an order is downloaded (D13-B1; the route is
 * src/app/api/orders/[orderId]/invoice/route.ts). The buyer's order panel and the order e-mail link here.
 */
export const invoicePath = (orderId: string) =>
  `/api/orders/${orderId}/invoice`;

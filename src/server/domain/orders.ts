/**
 * Order queries (matrix: order.list / order.view for the buyer and the platform; subOrder.list / subOrder.view for
 * the buyer, the supplier and the platform) — D10-B1. The contract (types, input schemas) is
 * `src/lib/schemas/order.ts`.
 *
 * D10-B1a: the final signatures with STUB bodies, so the order screens (D10-A1, D9-A2) can be written now. The lists
 * answer an empty page; the details validate their input and throw "not implemented". The real queries arrive with
 * D10-B1b.
 *
 * Reads only, called by Server Components inside `withTx(actor)` (rules 2 and 4). Another organization's order or
 * sub-order is NotFound (rule 6); RLS (`orders`, `sub_orders`, `order_lines`, `sub_order_events`,
 * `proforma_invoices`) is the second line.
 */
import {
  getOrderSchema,
  getSubOrderSchema,
  listOrdersSchema,
  listSubOrdersSchema,
  type GetOrderInput,
  type GetSubOrderInput,
  type ListOrdersInput,
  type ListSubOrdersInput,
  type OrderDetail,
  type OrderPage,
  type SubOrderDetail,
  type SubOrderPage,
} from "@/lib/schemas/order";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D10-B1)`);

/** The buyer's own orders (the platform: all), newest first. */
export async function listOrders(
  _tx: Tx,
  actor: Actor,
  rawInput: ListOrdersInput = {},
): Promise<OrderPage> {
  assertCan(actor, "order.list");
  const input = parseInput(listOrdersSchema, rawInput);
  return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
}

/** One own order with every sub-order, line and the pro-forma. Another buyer's → NotFound. */
export async function getOrder(
  _tx: Tx,
  actor: Actor,
  rawInput: GetOrderInput,
): Promise<OrderDetail> {
  assertCan(actor, "order.view");
  parseInput(getOrderSchema, rawInput);
  throw notImplemented("getOrder");
}

/** Own sub-orders — the buyer's or the supplier's side (the platform: all), newest first. */
export async function listSubOrders(
  _tx: Tx,
  actor: Actor,
  rawInput: ListSubOrdersInput = {},
): Promise<SubOrderPage> {
  assertCan(actor, "subOrder.list");
  const input = parseInput(listSubOrdersSchema, rawInput);
  return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
}

/** One own sub-order with its lines, buyer, address and history. Anybody else's → NotFound. */
export async function getSubOrder(
  _tx: Tx,
  actor: Actor,
  rawInput: GetSubOrderInput,
): Promise<SubOrderDetail> {
  assertCan(actor, "subOrder.view");
  parseInput(getSubOrderSchema, rawInput);
  throw notImplemented("getSubOrder");
}

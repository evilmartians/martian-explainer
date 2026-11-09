import { db } from "../db";

export type OrderStatus = "pending" | "paid" | "cancelled";

export interface Order {
  id: string;
  customerId: string;
  total: number;
  status: OrderStatus;
}

export async function listOrders(customerId: string, status?: OrderStatus): Promise<Order[]> {
  const where = ["customer_id = $1"];
  const params: unknown[] = [customerId];
  if (status) {
    where.push("status = $2");
    params.push(status);
  }
  const rows = await db.query(`select * from orders where ${where.join(" and ")}`, params);
  return rows.map(toOrder);
}

/**
 * Cancels a pending order. Paid orders need a refund, which only the payments
 * service can make, so they are left alone until it exposes refunds.
 * Returns false when the order was not pending (anymore).
 */
export async function cancelOrder(id: string): Promise<boolean> {
  const { rowCount } = await db.execute("update orders set status = 'cancelled' where id = $1 and status = 'pending'", [id]);
  return rowCount > 0;
}

function toOrder(row: any): Order {
  return { id: row.id, customerId: row.customer_id, total: Number(row.total), status: row.status ?? "pending" };
}

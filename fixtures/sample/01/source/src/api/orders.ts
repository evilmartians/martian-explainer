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

export async function cancelOrder(id: string): Promise<void> {
  // TODO: should go through the payments service once it exposes refunds
  await db.query("update orders set status = 'cancelled' where id = $1 and status = 'pending'", [id]);
}

function toOrder(row: any): Order {
  return { id: row.id, customerId: row.customer_id, total: Number(row.total), status: row.status ?? "pending" };
}

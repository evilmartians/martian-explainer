import type { Order } from "../api/orders";
import { cancelOrder } from "../api/orders";

export function OrderRow(props: { order: Order; onChange: () => void }) {
  const cancel = async () => {
    if (!confirm(`Cancel order ${props.order.id}?`)) return;
    if (!(await cancelOrder(props.order.id))) alert("This order can no longer be cancelled.");
    props.onChange();
  };
  return (
    <tr class={`order order-${props.order.status}`}>
      <td>{props.order.id}</td>
      <td>{props.order.total.toFixed(2)}</td>
      <td>{props.order.status}</td>
      <td>{props.order.status === "pending" && <button onClick={cancel}>Cancel</button>}</td>
    </tr>
  );
}

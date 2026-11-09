import type { Order } from "../api/orders";
import { cancelOrder } from "../api/orders";

export function OrderRow(props: { order: Order; onChange: () => void }) {
  const cancel = async () => {
    await cancelOrder(props.order.id);
    props.onChange();
  };
  return (
    <tr class={`order order-${props.order.status}`}>
      <td>{props.order.id}</td>
      <td>{props.order.total}</td>
      <td>{props.order.status}</td>
      <td>{props.order.status === "pending" && <button onClick={cancel}>Cancel</button>}</td>
    </tr>
  );
}

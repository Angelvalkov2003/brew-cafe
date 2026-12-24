import "server-only";
import type {
  AdminOrders,
  CreateOrderResult,
  OldOrders,
  OrderStatus,
  Result,
  Station,
  StationOrders,
} from "../types";
import type { OrderInput, StaffOrderInput } from "../validation";
import { rpc } from "./db";

const placeFields = (place: OrderInput["place"]) => ({
  place_type: place.type,
  table_id: place.type === "table" ? place.table_id : null,
  place_label: place.type === "text" ? place.label : null,
  customer_name: place.type === "bar" ? place.name : null,
});

export const createCustomerOrder = (input: OrderInput, deviceId: string) =>
  rpc<CreateOrderResult>("create_order", {
    p_order: {
      request_id: input.request_id,
      source: "customer",
      device_id: deviceId,
      ...placeFields(input.place),
      age_confirmed: input.age_confirmed,
      expected_total_cents: input.expected_total_cents,
      items: input.items,
    },
  });

/** Staff check age and price in person, and may order while the site is paused. */
export const createStaffOrder = (input: StaffOrderInput) =>
  rpc<CreateOrderResult>("create_order", {
    p_order: {
      request_id: input.request_id,
      source: "staff",
      ...placeFields(input.place),
      items: input.items,
    },
  });

export async function getOrderStatus(token: string) {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  return rpc<OrderStatus | null>("get_order_status", { p_token: token });
}

export const getStationOrders = (station: Station) =>
  rpc<StationOrders>("get_station_orders", { p_station: station });

export const setPartDone = (orderId: string, station: Station, done: boolean) =>
  rpc<Result>("set_part_done", {
    p_order_id: orderId,
    p_station: station,
    p_done: done,
  });

export const dismissCancelled = (orderId: string, station: Station) =>
  rpc<Result>("dismiss_cancelled", { p_order_id: orderId, p_station: station });

export const isAcceptingOrders = () => rpc<boolean>("get_accepting_orders");

export type OrderFilter = {
  day: string | null;
  status: string | null;
  search: string | null;
  offset: number;
};

export const getOrders = (filter: OrderFilter) =>
  rpc<AdminOrders>("get_orders", { p_filter: filter });

export const countOldOrders = () => rpc<OldOrders>("count_old_orders");

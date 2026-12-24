export type Station = "kitchen" | "bar";
export type PlaceType = "table" | "text" | "bar";

export type MenuOption = {
  id: string;
  name: string;
  price_cents: number;
  available: boolean;
};

export type MenuProduct = {
  id: string;
  name: string;
  amount: string | null;
  description: string | null;
  allergens: string | null;
  price_cents: number;
  available: boolean;
  contains_alcohol: boolean;
  image_path: string | null;
  promoted: boolean;
  /** Missing until the combos migration has been run. */
  combo?: boolean;
  options: MenuOption[];
};

export type MenuCategory = { id: string; name: string; products: MenuProduct[] };

type OrderItem = {
  id: string;
  name: string;
  amount: string | null;
  option_name: string | null;
  quantity: number;
  note: string | null;
};

type OrderPlace = {
  place_type: PlaceType;
  place_label: string | null;
  customer_name: string | null;
};

export type OrderStatus = OrderPlace & {
  order_no: number;
  created_at: string;
  cancelled: boolean;
  total_cents: number;
  parts: {
    station: Station;
    done: boolean;
    items: (OrderItem & { unit_price_cents: number })[];
  }[];
};

export type StationCard = OrderPlace & {
  order_id: string;
  order_no: number;
  created_at: string;
  done_at: string | null;
  cancelled: boolean;
  items: OrderItem[];
};

export type StationOrders = { now: string; open: StationCard[]; done: StationCard[] };

export type CreateOrderResult =
  | { ok: true; duplicate: boolean; token: string; order_no: number }
  | {
      ok: false;
      error: string;
      /** With "already_sent": the earlier order. */
      token?: string;
      order_no?: number;
      total_cents?: number;
      items?: { product_id: string; option_id: string | null }[];
    };

export type AdminProduct = MenuProduct & {
  category_id: string;
  station: Station | "both";
  kitchen_part?: string | null;
  bar_part?: string | null;
  visible: boolean;
  sort_order: number;
  review_note: string | null;
  /** Grows with every change; a form with an old one is refused. */
  version: number;
};

export type AdminCategory = {
  id: string;
  name: string;
  visible: boolean;
  products: AdminProduct[];
};

export type AdminOrder = OrderPlace & {
  id: string;
  order_no: number;
  created_at: string;
  source: "customer" | "staff";
  status: "new" | "partial" | "done" | "cancelled";
  total_cents: number;
  items: (OrderItem & { unit_price_cents: number; station: Station })[];
};

export type AdminOrders = { total: number; orders: AdminOrder[] };

export type OldOrders = { count: number; oldest: string | null; newest: string | null };

export type Result = { ok: boolean; error?: string };

export type ScannedTable = { id: string; name: string };
export type VenueTable = ScannedTable & { code: string; active: boolean };

export type LiveConfig = { url: string; key: string; topic: string };

export type L10n = Record<string, string>;

export type CapacityRange = { id: string; label: L10n; min_guests: number; max_guests: number | null; sort: number };

export type Category = {
  id: string;
  parent_id: string | null;
  slug: string;
  name: L10n;
  description: L10n | null;
  icon_url: string | null;
  image_url: string | null;
  booking_model: string;
  allowed_price_models: string[];
  default_commission_bps: number | null;
  sac_code: string | null;
  gst_rate_bps: number | null;
  instant_book_allowed: boolean;
  required_doc_types: string[] | null;
  sort: number;
  is_active: boolean;
  capacity_ranges: CapacityRange[];
  counts: { services: number; attributes: number; children: number };
};

export type Attribute = {
  id: string;
  category_id: string;
  key: string;
  label: L10n;
  data_type: string;
  applies_to: string;
  unit: string | null;
  options: { value: string; label: L10n }[] | null;
  is_required: boolean;
  is_filterable: boolean;
  show_on_card: boolean;
  validation: Record<string, unknown> | null;
  group_name: string | null;
  sort: number;
  is_deprecated: boolean;
};

export const BOOKING_MODELS = ["SLOT", "CAPACITY", "TEAM", "VEHICLE", "ROOM_INVENTORY", "QUOTE_ONLY"];
export const PRICE_MODELS = ["FLAT", "PER_PERSON", "PER_HOUR", "PER_DAY", "PER_KM", "PER_NIGHT"];
export const DOC_TYPES = ["ID_PROOF", "PAN", "GST_CERT", "FSSAI", "TRADE_LICENSE", "BANK_PROOF", "OTHER"];
export const ATTR_TYPES = ["TEXT", "NUMBER", "BOOLEAN", "SELECT", "MULTISELECT", "RANGE", "TIME", "DATE", "URL"];
export const ATTR_TARGETS = ["SERVICE", "PACKAGE", "RESOURCE"];

export const MODEL_HELP: Record<string, string> = {
  SLOT: "Fixed time slots on one exclusive resource (halls, venues)",
  CAPACITY: "Shared capacity per day/slot (caterers by plates, buses by seats)",
  TEAM: "A team from a pool is assigned (photography, decor)",
  VEHICLE: "A vehicle (and driver) from a pool for a time window",
  ROOM_INVENTORY: "Counted inventory per night (rooms)",
  QUOTE_ONLY: "Customer requests a quote; no instant price",
};

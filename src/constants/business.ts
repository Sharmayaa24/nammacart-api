/** Business rules — confirm with the project owner (see requirements §6). */
export const BUSINESS = {
  FREE_DELIVERY_ABOVE: 499,
  DELIVERY_FEE: 30,
  DELIVERY_PROMISE_HOURS: 3,          // "three-hour" delivery promise
  POINTS_PER_100_RUPEES: 1,           // buyer earns on delivered orders
  REFERRER_FIRST_ORDER_POINTS: 25,    // referrer bonus on referee's first delivered order
  POINT_VALUE_RUPEES: 1,
  MAX_POINTS_REDEEM_PERCENT: 20,
  RETURN_WINDOW_DAYS: 7,
};

/** A variant at or below this stock counts as low stock (seller alerts, inventory highlight). */
export const LOW_STOCK_THRESHOLD = 5;

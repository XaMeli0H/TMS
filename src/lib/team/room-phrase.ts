// How a room is named together with the product in invite and reset texts.
// Pure. A room may be named like the product itself ("TMS"): "invited you to
// join TMS on TMS" would repeat it, so such a room is just "TMS".

export const PRODUCT_NAME = "TMS";

/** Whether a room's name is the product's name, ignoring case, spaces and punctuation ("TMS", "tms.", "T M S"). */
export function isProductName(room: string): boolean {
  return room.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase() === PRODUCT_NAME.toLowerCase();
}

/** "<room> on TMS", or "TMS" alone when the room is named like the product. `room` is already one trimmed line. */
export function roomOnProduct(room: string): string {
  return isProductName(room) ? PRODUCT_NAME : `${room} on ${PRODUCT_NAME}`;
}

/** The shape of a push device's id, as the server makes it and a page says it back. */
export const PUSH_DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** How many devices a page may name when it signs someone in: one for each person who turned them on in that browser. */
export const MAX_NAMED_PUSH_DEVICES = 10

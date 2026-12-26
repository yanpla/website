/** What the page and the server agree on. A message is a `Float32Array` of touches. */

export const PATH = "/dish";
/** A touch is an x and a y, as `toWord` gives them, and then 1 for a press or 0 for food. */
export const TOUCH = 3;
export const MAX_TOUCHES = 128;
/** Milliseconds between messages. */
export const SEND_EVERY = 100;

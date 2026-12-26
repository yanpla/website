import { MAX_TOUCHES, PATH, SEND_EVERY, TOUCH } from "./protocol";

const MIN_RETRY = 2_000;
const MAX_RETRY = 60_000;

/**
 * Connects to everyone else who has the page open. Gets their touches to `receive`, and returns a
 * function that shares one of ours. Without a connection the mould simply has a single visitor.
 */
export function meetVisitors(
  still: MediaQueryList,
  receive: (x: number, y: number, press: boolean) => void,
) {
  let socket: WebSocket | undefined;
  let retry = 0;
  let delay = MIN_RETRY;
  let sending = 0;
  let touches: number[] = [];

  function connect() {
    const current = new WebSocket(PATH);
    socket = current;
    current.binaryType = "arraybuffer";
    current.addEventListener("open", () => (delay = MIN_RETRY));
    current.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer>) => {
      if (socket !== current || data.byteLength % (TOUCH * 4)) return;
      const received = new Float32Array(data);
      for (let i = 0; i < received.length; i += TOUCH) {
        receive(received[i], received[i + 1], received[i + 2] === 1);
      }
    });
    current.addEventListener("close", () => {
      if (socket !== current) return;
      socket = undefined;
      // Spread out, so that not everyone returns at once after a deploy
      retry = window.setTimeout(connect, delay * (0.5 + Math.random()));
      delay = Math.min(delay * 2, MAX_RETRY);
    });
  }

  /** Only stays while someone is watching: a hidden page doesn't grow, so touches would pile up. */
  function update() {
    clearTimeout(retry);
    if (!document.hidden && !still.matches) {
      if (!socket) connect();
      return;
    }
    const old = socket;
    socket = undefined;
    old?.close();
  }

  function send() {
    sending = 0;
    if (socket?.readyState === WebSocket.OPEN) socket.send(new Float32Array(touches));
    touches = [];
  }

  // `astro dev` has no server to connect to; `vp run preview` does
  if (import.meta.env.PROD) {
    update();
    still.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
  }

  return (x: number, y: number, press: boolean) => {
    if (socket?.readyState !== WebSocket.OPEN || touches.length >= MAX_TOUCHES * TOUCH) return;
    touches.push(x, y, press ? 1 : 0);
    sending ||= window.setTimeout(send, SEND_EVERY);
  };
}

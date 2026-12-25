/** Maximum bytes held in the application's Web Streams queue for one SSE client. */
export const SSE_QUEUE_BYTES = 512 * 1024;

/** Caller must construct the stream with a byte-counting queuing strategy. */
export function enqueueSseBytes(controller: ReadableStreamDefaultController<Uint8Array>, bytes: Uint8Array, limit = SSE_QUEUE_BYTES) {
  const available = controller.desiredSize;
  const queuedBytes = available === null ? 0 : Math.max(0, limit - available);
  if (available === null || bytes.byteLength > available || bytes.byteLength > limit) return { accepted:false, queuedBytes };
  controller.enqueue(bytes);
  return { accepted:true, queuedBytes:queuedBytes + bytes.byteLength };
}

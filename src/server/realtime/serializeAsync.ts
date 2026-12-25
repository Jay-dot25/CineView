/** Serialize operations within one stream; a rejected operation must not poison later work. */
export function serializeAsync<T>(operation: () => Promise<T>): () => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return () => {
    const result = tail.then(operation);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

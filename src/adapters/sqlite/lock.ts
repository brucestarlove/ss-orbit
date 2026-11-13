/**
 * Runs bodies one at a time, in the order they asked: the in-process half of
 * keeping a board's writes one at a time (SQLite's write lock is the other,
 * between processes).
 */
export class Lock {
  private tail: Promise<void> = Promise.resolve();

  /** Waits for every earlier holder, then returns the function that lets go. */
  async acquire(): Promise<() => void> {
    let release = (): void => undefined;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => next);
    await previous;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
    };
  }

  async run<T>(body: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await body();
    } finally {
      release();
    }
  }
}

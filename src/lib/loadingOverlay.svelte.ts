let activeCount = $state(0);

export const loadingOverlay = {
  get visible(): boolean {
    return activeCount > 0;
  },

  show(): void {
    activeCount += 1;
  },

  hide(): void {
    activeCount = Math.max(0, activeCount - 1);
  },

  async wrap<T>(task: () => Promise<T>): Promise<T> {
    this.show();
    try {
      return await task();
    } finally {
      this.hide();
    }
  },
};

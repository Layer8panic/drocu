/** Screen Wake Lock con riattivazione automatica al ritorno sulla scheda. */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private onVis = () => {
    if (this.wanted && document.visibilityState === 'visible') void this.acquire();
  };

  get supported() {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  }

  get active() {
    return !!this.sentinel && !this.sentinel.released;
  }

  async enable(): Promise<boolean> {
    this.wanted = true;
    document.addEventListener('visibilitychange', this.onVis);
    return this.acquire();
  }

  private async acquire(): Promise<boolean> {
    if (!this.supported || this.active) return this.active;
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
      });
      return true;
    } catch {
      return false; // batteria scarica, scheda non visibile, permesso negato
    }
  }

  async disable() {
    this.wanted = false;
    document.removeEventListener('visibilitychange', this.onVis);
    try {
      await this.sentinel?.release();
    } catch {
      /* già rilasciato */
    }
    this.sentinel = null;
  }
}

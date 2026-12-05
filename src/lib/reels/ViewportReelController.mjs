/**
 * @typedef {'idle' | 'loading' | 'playing' | 'paused' | 'error'} ReelPlaybackState
 */

/**
 * @typedef {Object} ReelControllerOptions
 * @property {HTMLElement | null} [root=null]
 * @property {number} [playThreshold=0.65]
 * @property {number} [pauseThreshold=0.25]
 * @property {string} [preloadMargin='100% 0px']
 * @property {boolean} [initialMuted=true]
 * @property {boolean} [hoverToPlay=true]
 * @property {number} [maxRetries=2]
 * @property {number} [retryBaseDelayMs=600]
 * @property {(video: HTMLVideoElement, state: ReelPlaybackState) => void} [onStateChange]
 * @property {(video: HTMLVideoElement, error: MediaError | Error) => void} [onError]
 */

/**
 * @typedef {Object} ReelEntry
 * @property {HTMLVideoElement} video
 * @property {string} src
 * @property {number} ratio
 * @property {boolean} inPreloadWindow
 * @property {boolean} userPaused
 * @property {boolean} isHovered
 * @property {number} retryCount
 * @property {number | null} retryTimer
 * @property {ReelPlaybackState} state
 * @property {AbortController} abortController
 */

export class ViewportReelController {
  /** @type {Required<Omit<ReelControllerOptions, 'root' | 'onStateChange' | 'onError'>> & Pick<ReelControllerOptions, 'root' | 'onStateChange' | 'onError'>} */
  #options;

  /** @type {Map<HTMLVideoElement, ReelEntry>} */
  #reels = new Map();

  /** @type {IntersectionObserver} */
  #visibilityObserver;

  /** @type {IntersectionObserver} */
  #preloadObserver;

  /** @type {AbortController} */
  #globalAbort = new AbortController();

  /** @type {HTMLVideoElement | null} */
  #activeVideo = null;

  /** @type {boolean} */
  #globalMuted;

  /** @type {boolean} */
  #supportsHover;

  /** @type {boolean} */
  #isDestroyed = false;

  /** @param {ReelControllerOptions} [options={}] */
  constructor(options = {}) {
    const playThreshold = clamp(options.playThreshold ?? 0.65, 0.05, 1);
    const pauseThreshold = clamp(options.pauseThreshold ?? 0.25, 0, playThreshold);

    this.#options = {
      root: options.root ?? null,
      playThreshold,
      pauseThreshold,
      preloadMargin: options.preloadMargin ?? '100% 0px',
      initialMuted: options.initialMuted ?? true,
      hoverToPlay: options.hoverToPlay ?? true,
      maxRetries: options.maxRetries ?? 2,
      retryBaseDelayMs: options.retryBaseDelayMs ?? 600,
      onStateChange: options.onStateChange,
      onError: options.onError,
    };

    this.#globalMuted = this.#options.initialMuted;
    this.#supportsHover =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

    const thresholds = Array.from(new Set([0, pauseThreshold, playThreshold, 1])).sort(
      (a, b) => a - b
    );

    this.#visibilityObserver = new IntersectionObserver(this.#handleVisibility, {
      root: this.#options.root,
      threshold: thresholds,
    });

    this.#preloadObserver = new IntersectionObserver(this.#handlePreload, {
      root: this.#options.root,
      rootMargin: this.#options.preloadMargin,
      threshold: 0,
    });

    document.addEventListener('visibilitychange', this.#handleDocumentVisibility, {
      signal: this.#globalAbort.signal,
    });
  }

  /** @param {HTMLVideoElement} video */
  register(video) {
    if (this.#isDestroyed || this.#reels.has(video)) return;

    const src = video.dataset.src || video.currentSrc || video.getAttribute('src') || '';
    if (!src) return;

    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.muted = this.#globalMuted;
    video.preload = 'none';
    if (!video.dataset.src) video.dataset.src = src;

    const abortController = new AbortController();
    /** @type {ReelEntry} */
    const entry = {
      video,
      src,
      ratio: 0,
      inPreloadWindow: false,
      userPaused: false,
      isHovered: false,
      retryCount: 0,
      retryTimer: null,
      state: 'idle',
      abortController,
    };

    this.#reels.set(video, entry);

    const { signal } = abortController;
    video.addEventListener('playing', () => this.#setState(entry, 'playing'), { signal });
    video.addEventListener('waiting', () => this.#setState(entry, 'loading'), { signal });
    video.addEventListener('error', () => this.#handleMediaError(entry), { signal });

    if (this.#options.hoverToPlay) {
      video.addEventListener('pointerenter', (e) => this.#handlePointerEnter(entry, e), { signal });
      video.addEventListener('pointerleave', (e) => this.#handlePointerLeave(entry, e), { signal });
    }

    this.#visibilityObserver.observe(video);
    this.#preloadObserver.observe(video);
  }

  /** @param {HTMLVideoElement} video */
  unregister(video) {
    const entry = this.#reels.get(video);
    if (!entry) return;

    this.#clearRetryTimer(entry);
    entry.abortController.abort();
    this.#visibilityObserver.unobserve(video);
    this.#preloadObserver.unobserve(video);

    if (this.#activeVideo === video) this.#activeVideo = null;

    this.#releaseMedia(entry);
    this.#reels.delete(video);
  }

  /**
   * @param {HTMLVideoElement} video
   * @returns {Promise<boolean>}
   */
  async togglePlay(video) {
    const entry = this.#reels.get(video);
    if (!entry || this.#isDestroyed) return false;

    if (!video.paused && !video.ended) {
      entry.userPaused = true;
      this.#pauseEntry(entry);
      return false;
    }

    entry.userPaused = false;
    entry.retryCount = 0;
    return this.#playEntry(entry);
  }

  /**
   * @param {boolean} [forceMuted]
   * @returns {boolean}
   */
  setMuted(forceMuted) {
    if (this.#isDestroyed) return this.#globalMuted;
    this.#globalMuted = typeof forceMuted === 'boolean' ? forceMuted : !this.#globalMuted;
    for (const { video } of this.#reels.values()) {
      video.muted = this.#globalMuted;
    }
    return this.#globalMuted;
  }

  /**
   * @param {HTMLVideoElement} video
   * @returns {Promise<boolean>}
   */
  async retry(video) {
    const entry = this.#reels.get(video);
    if (!entry || this.#isDestroyed) return false;

    this.#clearRetryTimer(entry);
    entry.retryCount = 0;
    entry.userPaused = false;
    this.#attachMedia(entry, true);
    return this.#playEntry(entry);
  }

  /** @returns {boolean} */
  get isMuted() {
    return this.#globalMuted;
  }

  destroy() {
    if (this.#isDestroyed) return;
    this.#isDestroyed = true;

    this.#globalAbort.abort();
    this.#visibilityObserver.disconnect();
    this.#preloadObserver.disconnect();

    for (const entry of this.#reels.values()) {
      this.#clearRetryTimer(entry);
      entry.abortController.abort();
      this.#releaseMedia(entry);
    }

    this.#reels.clear();
    this.#activeVideo = null;
  }

  /** @type {IntersectionObserverCallback} */
  #handleVisibility = (entries) => {
    if (this.#isDestroyed) return;

    for (const ioEntry of entries) {
      const video = /** @type {HTMLVideoElement} */ (ioEntry.target);
      const entry = this.#reels.get(video);
      if (!entry) continue;

      entry.ratio = ioEntry.isIntersecting ? ioEntry.intersectionRatio : 0;

      if (entry.ratio < this.#options.pauseThreshold && !entry.isHovered) {
        this.#pauseEntry(entry);
      }
    }

    this.#reconcileActivePlayback();
  };

  /** @type {IntersectionObserverCallback} */
  #handlePreload = (entries) => {
    if (this.#isDestroyed) return;

    for (const ioEntry of entries) {
      const video = /** @type {HTMLVideoElement} */ (ioEntry.target);
      const entry = this.#reels.get(video);
      if (!entry) continue;

      entry.inPreloadWindow = ioEntry.isIntersecting;

      if (ioEntry.isIntersecting) {
        this.#attachMedia(entry);
      } else {
        this.#pauseEntry(entry);
        this.#releaseMedia(entry);
      }
    }
  };

  #handleDocumentVisibility = () => {
    if (this.#isDestroyed) return;

    if (document.visibilityState === 'hidden') {
      for (const entry of this.#reels.values()) {
        if (!entry.video.paused) this.#pauseEntry(entry);
      }
    } else {
      this.#reconcileActivePlayback();
    }
  };

  /**
   * @param {ReelEntry} entry
   * @param {PointerEvent} event
   */
  #handlePointerEnter(entry, event) {
    if (!this.#supportsHover || event.pointerType === 'touch' || this.#isDestroyed) return;
    entry.isHovered = true;
    this.#reconcileActivePlayback();
  }

  /**
   * @param {ReelEntry} entry
   * @param {PointerEvent} event
   */
  #handlePointerLeave(entry, event) {
    if (!this.#supportsHover || event.pointerType === 'touch' || this.#isDestroyed) return;
    entry.isHovered = false;
    if (entry.ratio < this.#options.pauseThreshold) {
      this.#pauseEntry(entry);
    }
    this.#reconcileActivePlayback();
  }

  #reconcileActivePlayback() {
    if (this.#isDestroyed || document.visibilityState === 'hidden') return;

    /** @type {ReelEntry | null} */
    let candidate = null;

    for (const entry of this.#reels.values()) {
      if (entry.isHovered && !entry.userPaused && entry.state !== 'error') {
        candidate = entry;
        break;
      }
    }

    if (!candidate) {
      let bestRatio = this.#options.playThreshold;
      for (const entry of this.#reels.values()) {
        if (entry.ratio >= bestRatio && !entry.userPaused && entry.state !== 'error') {
          bestRatio = entry.ratio;
          candidate = entry;
        }
      }
    }

    for (const entry of this.#reels.values()) {
      if (entry !== candidate && !entry.video.paused) {
        this.#pauseEntry(entry);
      }
    }

    if (candidate) {
      this.#activeVideo = candidate.video;
      if (candidate.video.paused) void this.#playEntry(candidate);
    } else {
      this.#activeVideo = null;
    }
  }

  /**
   * @param {ReelEntry} entry
   * @returns {Promise<boolean>}
   */
  async #playEntry(entry) {
    if (this.#isDestroyed || entry.userPaused || document.visibilityState === 'hidden') {
      return false;
    }

    this.#attachMedia(entry);
    entry.video.muted = this.#globalMuted;

    try {
      await entry.video.play();
      if (this.#isDestroyed) {
        entry.video.pause();
        return false;
      }
      this.#setState(entry, 'playing');
      return true;
    } catch (err) {
      const error = /** @type {DOMException} */ (err);

      if (error.name === 'AbortError') return false;

      if (error.name === 'NotAllowedError' && !entry.video.muted) {
        entry.video.muted = true;
        this.#globalMuted = true;
        try {
          await entry.video.play();
          this.#setState(entry, 'playing');
          return true;
        } catch {
          this.#setState(entry, 'paused');
          return false;
        }
      }

      this.#setState(entry, 'paused');
      return false;
    }
  }

  /** @param {ReelEntry} entry */
  #pauseEntry(entry) {
    if (!entry.video.paused) entry.video.pause();
    if (entry.state !== 'error' && entry.state !== 'idle') {
      this.#setState(entry, 'paused');
    }
  }

  /**
   * @param {ReelEntry} entry
   * @param {boolean} [forceReload=false]
   */
  #attachMedia(entry, forceReload = false) {
    const { video, src } = entry;
    if (forceReload || !video.getAttribute('src')) {
      video.preload = 'metadata';
      video.src = src;
      video.load();
    }
  }

  /** @param {ReelEntry} entry */
  #releaseMedia(entry) {
    const { video } = entry;
    if (!video.getAttribute('src')) return;
    video.pause();
    video.removeAttribute('src');
    video.preload = 'none';
    video.load();
    this.#setState(entry, 'idle');
  }

  /** @param {ReelEntry} entry */
  #handleMediaError(entry) {
    if (this.#isDestroyed || !entry.video.getAttribute('src')) return;

    const mediaError = entry.video.error ?? new Error('Unknown media playback error');

    if (entry.retryCount < this.#options.maxRetries) {
      const delay = this.#options.retryBaseDelayMs * 2 ** entry.retryCount;
      entry.retryCount += 1;
      this.#setState(entry, 'loading');

      this.#clearRetryTimer(entry);
      entry.retryTimer = window.setTimeout(() => {
        entry.retryTimer = null;
        if (this.#isDestroyed || !entry.inPreloadWindow) return;
        this.#attachMedia(entry, true);
        if (!entry.userPaused && (entry.ratio >= this.#options.playThreshold || entry.isHovered)) {
          void this.#playEntry(entry);
        }
      }, delay);
      return;
    }

    this.#setState(entry, 'error');
    this.#options.onError?.(entry.video, mediaError);
  }

  /** @param {ReelEntry} entry */
  #clearRetryTimer(entry) {
    if (entry.retryTimer !== null) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }
  }

  /**
   * @param {ReelEntry} entry
   * @param {ReelPlaybackState} nextState
   */
  #setState(entry, nextState) {
    if (entry.state === nextState) return;
    entry.state = nextState;
    entry.video.dataset.state = nextState;
    this.#options.onStateChange?.(entry.video, nextState);
  }
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

import { Ticker } from 'pixi.js';

/** divisors of 60 and 120 Hz, so every frame lands on a display refresh */
const STILL_FPS = 30;
const LEFT_ALONE_FPS = 20;
/** no input and no camera move for this long: the board is still */
const STILL_MS = 2_000;
const LEFT_ALONE_MS = 15_000;
const CHECK_MS = 500;
/** ask for the frame a little early: the display gives it on its next refresh */
const EARLY_MS = 5;
const INPUTS = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown'] as const;

/**
 * Fewer frames while nothing happens on the board (a deployment being thought over); every frame
 * again at the next input. The ticker is stopped and stepped from a timer instead of capped with
 * `maxFPS`: a capped ticker still asks for every display refresh, and so do Pixi's own two
 * (`Ticker.system`, `Ticker.shared`) — each of them wakes the browser 120 times a second on a
 * 120 Hz phone, with nothing drawn.
 */
export class FramePacer {
    /** frames per second led from here; 0 = the ticker runs on its own, at every refresh */
    private fps = 0;
    private timer = 0;
    private frame = 0;
    private movedAt = performance.now();
    private pose = '';
    private readonly check: number;

    constructor(
        private readonly ticker: Ticker,
        /** false while something plays on its own: battle, intro, replay, recording… */
        private readonly mayRest: () => boolean,
        /** anything that changes when the camera does (edge pan and held keys send no input) */
        private readonly cameraPose: () => string,
    ) {
        for (const name of INPUTS) window.addEventListener(name, this.wake, { passive: true, capture: true });
        this.check = window.setInterval(this.update, CHECK_MS);
    }

    dispose(): void {
        for (const name of INPUTS) window.removeEventListener(name, this.wake, { capture: true });
        window.clearInterval(this.check);
        this.release();
    }

    private readonly wake = (): void => {
        this.movedAt = performance.now();
        this.release();
    };

    private readonly update = (): void => {
        const pose = this.cameraPose();
        if (pose !== this.pose || !this.mayRest()) this.movedAt = performance.now();
        this.pose = pose;
        const still = performance.now() - this.movedAt;
        if (still < STILL_MS) {
            this.release();
            return;
        }
        const leading = this.fps > 0;
        this.fps = still < LEFT_ALONE_MS ? STILL_FPS : LEFT_ALONE_FPS;
        if (leading) return;
        for (const one of this.tickers()) one.stop();
        this.lead(performance.now());
    };

    private tickers(): Ticker[] {
        return [this.ticker, Ticker.system, Ticker.shared];
    }

    /** back to every frame */
    private release(): void {
        if (this.fps === 0) return;
        this.fps = 0;
        window.clearTimeout(this.timer);
        window.cancelAnimationFrame(this.frame);
        for (const one of this.tickers()) one.start();
    }

    private lead(from: number): void {
        const wait = from + 1000 / this.fps - EARLY_MS - performance.now();
        this.timer = window.setTimeout(() => {
            this.frame = requestAnimationFrame((now) => {
                for (const one of this.tickers()) {
                    // Pixi's own two start again by themselves when something is added to them
                    one.stop();
                    one.update(now);
                }
                // the phase may have changed in this very frame: a battle starts at full rate
                if (!this.mayRest()) this.wake();
                if (this.fps > 0) this.lead(now);
            });
        }, Math.max(0, wait));
    }
}

import { MathUtils, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';

export interface RigState {
    x: number;
    z: number;
    zoom: number;
    heading: number;
    pitch: number;
}

/**
 * RTS camera rig around a real three.js PerspectiveCamera. The camera orbits
 * a target point on the y=0 ground plane, described by:
 *  - pan (target x/z, clamped to the map bounds)
 *  - zoom (orbit distance; a straight dolly, it never changes the angle)
 *  - heading (rotation around the target; 0 looks toward -z, the enemy edge)
 *  - pitch (tilt from horizontal, freely controlled by orbiting)
 *
 * All input mutates a *desired* state; `update()` eases the live state toward
 * it every frame, so pans, zooms and rotations glide instead of snapping.
 */
export class CameraRig {
    readonly camera = new PerspectiveCamera(50, 1, 1, 1100);
    readonly minZoom = 18;
    /** derived from the map dimensions via {@link fitMap} */
    maxZoom = 280;
    readonly minPitch = (1 * Math.PI) / 180;
    readonly maxPitch = (85 * Math.PI) / 180;
    readonly defaultPitch = (55 * Math.PI) / 180;

    /** terrain height lookup — the camera never dives below this (+ margin) */
    floorAt: ((x: number, z: number) => number) | null = null;

    private readonly desired: RigState = { x: 0, z: 24, zoom: 75, heading: 0, pitch: this.defaultPitch };
    private readonly state: RigState = { ...this.desired };
    private boundsHalfW = Infinity;
    private boundsHalfH = Infinity;

    private readonly raycaster = new Raycaster();
    private readonly groundPlane = new Plane(new Vector3(0, 1, 0), 0);
    private readonly ndc = new Vector2();
    private readonly hit = new Vector3();
    private viewW = 1;
    private viewH = 1;

    constructor() {
        this.applyState(this.state);
    }

    get target(): Vector3 {
        return new Vector3(this.state.x, 0, this.state.z);
    }

    get zoom(): number {
        return this.state.zoom;
    }

    get heading(): number {
        return this.state.heading;
    }

    get pitch(): number {
        return this.state.pitch;
    }

    /** ground-plane forward direction (x, z) for heading-relative movement */
    get groundForward(): { x: number; z: number } {
        return { x: -Math.sin(this.state.heading), z: -Math.cos(this.state.heading) };
    }

    /** ground-plane right direction (x, z) for heading-relative movement */
    get groundRight(): { x: number; z: number } {
        return { x: Math.cos(this.state.heading), z: -Math.sin(this.state.heading) };
    }

    setBounds(halfW: number, halfH: number): void {
        this.boundsHalfW = halfW;
        this.boundsHalfH = halfH;
        this.clampDesired();
    }

    /** jumps target and zoom instantly (no easing) — the match's opening framing */
    startAt(x: number, z: number, zoom: number): void {
        this.desired.x = x;
        this.desired.z = z;
        this.desired.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, zoom));
        this.clampDesired();
        Object.assign(this.state, this.desired);
        this.applyState(this.state);
    }

    /** live pose snapshot (intro / cutscenes) */
    getPose(): RigState {
        return { ...this.state };
    }

    /** snap live + desired pose instantly (intro start / cutscene cuts) */
    setPose(pose: RigState): void {
        this.desired.x = pose.x;
        this.desired.z = pose.z;
        this.desired.zoom = MathUtils.clamp(pose.zoom, this.minZoom, this.maxZoom);
        this.desired.heading = pose.heading;
        this.desired.pitch = MathUtils.clamp(pose.pitch, this.minPitch, this.maxPitch);
        this.clampDesired();
        Object.assign(this.state, this.desired);
        this.applyState(this.state);
    }

    /** allows zooming out just far enough to frame a map of the given size */
    fitMap(width: number, height: number, worldFar = 0, maxZoomMult = 1): void {
        this.maxZoom = Math.max(120, width * 0.95, height * 1.1) * maxZoomMult;
        // keep the far plane beyond the widest orbit, and at least `worldFar`
        // so outer mountains aren't hard-clipped
        this.camera.far = Math.max(this.maxZoom * 4, worldFar);
        this.camera.updateProjectionMatrix();
    }

    /** Live-adjust far plane (scenery quality) without changing zoom limits. */
    setWorldFar(worldFar: number): void {
        this.camera.far = Math.max(this.maxZoom * 4, worldFar);
        this.camera.updateProjectionMatrix();
    }

    /**
     * Pans the desired target. `immediate` also moves the live state — used by
     * drag panning, where easing would make the grabbed point drift.
     */
    pan(dx: number, dz: number, immediate = false): void {
        this.desired.x += dx;
        this.desired.z += dz;
        this.clampDesired();
        if (immediate) {
            this.state.x = this.desired.x;
            this.state.z = this.desired.z;
            this.applyState(this.state);
        }
    }

    /** Glides the view's centre to (x, z) — a jump that eases there (a second jump mid-glide retargets). */
    glideTo(x: number, z: number): void {
        this.desired.x = x;
        this.desired.z = z;
        this.clampDesired();
    }

    /**
     * Glides to a view: heading relative to the side's own heading (0 = from behind your lines),
     * pitch and zoom; `at` also moves the target. The turn takes the short way round.
     */
    glideToView(view: { heading: number; pitch: number; zoom: number; at?: { x: number; z: number } }): void {
        const goal = this.baseHeading + view.heading;
        const delta = goal - this.desired.heading;
        this.desired.heading += delta - Math.round(delta / (Math.PI * 2)) * Math.PI * 2;
        this.desired.pitch = MathUtils.clamp(view.pitch, this.minPitch, this.maxPitch);
        this.desired.zoom = MathUtils.clamp(view.zoom, this.minZoom, this.maxZoom);
        if (view.at) {
            this.desired.x = view.at.x;
            this.desired.z = view.at.z;
        }
        this.clampDesired();
    }

    /** Zooms by a factor while keeping the ground point under the cursor fixed. */
    zoomAt(factor: number, screenX: number, screenY: number): void {
        // both points on the DESIRED camera: measuring "before" on the live one put the
        // live-vs-desired gap of a pan still easing in into the correction, so every
        // zoom step took part of an ongoing move back (zoom + move felt like rubber)
        this.applyState(this.desired);
        const before = this.screenToGround(screenX, screenY, this.viewW, this.viewH);
        this.desired.zoom = MathUtils.clamp(this.desired.zoom * factor, this.minZoom, this.maxZoom);
        if (before) {
            // measure where that point lands once the desired state settles, and pan to compensate
            this.applyState(this.desired);
            const after = this.screenToGround(screenX, screenY, this.viewW, this.viewH);
            if (after) this.pan(before.x - after.x, before.z - after.z);
        }
        this.applyState(this.state);
    }

    rotate(deltaHeading: number): void {
        this.desired.heading += deltaHeading;
    }

    /** Orbits around the target: heading left/right, pitch forward/backward. */
    orbit(deltaHeading: number, deltaPitch: number): void {
        this.desired.heading += deltaHeading;
        this.desired.pitch = MathUtils.clamp(this.desired.pitch + deltaPitch, this.minPitch, this.maxPitch);
    }

    /** the side's home orientation (a network guest views the shared board rotated 180°) */
    private baseHeading = 0;

    setBaseHeading(heading: number): void {
        this.baseHeading = heading;
        this.desired.heading = heading;
        this.state.heading = heading;
        this.applyState(this.state);
    }

    resetView(): void {
        // unwind full turns so the reset takes the short way around
        this.desired.heading = this.desired.heading - Math.round(this.desired.heading / (Math.PI * 2)) * Math.PI * 2;
        this.desired.heading = this.baseHeading;
        this.desired.zoom = 75;
        this.desired.pitch = this.defaultPitch;
    }

    resize(width: number, height: number): void {
        this.viewW = Math.max(1, width);
        this.viewH = Math.max(1, height);
        this.camera.aspect = this.viewW / this.viewH;
        this.camera.updateProjectionMatrix();
    }

    /** Higher = snappier response, lower = floatier glide. */
    sharpness = 25;

    /** Eases the live state toward the desired state. Call once per frame. */
    update(dtSeconds: number): void {
        const s = this.state;
        const d = this.desired;
        const k = 1 - Math.exp(-dtSeconds * this.sharpness);
        s.x += (d.x - s.x) * k;
        s.z += (d.z - s.z) * k;
        s.zoom += (d.zoom - s.zoom) * k;
        s.heading += (d.heading - s.heading) * k;
        s.pitch += (d.pitch - s.pitch) * k;
        this.applyState(s);
    }

    /** Intersects the pick ray through a screen point with the y=0 ground plane. */
    screenToGround(screenX: number, screenY: number, viewW: number, viewH: number): Vector3 | null {
        this.setPickRay(screenX, screenY, viewW, viewH);
        const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.hit);
        return hit ? hit.clone() : null;
    }

    /**
     * Aim the internal raycaster at a canvas pixel. Callers may read
     * {@link raycaster}.ray / run `intersectObject` for 3D picks.
     */
    setPickRay(screenX: number, screenY: number, viewW: number, viewH: number): Raycaster {
        this.ndc.set((screenX / viewW) * 2 - 1, 1 - (screenY / viewH) * 2);
        this.camera.updateMatrixWorld();
        this.raycaster.setFromCamera(this.ndc, this.camera);
        return this.raycaster;
    }

    /** The raycaster last configured by {@link setPickRay} / {@link screenToGround}. */
    get pickRaycaster(): Raycaster {
        return this.raycaster;
    }

    /** Projects a world point to canvas pixel coordinates (null when behind the camera). */
    worldToScreen(worldX: number, worldY: number, worldZ: number, viewW: number, viewH: number): { x: number; y: number } | null {
        this.camera.updateMatrixWorld();
        this.hit.set(worldX, worldY, worldZ).project(this.camera);
        if (this.hit.z > 1) return null;
        return {
            x: (this.hit.x * 0.5 + 0.5) * viewW,
            y: (1 - (this.hit.y * 0.5 + 0.5)) * viewH,
        };
    }

    private clampDesired(): void {
        this.desired.x = MathUtils.clamp(this.desired.x, -this.boundsHalfW, this.boundsHalfW);
        this.desired.z = MathUtils.clamp(this.desired.z, -this.boundsHalfH, this.boundsHalfH);
    }

    private applyState(s: RigState): void {
        const horizontal = Math.cos(s.pitch) * s.zoom;
        const px = s.x + Math.sin(s.heading) * horizontal;
        const pz = s.z + Math.cos(s.heading) * horizontal;
        let py = Math.sin(s.pitch) * s.zoom;
        // stay above the terrain (the mountain ring is tall) at low pitches
        if (this.floorAt) py = Math.max(py, this.floorAt(px, pz) + 3);
        this.camera.position.set(px, py, pz);
        this.camera.lookAt(s.x, 0, s.z);
    }
}

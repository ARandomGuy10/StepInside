import * as THREE from 'three';
import { LightProbeGenerator } from 'three/addons/lights/LightProbeGenerator.js';

/**
 * The light inside the room you stand in, measured rather than made up.
 *
 * Real-time 3D cannot afford to follow light as it bounces around a room, so it usually
 * adds an even "fill" light from everywhere instead. That is what makes a rendered room
 * look like a model: every wall is lit the same, whatever window it faces, and nothing
 * picks up the colour of the floor or a wooden wall.
 *
 * This takes a small 360° picture from the middle of the room (six views, 32 pixels each),
 * lit only by the real lights: the sun through the windows, the sky, the lamps. The
 * picture is boiled down to nine numbers per colour ("spherical harmonics": a smooth
 * brightness that changes with direction) and used as a light probe, a light that comes
 * from all around but is brighter where the room is brighter. A wall that faces a sunny
 * window is then lit more than the one beside it, and a white ceiling over an oak floor
 * turns a touch warm, as in a real room.
 *
 * It is measured again when you walk into another room, and blends from the old light to
 * the new over half a second or so, like eyes adjusting.
 */
export class RoomLight {
  readonly probe = new THREE.LightProbe(undefined, 0);
  private readonly cube = new THREE.WebGLCubeRenderTarget(32, { type: THREE.HalfFloatType });
  private readonly camera = new THREE.CubeCamera(0.05, 80, this.cube);
  private readonly target = new THREE.SphericalHarmonics3();
  private strength = 0;
  private wanted = 0;
  private busy = false;
  /** How bright the room is on average: the brightness of the measured light, all round. */
  brightness = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly world: THREE.Scene,
  ) {
    world.add(this.probe);
  }

  /** Measures the light at a point (the middle of a room, at eye height). */
  async measure(at: THREE.Vector3): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    // Only real light counts: the made-up fill lights and this probe itself are turned off
    // while the picture is taken.
    const hidden: THREE.Object3D[] = [];
    this.world.traverse((o) => {
      if (o.visible && (o.userData.fake || (o as THREE.HemisphereLight).isHemisphereLight || o === this.probe)) {
        o.visible = false;
        hidden.push(o);
      }
    });
    try {
      this.camera.position.copy(at);
      this.camera.update(this.renderer, this.world);
    } finally {
      for (const o of hidden) o.visible = true;
    }
    try {
      const measured = await LightProbeGenerator.fromCubeRenderTarget(this.renderer, this.cube);
      this.target.copy(measured.sh);
      const average = measured.sh.coefficients[0];
      this.brightness = 0.2126 * average.x + 0.7152 * average.y + 0.0722 * average.z;
      // A tiny picture overstates colour: one warm lamp or an oak floor fills much of it,
      // and the room turns peach. Eyes also correct for the colour of light. So the
      // measured light keeps its brightness everywhere but only part of its colour.
      for (const c of this.target.coefficients) {
        const grey = 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
        c.lerp(new THREE.Vector3(grey, grey, grey), 0.6);
      }
      // The first measurement is used as it is; later ones blend in.
      if (this.strength === 0) this.probe.sh.copy(this.target);
    } finally {
      this.busy = false;
    }
  }

  /** Sets how much of the measured light to use: 1 inside a room, 0 outdoors. */
  use(amount: number): void {
    // Until the first measurement is in there is nothing to use, and the made-up fill
    // must not step back for it.
    this.wanted = this.brightness > 0 ? amount : 0;
  }

  /** Moves the light a step towards the latest measurement; `dt` is in seconds. */
  tick(dt: number): number {
    const k = 1 - Math.exp(-dt * 4);
    const coefficients = this.probe.sh.coefficients;
    this.target.coefficients.forEach((c, i) => coefficients[i].lerp(c, k));
    this.strength += (this.wanted - this.strength) * k;
    if (Math.abs(this.wanted - this.strength) < 0.002) this.strength = this.wanted;
    this.probe.intensity = this.strength * 1.3;
    return this.strength;
  }

  dispose(): void {
    this.world.remove(this.probe);
    this.cube.dispose();
  }
}

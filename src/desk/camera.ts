
// The desk's one camera, in a page's CSS px: an eye EYE_F above the paper at (ex, ey). A point at height z appears
// scaled toward the eye by EYE_F / (EYE_F - z), never from nearer than NEAR (the shaders' project clamps the same).
export const EYE_F = 1800, NEAR = 40;
export const depthScale = (z: number) => EYE_F / Math.max(EYE_F - z, NEAR);

export function project(ex: number, ey: number, x: number, y: number, z: number): [number, number] {
  const q = depthScale(z);
  return [ex + (x - ex) * q, ey + (y - ey) * q];
}

// The point at height z that appears at screen point (sx, sy).
export function unproject(ex: number, ey: number, sx: number, sy: number, z: number): [number, number] {
  const q = 1 / depthScale(z);
  return [ex + (sx - ex) * q, ey + (sy - ey) * q];
}

// Where the eye's ray through screen point (sx, sy) meets the plane through (px, py, pz) with normal (nx, ny, nz);
// null when the ray runs along the plane.
export function rayPlane(ex: number, ey: number, sx: number, sy: number, px: number, py: number, pz: number, nx: number, ny: number, nz: number): [number, number, number] | null {
  const rx = sx - ex, ry = sy - ey, rz = -EYE_F, den = rx * nx + ry * ny + rz * nz;
  if (Math.abs(den) < 1e-4) return null;
  const t = ((px - ex) * nx + (py - ey) * ny + (pz - EYE_F) * nz) / den;
  return [ex + t * rx, ey + t * ry, EYE_F + t * rz];
}

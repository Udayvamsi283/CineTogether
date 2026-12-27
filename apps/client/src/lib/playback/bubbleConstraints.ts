export interface BubblePosition {
  /** Normalized horizontal coordinate in [0, 1] relative to available drag range. */
  xRatio: number;
  /** Normalized vertical coordinate in [0, 1] relative to available drag range. */
  yRatio: number;
  size: number;
}

export interface ContainerBounds {
  width: number;
  height: number;
}

export const BUBBLE_CONSTRAINTS = {
  MIN_SIZE: 70,
  DEFAULT_SIZE: 124,
  EDGE_PADDING: 16,
  BOTTOM_CONTROLS_RESERVE: 96,
  BOTTOM_MIC_RESERVE: 26,
} as const;

export function getMaxBubbleSize(container: ContainerBounds): number {
  const usableW = Math.max(0, container.width - BUBBLE_CONSTRAINTS.EDGE_PADDING * 2);
  const usableH = Math.max(
    0,
    container.height -
      BUBBLE_CONSTRAINTS.EDGE_PADDING -
      BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE -
      BUBBLE_CONSTRAINTS.BOTTOM_MIC_RESERVE,
  );
  // Allow bubbles to grow up to nearly the full smaller viewport dimension while remaining circular
  return Math.max(BUBBLE_CONSTRAINTS.MIN_SIZE, Math.floor(Math.min(usableW, usableH)));
}

export function clampBubbleSize(
  requestedSize: number,
  container: ContainerBounds,
): number {
  const viewportMax = getMaxBubbleSize(container);
  return Math.max(
    BUBBLE_CONSTRAINTS.MIN_SIZE,
    Math.min(viewportMax, Math.round(requestedSize)),
  );
}

export function getBubblePixelCoords(
  pos: BubblePosition,
  container: ContainerBounds,
): { x: number; y: number; size: number } {
  const size = clampBubbleSize(pos.size, container);
  const pad = BUBBLE_CONSTRAINTS.EDGE_PADDING;
  const maxX = Math.max(pad, container.width - size - pad);
  const maxY = Math.max(
    pad,
    container.height -
      size -
      BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE -
      BUBBLE_CONSTRAINTS.BOTTOM_MIC_RESERVE,
  );

  const clampedXRatio = Math.max(0, Math.min(1, pos.xRatio));
  const clampedYRatio = Math.max(0, Math.min(1, pos.yRatio));

  return {
    x: Math.round(pad + clampedXRatio * Math.max(0, maxX - pad)),
    y: Math.round(pad + clampedYRatio * Math.max(0, maxY - pad)),
    size,
  };
}

export function pixelCoordsToBubblePosition(
  x: number,
  y: number,
  size: number,
  container: ContainerBounds,
): BubblePosition {
  const clampedSize = clampBubbleSize(size, container);
  const pad = BUBBLE_CONSTRAINTS.EDGE_PADDING;
  const maxX = Math.max(pad, container.width - clampedSize - pad);
  const maxY = Math.max(
    pad,
    container.height -
      clampedSize -
      BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE -
      BUBBLE_CONSTRAINTS.BOTTOM_MIC_RESERVE,
  );

  const clampedX = Math.max(pad, Math.min(maxX, x));
  const clampedY = Math.max(pad, Math.min(maxY, y));

  const spanX = Math.max(1, maxX - pad);
  const spanY = Math.max(1, maxY - pad);

  return {
    xRatio: Math.max(0, Math.min(1, (clampedX - pad) / spanX)),
    yRatio: Math.max(0, Math.min(1, (clampedY - pad) / spanY)),
    size: clampedSize,
  };
}

/**
 * Resizes a bubble cleanly around its center point and clamps inside viewport bounds.
 */
export function scaleBubbleAroundCenter(
  pos: BubblePosition,
  requestedSize: number,
  container: ContainerBounds,
): BubblePosition {
  const current = getBubblePixelCoords(pos, container);
  const nextSize = clampBubbleSize(requestedSize, container);
  const centerX = current.x + current.size / 2;
  const centerY = current.y + current.size / 2;
  const nextX = centerX - nextSize / 2;
  const nextY = centerY - nextSize / 2;
  return pixelCoordsToBubblePosition(nextX, nextY, nextSize, container);
}

export function defaultBubblePositionForSlot(slotIndex: number): BubblePosition {
  // Position default bubbles near lower-right/right edge without covering playback bar
  return {
    xRatio: 1,
    yRatio: slotIndex === 0 ? 0.96 : 0.56,
    size: BUBBLE_CONSTRAINTS.DEFAULT_SIZE,
  };
}

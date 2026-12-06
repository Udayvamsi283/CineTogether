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
  MAX_SIZE: 260,
  DEFAULT_SIZE: 124,
  EDGE_PADDING: 16,
  BOTTOM_CONTROLS_RESERVE: 96,
} as const;

export function clampBubbleSize(
  requestedSize: number,
  container: ContainerBounds,
): number {
  const viewportMax = Math.max(
    BUBBLE_CONSTRAINTS.MIN_SIZE,
    Math.min(
      BUBBLE_CONSTRAINTS.MAX_SIZE,
      Math.floor(Math.min(container.width, container.height) * 0.42),
    ),
  );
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
  const maxY = Math.max(pad, container.height - size - BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE);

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
    container.height - clampedSize - BUBBLE_CONSTRAINTS.BOTTOM_CONTROLS_RESERVE,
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

export function defaultBubblePositionForSlot(slotIndex: number): BubblePosition {
  // Position default bubbles near lower-right/right edge without covering playback bar
  return {
    xRatio: 1,
    yRatio: slotIndex === 0 ? 0.96 : 0.56,
    size: BUBBLE_CONSTRAINTS.DEFAULT_SIZE,
  };
}

import React, { useMemo } from "react";

import { encodeQrCodeMatrix } from "@/lib/qr/qr-encoder";

interface QrCodeSvgProps {
  readonly value: string;
  readonly size?: number;
  readonly className?: string;
}

/**
 * Standards-compliant ISO/IEC 18004 QR Code SVG component (dependency-free).
 *
 * - Encodes the exact UTF-8 string in `value` using Byte mode + Reed-Solomon
 *   Error Correction Level M (`lib/qr/qr-encoder.ts`).
 * - Includes a mandatory >= 4-module pure white quiet-zone border required by
 *   iOS Camera and Android Camera / Google Lens scanners.
 * - Uses crisp orthogonal SVG path geometry (`shapeRendering="crispEdges"`) with
 *   pure black (`#000000`) on pure white (`#ffffff`) for maximum contrast on both
 *   laptop screens and classroom projectors.
 */
export function QrCodeSvg({
  value,
  size = 176,
  className = "",
}: QrCodeSvgProps) {
  const { viewBoxSize, pathData } = useMemo(() => {
    const matrix = encodeQrCodeMatrix(value, 4);
    const quiet = matrix.quietZoneModules;
    const total = matrix.size + quiet * 2;

    const segments: string[] = [];
    for (let r = 0; r < matrix.size; r += 1) {
      const row = matrix.modules[r];
      if (!row) continue;
      for (let c = 0; c < matrix.size; c += 1) {
        if (row[c]) {
          const x = c + quiet;
          const y = r + quiet;
          segments.push(`M${x} ${y}h1v1h-1z`);
        }
      }
    }

    return {
      viewBoxSize: total,
      pathData: segments.join(""),
    };
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`Scan QR code to open ${value}`}
      data-qr-value={value}
      className={`rounded-xl border-2 border-white bg-white p-1.5 shadow-xs ${className}`}
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={pathData} fill="#000000" />
    </svg>
  );
}

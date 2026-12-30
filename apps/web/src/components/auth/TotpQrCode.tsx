import { useMemo } from 'react';
import QRCode from 'qrcode';

export interface TotpQrCodeProps {
  /** Provisioning otpauth:// URI — rendered strictly locally, never sent externally or logged. */
  value: string;
  /** Rendered pixel width and height (default 240px, minimum 200px for reliable scanning). */
  size?: number;
  /** Quiet-zone margin in QR modules (default 4 per ISO/IEC 18004). */
  margin?: number;
}

/**
 * Generates a scannable black-on-white inline SVG QR code completely in the browser.
 * Preserves strict CSP (no external image hosts, no inline scripts, no data URLs).
 */
export function TotpQrCode({ value, size = 240, margin = 4 }: TotpQrCodeProps) {
  const safeSize = Math.max(200, size);
  const safeMargin = Math.max(4, margin);

  const svgModel = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const total = count + safeMargin * 2;
    const parts: string[] = [];

    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.modules.get(row, col)) {
          parts.push(`M${col + safeMargin},${row + safeMargin}h1v1h-1z`);
        }
      }
    }

    return {
      total,
      pathData: parts.join(''),
    };
  }, [value, safeMargin]);

  return (
    <div
      className="inline-flex rounded-xl bg-white p-2 border border-border shadow-sm shrink-0"
      data-testid="totp-qr-container"
    >
      <svg
        role="img"
        aria-label="Authenticator setup QR code"
        data-testid="totp-qr-svg"
        xmlns="http://www.w3.org/2000/svg"
        width={safeSize}
        height={safeSize}
        viewBox={`0 0 ${svgModel.total} ${svgModel.total}`}
        shapeRendering="crispEdges"
      >
        <rect width={svgModel.total} height={svgModel.total} fill="#FFFFFF" />
        <path d={svgModel.pathData} fill="#000000" />
      </svg>
    </div>
  );
}

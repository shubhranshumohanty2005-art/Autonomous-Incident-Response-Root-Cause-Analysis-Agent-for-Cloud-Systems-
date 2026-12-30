import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import jsQR from 'jsqr';
import { apiClient } from '@/api/client';
import { SettingsPage } from '@/pages/SettingsPage';
import { useAuthStore } from '@/stores/authStore';
import { renderWithProviders, resetUiStore, seedAuthSession } from './testUtils';

vi.mock('@/lib/env', () => ({
  env: {
    apiBaseUrl: 'http://localhost:4010/api/v1',
    wsUrl: 'http://localhost:4010',
    useMocks: true,
    firebase: { apiKey: '', authDomain: '', projectId: '', appId: '' },
    isFirebaseConfigured: false,
  },
}));

/**
 * Rasterizes our inline QR SVG (`viewBox="0 0 N N"`, `<path d="Mx,yh1v1h-1z..." />`)
 * into an RGBA buffer and decodes it with jsQR to verify it encodes the exact URI.
 */
function decodeQrFromSvg(svg: Element): string {
  const viewBox = svg.getAttribute('viewBox');
  expect(viewBox).toBeTruthy();
  const vbParts = viewBox!.split(/\s+/).map(Number);
  const rawW = vbParts[2] ?? 0;
  const rawH = vbParts[3] ?? 0;
  expect(rawW).toBeGreaterThan(0);
  expect(rawW).toBe(rawH);

  const scale = 6;
  const side = rawW * scale;
  const data = new Uint8ClampedArray(side * side * 4);
  // Fill pure white background (#FFFFFF)
  data.fill(255);

  const path = svg.querySelector('path');
  expect(path).not.toBeNull();
  const d = path!.getAttribute('d') ?? '';
  expect(d.length).toBeGreaterThan(0);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;

  const moduleRegex = /M(\d+),(\d+)h1v1h-1z/g;
  let match: RegExpExecArray | null;
  while ((match = moduleRegex.exec(d)) !== null) {
    const col = Number(match[1]);
    const row = Number(match[2]);
    minX = Math.min(minX, col);
    minY = Math.min(minY, row);
    maxX = Math.max(maxX, col);
    maxY = Math.max(maxY, row);

    for (let dy = 0; dy < scale; dy += 1) {
      for (let dx = 0; dx < scale; dx += 1) {
        const idx = ((row * scale + dy) * side + (col * scale + dx)) * 4;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
  }

  // Verify ISO quiet-zone margin >= 4 modules on all 4 sides
  expect(minX).toBeGreaterThanOrEqual(4);
  expect(minY).toBeGreaterThanOrEqual(4);
  expect(rawW - 1 - maxX).toBeGreaterThanOrEqual(4);
  expect(rawH - 1 - maxY).toBeGreaterThanOrEqual(4);

  const decoded = jsQR(data, side, side);
  expect(decoded).not.toBeNull();
  return decoded!.data;
}

describe('Settings: TOTP Setup, Local QR Code, Cancel/Rotate & Audit Chain Verify', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    seedAuthSession('admin');
    useAuthStore.getState().setTotpEnabled(false);
    resetUiStore();
    vi.restoreAllMocks();
  });

  it('renders a locally decodable black-on-white QR code, hides raw URI & manual key by default, avoids browser storage, confirms 6-digit code, and clears recovery codes', async () => {
    const user = userEvent.setup();
    let capturedUri = '';
    let capturedKey = '';
    const origSetup = apiClient.setupTotp.bind(apiClient);
    vi.spyOn(apiClient, 'setupTotp').mockImplementation(async () => {
      const res = await origSetup();
      capturedUri = res.otpauthUri;
      capturedKey = res.manualEntryKey;
      return res;
    });

    renderWithProviders(<SettingsPage />);

    expect(screen.getByText(/TOTP Authenticator App/i)).toBeInTheDocument();
    expect(screen.getByText(/Not Configured/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Enable TOTP Authenticator/i }));

    const svg = await screen.findByTestId('totp-qr-svg');
    expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(200);
    expect(Number(svg.getAttribute('height'))).toBeGreaterThanOrEqual(200);
    expect(svg.querySelector('rect')?.getAttribute('fill')?.toUpperCase()).toBe('#FFFFFF');
    expect(svg.querySelector('path')?.getAttribute('fill')?.toUpperCase()).toBe('#000000');
    expect(svg.getAttribute('aria-label')).toBe('Authenticator setup QR code');

    // Decode QR SVG and prove it matches the exact otpauth:// URI
    expect(capturedUri).toMatch(/^otpauth:\/\/totp\//);
    expect(decodeQrFromSvg(svg)).toBe(capturedUri);

    // Raw otpauth:// URI must NEVER appear in the DOM or attributes
    expect(screen.queryByTestId('totp-otpauth-uri')).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('otpauth://');

    // Manual key must be hidden behind "Show key"
    expect(screen.queryByTestId('totp-manual-key')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(capturedKey);

    await user.click(screen.getByRole('button', { name: /Show key/i }));
    expect(screen.getByTestId('totp-manual-key')).toHaveTextContent(capturedKey);

    await user.click(screen.getByRole('button', { name: /Hide key/i }));
    expect(screen.queryByTestId('totp-manual-key')).not.toBeInTheDocument();

    // Secret & URI must NEVER be persisted in browser storage
    const storageDump = JSON.stringify({
      ls: Object.entries(window.localStorage),
      ss: Object.entries(window.sessionStorage),
    });
    expect(storageDump).not.toContain(capturedKey);
    expect(storageDump).not.toContain('otpauth://');

    const confirmBtn = screen.getByRole('button', { name: /Confirm & Enable/i });
    expect(confirmBtn).toBeDisabled();

    await user.type(screen.getByLabelText('Confirm TOTP 6-digit code'), '123456');
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('totp-recovery-codes')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('totp-qr-svg')).not.toBeInTheDocument();
    const codeEls = screen.getByTestId('totp-recovery-codes').querySelectorAll('code');
    expect(codeEls).toHaveLength(10);
    expect(useAuthStore.getState().user?.totpEnabled).toBe(true);

    // Dismissing clears one-time recovery codes from DOM
    await user.click(screen.getByRole('button', { name: /I Have Saved My Recovery Codes/i }));
    expect(screen.queryByTestId('totp-recovery-codes')).not.toBeInTheDocument();
    expect(screen.getByText(/TOTP Enabled/i)).toBeInTheDocument();
  });

  it('cancels unconfirmed setup on Cancel and generates a fresh distinct secret on re-enable', async () => {
    const user = userEvent.setup();
    const seenUris: string[] = [];
    const seenKeys: string[] = [];
    const origSetup = apiClient.setupTotp.bind(apiClient);
    vi.spyOn(apiClient, 'setupTotp').mockImplementation(async () => {
      const res = await origSetup();
      seenUris.push(res.otpauthUri);
      seenKeys.push(res.manualEntryKey);
      return res;
    });
    const cancelSpy = vi.spyOn(apiClient, 'cancelTotp');

    renderWithProviders(<SettingsPage />);

    await user.click(screen.getByRole('button', { name: /Enable TOTP Authenticator/i }));
    const firstSvg = await screen.findByTestId('totp-qr-svg');
    expect(decodeQrFromSvg(firstSvg)).toBe(seenUris[0]);

    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('totp-qr-svg')).not.toBeInTheDocument();

    // Re-enabling must create a new secret and new QR code
    await user.click(screen.getByRole('button', { name: /Enable TOTP Authenticator/i }));
    const secondSvg = await screen.findByTestId('totp-qr-svg');
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[1]).not.toBe(seenKeys[0]);
    expect(decodeQrFromSvg(secondSvg)).toBe(seenUris[1]);
    expect(seenUris[1]).not.toBe(seenUris[0]);
  });

  it('invalidates unconfirmed TOTP setup when leaving the Settings page (unmount)', async () => {
    const user = userEvent.setup();
    const cancelSpy = vi.spyOn(apiClient, 'cancelTotp');

    const { unmount } = renderWithProviders(<SettingsPage />);

    await user.click(screen.getByRole('button', { name: /Enable TOTP Authenticator/i }));
    await screen.findByTestId('totp-qr-svg');
    expect(cancelSpy).not.toHaveBeenCalled();

    unmount();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('verifies hash-chained audit log integrity for admin', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);

    await user.click(screen.getByRole('tab', { name: /Audit Log/i }));
    await waitFor(() => {
      expect(screen.getByText(/SHA-256 Hash-Chained/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Verify Hash Chain/i }));
    await waitFor(() => {
      expect(screen.getByText(/Chain intact — verified/i)).toBeInTheDocument();
    });
  });
});

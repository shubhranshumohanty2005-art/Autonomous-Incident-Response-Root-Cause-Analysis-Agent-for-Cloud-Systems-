import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useUiStore } from '@/stores/uiStore';
import LandingPageDefault, { LandingPage } from './LandingPage';
import { GITHUB_REPO_URL } from './landingData';

class IntersectionObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeAll(() => {
  if (!('IntersectionObserver' in globalThis)) {
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      writable: true,
      configurable: true,
      value: IntersectionObserverMock,
    });
  }
});

beforeEach(() => {
  useUiStore.setState({ theme: 'dark' });
  document.documentElement.setAttribute('data-theme', 'dark');
  document.documentElement.classList.add('dark');
});

function renderLanding() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <LandingPage />
    </MemoryRouter>,
  );
}

describe('LandingPage', () => {
  it('exports both named and default LandingPage components', () => {
    expect(LandingPageDefault).toBe(LandingPage);
  });

  it('renders hero, skip link, and Sign in links pointing to /login', () => {
    renderLanding();

    expect(screen.getByRole('link', { name: /skip to main content/i })).toHaveAttribute(
      'href',
      '#main-content',
    );
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /investigate cloud incidents with evidence/i,
      }),
    ).toBeInTheDocument();

    const signInLinks = screen.getAllByRole('link', { name: /^sign in$/i });
    expect(signInLinks.length).toBeGreaterThanOrEqual(3);
    for (const link of signInLinks) {
      expect(link).toHaveAttribute('href', '/login');
    }

    const githubLinks = screen.getAllByRole('link', { name: /github/i });
    expect(githubLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of githubLinks) {
      expect(link).toHaveAttribute('href', GITHUB_REPO_URL);
    }
  });

  it('renders all required sections and anchor nav links', () => {
    renderLanding();

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'How it works' })).toHaveAttribute(
      'href',
      '#how-it-works',
    );
    expect(within(header).getByRole('link', { name: 'Safety' })).toHaveAttribute(
      'href',
      '#safety',
    );
    expect(within(header).getByRole('link', { name: 'Architecture' })).toHaveAttribute(
      'href',
      '#architecture',
    );
    expect(within(header).getByRole('link', { name: 'Results' })).toHaveAttribute(
      'href',
      '#results',
    );

    expect(document.getElementById('problem')).toBeInTheDocument();
    expect(document.getElementById('how-it-works')).toBeInTheDocument();
    expect(document.getElementById('features')).toBeInTheDocument();
    expect(document.getElementById('safety')).toBeInTheDocument();
    expect(document.getElementById('architecture')).toBeInTheDocument();
    expect(document.getElementById('screenshots')).toBeInTheDocument();
    expect(document.getElementById('results')).toBeInTheDocument();
    expect(document.getElementById('stack')).toBeInTheDocument();
    expect(document.getElementById('run')).toBeInTheDocument();

    // 5-step pipeline
    for (const step of ['Detect', 'Investigate', 'Approve', 'Recover', 'Postmortem']) {
      expect(screen.getByRole('heading', { level: 3, name: step })).toBeInTheDocument();
    }

    // Run instructions
    for (const cmd of ['run.bat', 'run.bat demo', 'run.bat full', 'run.bat stop']) {
      expect(screen.getByText(cmd)).toBeInTheDocument();
    }
    expect(screen.getByText(/\.env\.example/i)).toBeInTheDocument();

    // Footer security caveat
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(
      /do not call production-ready before independent security review/i,
    );
  });

  it('toggles theme via useUiStore and updates data-theme on documentElement', async () => {
    const user = userEvent.setup();
    renderLanding();

    const toggleToLight = screen.getByRole('button', { name: /switch to light theme/i });
    await user.click(toggleToLight);

    expect(useUiStore.getState().theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    const toggleToDark = screen.getByRole('button', { name: /switch to dark theme/i });
    await user.click(toggleToDark);

    expect(useUiStore.getState().theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('enforces strictly honest measured results with zero fake testimonials', () => {
    const { container } = renderLanding();

    const results = document.getElementById('results')!;
    expect(results).toHaveTextContent(/22 scenarios/i);
    expect(results).toHaveTextContent(/27\.8%/);
    expect(results).toHaveTextContent(/11\.1%/);
    expect(results).toHaveTextContent(/100\.0%/);
    expect(results).toHaveTextContent(/not live llm accuracy/i);

    expect(results).toHaveTextContent(/unseen_v2/i);
    expect(results).toHaveTextContent(/only 12 scenarios/i);
    expect(results).toHaveTextContent(/commit a053e8f/i);
    expect(results).toHaveTextContent(/offline hash embeddings/i);
    expect(results).toHaveTextContent(/1 of 2 \(50\.0%\)/i);
    expect(results).toHaveTextContent(/weighted_heuristic also scored 100\.0% top-1/i);
    expect(results).toHaveTextContent(/8\.3%/);
    expect(results).toHaveTextContent(/43,323 tokens/i);
    expect(results).toHaveTextContent(/zero fabricated customer quotes or sla numbers/i);

    const text = container.textContent ?? '';
    expect(text).not.toMatch(/trusted by \d+/i);
    expect(text).not.toMatch(/99\.99% sla/i);
    expect(text).not.toMatch(/\btestimonial\b/i);
  });

  it('uses only local /screenshots/ image paths and zero inline scripts or external CDN URLs', async () => {
    const user = userEvent.setup();
    const { container } = renderLanding();

    // Verify zero <script> tags
    expect(container.querySelectorAll('script')).toHaveLength(0);

    // Check all initial rendered images
    const initialImgs = Array.from(container.querySelectorAll('img'));
    expect(initialImgs.length).toBeGreaterThanOrEqual(7);
    const seenSrcs = new Set<string>();
    for (const img of initialImgs) {
      const src = img.getAttribute('src') ?? '';
      expect(src.startsWith('/screenshots/')).toBe(true);
      expect(src).not.toMatch(/^https?:\/\//i);
      seenSrcs.add(src);
    }

    // All 6 real screenshot files should appear in the DOM gallery strip
    expect(seenSrcs).toEqual(
      new Set([
        '/screenshots/incident-detail-dark.png',
        '/screenshots/incident-detail-light.png',
        '/screenshots/approvals-totp-dark.png',
        '/screenshots/approvals-totp-light.png',
        '/screenshots/topology-dark.png',
        '/screenshots/settings-totp-dark.png',
      ]),
    );

    // Switch tab to Approvals and preview Light mode
    await user.click(screen.getByRole('tab', { name: /approvals \(totp\)/i }));
    await user.click(screen.getByRole('button', { name: /^light$/i }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('img')).toHaveAttribute(
      'src',
      '/screenshots/approvals-totp-light.png',
    );

    // Verify no external CDN URLs anywhere in href/src attributes (only GitHub repo URL allowed)
    const elementsWithUrl = Array.from(container.querySelectorAll('[href], [src]'));
    for (const el of elementsWithUrl) {
      const url = el.getAttribute('href') ?? el.getAttribute('src') ?? '';
      if (/^https?:\/\//i.test(url)) {
        expect(url).toBe(GITHUB_REPO_URL);
      }
    }
  });

  it('copies a run.bat command when Copy button is clicked', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    renderLanding();

    await user.click(screen.getByRole('button', { name: /copy command run\.bat demo/i }));
    expect(writeText).toHaveBeenCalledWith('run.bat demo');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('opens and closes the screenshot lightbox modal with Escape', async () => {
    const user = userEvent.setup();
    renderLanding();

    await user.click(screen.getByRole('button', { name: /expand incident detail screenshot/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

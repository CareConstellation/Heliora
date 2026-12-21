import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const PUBLIC_DIR = path.join(ROOT, 'public');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const signature = buf.subarray(0, 8);
  expect(signature).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('PWA manifest and Service Worker caching strategy (#344)', () => {
  it('defines a standalone manifest with valid existing icon files', () => {
    const manifestPath = path.join(PUBLIC_DIR, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.theme_color).toBeTruthy();
    expect(manifest.background_color).toBeTruthy();

    const icons = manifest.icons as Array<{ src: string; sizes: string; purpose?: string }>;
    expect(icons.some((i) => i.purpose === 'any' && i.sizes === '192x192')).toBe(true);
    expect(icons.some((i) => i.purpose === 'any' && i.sizes === '512x512')).toBe(true);
    expect(icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);

    for (const icon of icons) {
      const iconPath = path.join(PUBLIC_DIR, icon.src.replace(/^\//, ''));
      expect(fs.existsSync(iconPath)).toBe(true);
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(readPngDimensions(iconPath)).toEqual({ width: w, height: h });
    }
  });

  it('provides cache-first static caching and stale-while-revalidate API caching in service-worker.js and sw.js shim', () => {
    const swCanonical = fs.readFileSync(path.join(PUBLIC_DIR, 'service-worker.js'), 'utf8');
    const swShim = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');

    expect(swShim).toContain("importScripts('/service-worker.js')");
    expect(swCanonical).toContain('STATIC_CACHE');
    expect(swCanonical).toContain('API_CACHE');
    expect(swCanonical).toContain('isCacheableApiGet');
    expect(swCanonical).toContain('isCacheableResponse');
    expect(swCanonical).toContain('no-store|private');
    expect(swCanonical).toContain("event.tag !== 'heliora-clinical-outbox'");
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bundled = new URL('../dashboard/', import.meta.url);
export const dashboardUrl = existsSync(new URL('package.json', bundled))
  ? bundled : new URL('../../../../dashboard/', import.meta.url);

export function dashboardStatus() {
  const path = fileURLToPath(dashboardUrl);
  try {
    const { dependencies } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    const missing = Object.entries(dependencies).filter(([name, version]) => {
      try {
        const manifest = join(path, 'node_modules', name, 'package.json');
        return JSON.parse(readFileSync(manifest, 'utf8')).version !== version;
      } catch {
        return true;
      }
    }).map(([name]) => name);
    for (const file of ['vue/dist/vue.global.prod.js', 'pdfjs-dist/legacy/build/pdf.mjs',
      'gcoord/dist/gcoord.global.prod.js', 'esbuild/lib/main.js', 'pdfkit/js/pdfkit.js',
      'leaflet.markercluster/dist/leaflet.markercluster.js', 'prosemirror-view/dist/index.js',
      '@fontsource-variable/mona-sans/files/mona-sans-latin-wght-normal.woff2',
      '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2']) {
      if (!existsSync(join(path, 'node_modules', file))) missing.push(file);
    }
    // A copied node_modules tree may contain binaries for the previous OS or CPU.
    if (['darwin','win32'].includes(process.platform) && ['arm64','x64'].includes(process.arch)) {
      const target = process.platform + '-' + process.arch;
      const native = ['@esbuild/' + target, '@napi-rs/canvas-' + target + (process.platform === 'win32' ? '-msvc' : '')];
      for (const name of native) {
        if (!existsSync(join(path, 'node_modules', name, 'package.json'))) missing.push(name);
      }
    }
    return { path, status: missing.length ? 'needs_install' : 'ready', missing };
  } catch {
    return { path, status: 'unavailable', message: '看板目录缺失或清单损坏，请重新解压完整发布包' };
  }
}

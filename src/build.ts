import { build } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
// The same dashboard also works as a single, offline HTML evidence viewer.
await build({
  root: 'web',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    assetsInlineLimit: 1_000_000,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const html = readFileSync('dist/index.html', 'utf8')
  .replace(
    /<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/g,
    (_, name) => '<style>' + readFileSync('dist/' + name, 'utf8') + '</style>',
  )
  .replace(
    /<script type="module"[^>]*src="\/([^"]+)"[^>]*><\/script>/g,
    (_, name) =>
      '<script type="module">' +
      readFileSync('dist/' + name, 'utf8').replaceAll('</script', '<\\/script') +
      '</script>',
  );
if (html.includes('src="/assets/') || html.includes('href="/assets/'))
  throw new Error('External build assets remain');
const notices = readFileSync('THIRD_PARTY.txt', 'utf8').replaceAll('--', '—');
writeFileSync('dist/index.html', html + '\n<!--\n' + notices + '\n-->');

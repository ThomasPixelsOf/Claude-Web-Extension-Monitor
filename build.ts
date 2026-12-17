// Compilation de l'extension : src/*.ts -> dist/chromium et dist/firefox (+ un zip par navigateur).
//   chromium : Chrome, Edge, Brave, Opera, Vivaldi (arriere-plan = service worker)
//   firefox  : arriere-plan = script d'evenements + identifiant d'extension
// Lancement : bun run build
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const ENTRIES = ['bg', 'content', 'hook', 'popup', 'print'];

const base = {
  manifest_version: 3,
  name: 'Usage Monitor for Claude',
  version: pkg.version,
  description: "Measures your own claude.ai usage (per account, never any text): activity, models, estimated tokens and usage rate. Unofficial, not affiliated with Anthropic.",
  permissions: ['storage', 'unlimitedStorage', 'alarms', 'webRequest', 'activeTab', 'scripting'],      // activeTab + scripting : onglet Exporter, page lue seulement quand tu ouvres le popup dessus
  host_permissions: ['https://claude.ai/*'],
  optional_host_permissions: ['http://*/*', 'https://*/*'],      // l'adresse du tableau de bord saisie dans Reglages : acces demande a l'utilisateur
  content_scripts: [
    { matches: ['https://claude.ai/*'], js: ['hook.js'], run_at: 'document_start', world: 'MAIN' },
    { matches: ['https://claude.ai/*'], js: ['content.js'], run_at: 'document_start' },
  ],
  action: { default_popup: 'popup.html', default_title: 'Usage Monitor for Claude', default_icon: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' } },
  icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
  content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'" },      // pages de l'extension : seul son propre code s'execute (aucun script injecte ni externe)
};
const targets: Record<string, object> = {
  chromium: { ...base, background: { service_worker: 'bg.js' } },
  firefox: { ...base, background: { scripts: ['bg.js'] }, browser_specific_settings: { gecko: { id: 'claude-web-extension-monitor@extension', strict_min_version: '128.0' } } },
};

rmSync('dist', { recursive: true, force: true });
const out = await Bun.build({ entrypoints: ENTRIES.map(e => `src/${e}.ts`), outdir: 'dist/.js', target: 'browser', format: 'iife', minify: false });
if (!out.success) { for (const l of out.logs) console.error(l); process.exit(1); }

for (const [name, manifest] of Object.entries(targets)) {
  const dir = join('dist', name);
  mkdirSync(dir, { recursive: true });
  cpSync('public', dir, { recursive: true });
  for (const e of ENTRIES) cpSync(`dist/.js/${e}.js`, join(dir, `${e}.js`));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const zip = Bun.spawnSync(process.platform === 'win32'
    ? ['powershell', '-NoProfile', '-Command', `Compress-Archive -Path '${dir}\\*' -DestinationPath 'dist\\claude-web-monitor-${name}.zip' -Force`]
    : ['sh', '-c', `cd '${dir}' && zip -qr '../claude-web-monitor-${name}.zip' .`]);
  if (zip.exitCode !== 0) { console.error(zip.stderr.toString()); process.exit(1); }
  console.log(`${name} : ${dir} + dist/claude-web-monitor-${name}.zip`);
}
rmSync('dist/.js', { recursive: true, force: true });

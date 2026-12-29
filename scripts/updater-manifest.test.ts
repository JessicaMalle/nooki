import { expect, it } from 'vitest';
import { manifest } from './updater-manifest.mjs';

const files = [
  'Nooki_1.2.3_aarch64.app.tar.gz', 'Nooki_1.2.3_x64_en-US.msi', 'Nooki_1.2.3_x64-setup.exe',
  'Nooki_1.2.3_amd64.AppImage', 'Nooki_1.2.3_amd64.deb', 'Nooki-1.2.3-1.x86_64.rpm',
].flatMap((name) => [name, name + '.sig']).concat('Nooki_1.2.3_aarch64.dmg');
const build = (assets: string[]) => manifest('1.2.3', 'org/app', 'notes', assets, (name: string) => name);

it('assembles all updater variants with public links to the correct tag', () => {
  const { platforms } = build(files);
  expect(Object.keys(platforms)).toHaveLength(9);
  expect(platforms['darwin-aarch64'].url).toBe('https://github.com/org/app/releases/download/v1.2.3/Nooki_1.2.3_aarch64.app.tar.gz');
  expect(platforms['windows-x86_64'].signature).toBe('Nooki_1.2.3_x64_en-US.msi.sig');
});
it('refuses partial releases and missing signatures', () => {
  for (const missing of files) expect(() => build(files.filter((file) => file !== missing))).toThrow();
});

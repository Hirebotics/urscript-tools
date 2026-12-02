import 'jest';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { BundlerService } from '../BundlerService';

describe('BundlerService', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bundler-'));

    ['global', 'cb3', 'ur3', 'ur5'].forEach((name) => {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, `${name}.script`), `${name}_var = 1\n`);
    });

    // 2026-01-02 15:04:05 local time, a Friday
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(new Date(2026, 0, 2, 15, 4, 5).getTime());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  const scriptsIn = (file: string): Array<string> =>
    readFileSync(file)
      .toString()
      .split('\n')
      .filter((line) => line.startsWith('# Scripts from file '))
      .map((line) => line.replace('# Scripts from file ', '').trim());

  test('bundleAll writes one bundle per variation, with its own scripts then the global ones', async () => {
    const service = new BundlerService({
      sources: {
        global: { scripts: { include: [`${root}/global/*.script`] } },
        dimensions: {
          robot: {
            ur3: { scripts: { include: [`${root}/{ur3,cb3}/*.script`] } },
            ur5: { scripts: { include: [`${root}/ur5/*.script`] } },
          },
        },
      },
      options: { outputDir: `${root}/out` },
    });

    const bundles = await service.bundleAll();

    expect(Object.keys(bundles).sort()).toEqual(['ur3', 'ur5']);

    // The default options merge with the ones passed in, so the default file name survives.
    expect(bundles.ur3.file).toEqual(`${root}/out/ur3/default.script`);
    expect(bundles.ur5.file).toEqual(`${root}/out/ur5/default.script`);

    // Each variation starts from its own copy of the source, so ur3's scripts stay out of ur5.
    expect(scriptsIn(bundles.ur3.file!)).toEqual([
      `${root}/cb3/cb3.script`,
      `${root}/ur3/ur3.script`,
      `${root}/global/global.script`,
    ]);
    expect(scriptsIn(bundles.ur5.file!)).toEqual([
      `${root}/ur5/ur5.script`,
      `${root}/global/global.script`,
    ]);
  });

  test('bundleAll heads each bundle with the time it was generated', async () => {
    const service = new BundlerService({
      sources: {
        global: { scripts: { include: [`${root}/global/*.script`] } },
      },
      options: { outputDir: `${root}/out`, bundleKey: 'main' },
    });

    const bundles = await service.bundleAll();
    const lines = readFileSync(bundles.main.file!).toString().split('\n');

    expect(lines.slice(0, 2)).toEqual([
      '# Generated Friday, January 2nd 2026, 3:04:05 pm',
      '# main',
    ]);
  });
});

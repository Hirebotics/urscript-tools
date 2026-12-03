import 'jest';

import { TestExecutionService } from '../TestExecutionService';
import { ITestRunner } from '../types';

jest.mock('../../bundler/BundlerService', () => ({
  BundlerService: jest.fn().mockImplementation(() => ({
    bundleAll: jest.fn().mockResolvedValue({}),
  })),
}));

jest.mock('../../util/BundleUtils', () => ({
  getFilesFromPatterns: () => ['motion.test.script'],
  getFilePaths: jest.fn(),
}));

describe('TestExecutionService', () => {
  afterEach(() => jest.restoreAllMocks());

  test('execute stops the runner before it reports a failed test', async () => {
    jest
      .spyOn(TestExecutionService.prototype as any, 'createTests')
      .mockResolvedValue([
        { file: 'motion.test.script', code: '', group: 'motion' },
      ]);

    let stopped = false;
    const runner: ITestRunner = {
      run: jest.fn().mockRejectedValue('execution timed out - 10000ms'),
      // Stopping the controller takes a turn of the event loop, as `docker stop` does.
      stop: jest.fn(
        () =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              stopped = true;
              resolve();
            }, 0)
          )
      ),
    };

    const service = new TestExecutionService({
      runner,
      test: { pattern: '**/*.test.script' },
      mocks: { include: [], exclude: [] },
      bundlerConfig: {} as any,
      environment: { server: { host: 'localhost', port: 24493 } },
      results: { writer: { writeResults: jest.fn() } },
    });

    // The CLI exits as soon as execute() rejects, so the controller must be stopped by then.
    await expect(service.execute()).rejects.toBe(
      'execution timed out - 10000ms'
    );
    expect(stopped).toBe(true);
  });
});

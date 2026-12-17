/**********************************************************************
 * Copyright (c) 2026 Red Hat, Inc.
 *
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 ***********************************************************************/

/* eslint-disable header/header */

import { StatsFs } from 'fs';

import { StorageHelper } from '../src/storage-helper';

// a statfs result of a filesystem with 4096-byte blocks; `bfree` is the
// number of free blocks including reserved ones, `bavail` excludes them
const statsFsFixture = (blocks: number, bfree: number, bavail: number): StatsFs => ({
  type: 0,
  bsize: 4096,
  blocks,
  bfree,
  bavail,
  files: 1000000,
  ffree: 500000,
});

describe('Test Storage Helper', () => {
  test('Compute storage information from statfs data', async () => {
    const statFs = jest.fn().mockResolvedValue({
      bsize: 4096,
      blocks: 2621440,
      bfree: 2097152,
      bavail: 2097152,
    });
    const helper = new StorageHelper(statFs);

    const info = await helper.getStorageInfo('/projects');

    expect(statFs).toHaveBeenCalledWith('/projects');
    expect(info).toEqual({ total: 10737418240, used: 2147483648, available: 8589934592 });
  });

  test('Return undefined when statfs fails', async () => {
    const statFs = jest.fn().mockRejectedValue(new Error('ENOENT: no such file or directory'));
    const helper = new StorageHelper(statFs);

    expect(await helper.getStorageInfo('/projects')).toBeUndefined();
  });

  test('Return undefined when the filesystem reports no blocks', async () => {
    const statFs = jest.fn().mockResolvedValue({ bsize: 4096, blocks: 0, bfree: 0, bavail: 0 });
    const helper = new StorageHelper(statFs);

    expect(await helper.getStorageInfo('/projects')).toBeUndefined();
  });

  test('Default statfs implementation reads the local filesystem', async () => {
    const helper = new StorageHelper();

    const info = await helper.getStorageInfo(__dirname);

    expect(info).toBeDefined();
    expect(info!.total).toBeGreaterThan(0);
    expect(info!.used + info!.available).toBeLessThanOrEqual(info!.total);
  });

  test('Do not stack reads while one is pending', async () => {
    // e.g. statfs on an unresponsive mount: the read does not settle
    let resolveStatFs!: (stats: StatsFs) => void;
    const statFs = jest.fn().mockImplementation(() => new Promise<StatsFs>(resolve => {
      resolveStatFs = resolve;
    }));
    const helper = new StorageHelper(statFs);

    const first = helper.getStorageInfo('/projects');
    const second = helper.getStorageInfo('/projects');
    // the second call reuses the pending read instead of starting a new one
    expect(statFs).toHaveBeenCalledTimes(1);

    resolveStatFs(statsFsFixture(2621440, 2097152, 2097152));
    const [firstInfo, secondInfo] = await Promise.all([first, second]);
    expect(firstInfo).toEqual({ total: 10737418240, used: 2147483648, available: 8589934592 });
    expect(secondInfo).toEqual(firstInfo);

    // once the read has settled, a new read can start again
    const third = helper.getStorageInfo('/projects');
    expect(statFs).toHaveBeenCalledTimes(2);
    resolveStatFs(statsFsFixture(1310720, 1048576, 1048576));
    expect(await third).toEqual({ total: 5368709120, used: 1073741824, available: 4294967296 });
  });

  test('A pending read is never reused for a different path', async () => {
    // one resolver per statfs call, in call order
    const resolvers: Array<(stats: StatsFs) => void> = [];
    const statFs = jest.fn().mockImplementation(() => new Promise<StatsFs>(resolve => {
      resolvers.push(resolve);
    }));
    const helper = new StorageHelper(statFs);

    const first = helper.getStorageInfo('/projects');
    const other = helper.getStorageInfo('/other');
    // a different path gets its own read instead of the pending result
    expect(statFs).toHaveBeenCalledTimes(2);

    resolvers[1](statsFsFixture(1310720, 1048576, 1048576));
    expect(await other).toEqual({ total: 5368709120, used: 1073741824, available: 4294967296 });
    resolvers[0](statsFsFixture(2621440, 2097152, 2097152));
    expect(await first).toEqual({ total: 10737418240, used: 2147483648, available: 8589934592 });
  });
});

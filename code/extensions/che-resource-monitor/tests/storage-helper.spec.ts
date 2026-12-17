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

import { StorageHelper } from '../src/storage-helper';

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
});

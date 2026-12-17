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

import * as fs from 'fs';
import { injectable, unmanaged } from 'inversify';

import { StorageInfo } from './objects';

export type StatFsFunction = (path: string) => Promise<fs.StatsFs>;

@injectable()
export class StorageHelper {
  private readonly statFs: StatFsFunction;

  // the read that is currently in flight, if any; statfs on an
  // unresponsive mount may never settle, so reads are not stacked: while
  // one is pending, new calls for the same path reuse it instead of
  // starting another statfs on every polling tick
  private pendingRead?: { fsPath: string; promise: Promise<StorageInfo | undefined> };

  // the statfs implementation is a constructor parameter so tests can
  // inject a fake instead of spying on the Node built-in module
  constructor(@unmanaged() statFs: StatFsFunction = path => fs.promises.statfs(path)) {
    this.statFs = statFs;
  }

  /**
   * Returns the storage usage of the given path, or `undefined` when the
   * path does not exist or its usage cannot be read (e.g. statfs is not
   * supported); in that case the storage is just not displayed.
   *
   * Reads are not stacked: while a read for the given path is still
   * pending, the same pending promise is returned instead of starting a
   * new one.
   */
  getStorageInfo(fsPath: string): Promise<StorageInfo | undefined> {
    if (this.pendingRead?.fsPath !== fsPath) {
      this.pendingRead = {
        fsPath,
        promise: this.readStorageInfo(fsPath).finally(() => {
          if (this.pendingRead?.fsPath === fsPath) {
            this.pendingRead = undefined;
          }
        }),
      };
    }
    return this.pendingRead.promise;
  }

  private async readStorageInfo(fsPath: string): Promise<StorageInfo | undefined> {
    try {
      const stats = await this.statFs(fsPath);
      return this.computeStorageInfo(stats);
    } catch {
      return undefined;
    }
  }

  computeStorageInfo(stats: fs.StatsFs): StorageInfo | undefined {
    const total = stats.blocks * stats.bsize;
    // like `df`: the used space excludes the reserved blocks counted in `bfree`
    const used = (stats.blocks - stats.bfree) * stats.bsize;
    const available = stats.bavail * stats.bsize;

    if (total <= 0 || used < 0) {
      return undefined;
    }
    return { total, used, available };
  }
}

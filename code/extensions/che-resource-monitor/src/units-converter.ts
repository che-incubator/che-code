/**********************************************************************
 * Copyright (c) 2022 Red Hat, Inc.
 *
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 ***********************************************************************/

/* eslint-disable header/header */

import { Units } from './constants';

export function convertToBytes(unit: string | undefined): number {
  if (!unit) {
    return 0;
  }
  if (unit.substring(unit.length - 2).toUpperCase() === 'MI') {
    return fromMebibytes(parseInt(unit.substring(0, unit.length - 2)));
  } else if (unit.substring(unit.length - 2).toUpperCase() === 'KI') {
    return fromKibibytes(parseInt(unit.substring(0, unit.length - 2)));
  } else if (unit.substring(unit.length - 2).toUpperCase() === 'GI') {
    return fromGibibytes(parseInt(unit.substring(0, unit.length - 2)));
  } else if (unit.substring(unit.length - 1).toUpperCase() === 'M') {
    return fromMegabytes(parseInt(unit.substring(0, unit.length - 1)));
  } else if (unit.substring(unit.length - 1).toUpperCase() === 'K') {
    return fromKilobytes(parseInt(unit.substring(0, unit.length - 1)));
  } else if (unit.substring(unit.length - 1).toUpperCase() === 'G') {
    return fromGigabytes(parseInt(unit.substring(0, unit.length - 1)));
  } else {
    return parseInt(unit);
  }
}

export function fromKilobytes(unit: number): number {
  return unit * Units.K;
}

export function fromMegabytes(unit: number): number {
  return unit * Units.M;
}

export function fromGigabytes(unit: number): number {
  return unit * Units.G;
}

export function fromMebibytes(unit: number): number {
  return unit * Units.MI;
}

export function fromGibibytes(unit: number): number {
  return unit * Units.GI;
}

export function fromKibibytes(unit: number): number {
  return unit * Units.KI;
}

export function convertToMilliCPU(unit: string | undefined): number {
  if (!unit) {
    return 0;
  }

  if (unit.substring(unit.length - 1).toUpperCase() === 'M') {
    return parseInt(unit.substring(0, unit.length - 1));
  } else if (unit.substring(unit.length - 1).toUpperCase() === 'N') {
    const value = parseInt(unit.substring(0, unit.length - 1));
    // convert nanoCPU to miliCPU
    return Math.round(value / 1000 / 1000);
  } else {
    return parseInt(unit) * 1000;
  }
}

/**
 * Formats a bytes amount as `value UNIT`, using GB (two decimals) for values
 * above 1 GB and MB (rounded) otherwise.
 */
function formatBytes(bytes: number): string {
  const useGigabytes = bytes > Units.G;
  const unit = useGigabytes ? Units.G : Units.M;
  const unitId = useGigabytes ? 'GB' : 'MB';
  const value = useGigabytes ? (bytes / unit).toFixed(2) : String(Math.floor(bytes / unit));
  return `${value} ${unitId}`;
}

/**
 * Formats a `used/total` bytes ratio as `used/total UNIT pct%`, with the
 * same GB (two decimals) / MB (rounded) convention as the memory display.
 * When no limit is set (`total` is 0, e.g. a pod without memory limits),
 * formats the used value on its own and marks the limit as not set.
 */
export function formatUsedOverTotal(used: number, total: number): string {
  if (total <= 0) {
    return `${formatBytes(used)} (no limit)`;
  }
  const useGigabytes = total > Units.G;
  const unit = useGigabytes ? Units.G : Units.M;
  const unitId = useGigabytes ? 'GB' : 'MB';
  const usedValue = useGigabytes ? (used / unit).toFixed(2) : String(Math.floor(used / unit));
  const totalValue = useGigabytes ? (total / unit).toFixed(2) : String(Math.floor(total / unit));
  const percent = Math.floor((used / total) * 100);
  return `${usedValue}/${totalValue} ${unitId} ${percent}%`;
}

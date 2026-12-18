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

import * as vscode from 'vscode';

import { Container, MetricContainer, Metrics, StorageInfo } from './objects';
import { DEFAULT_PROJECTS_ROOT, SHOW_RESOURCES_INFORMATION_COMMAND, SHOW_WARNING_MESSAGE_COMMAND, Units } from './constants';
import { convertToBytes, convertToMilliCPU, formatUsedOverTotal } from './units-converter';
import { inject, injectable } from 'inversify';

import { K8sHelper } from './k8s-helper';
import { StorageHelper } from './storage-helper';

@injectable()
export class ResourceMonitor {
  @inject(K8sHelper)
  private k8sHelper!: K8sHelper;

  @inject(StorageHelper)
  private storageHelper!: StorageHelper;

  private METRICS_SERVER_ENDPOINT = '/apis/metrics.k8s.io/v1beta1';

  private DEFAULT_TOOLTIP = 'Workspace resources';
  private MONITOR_BANNED = '$(error) Resources';
  private MONITOR_WAIT_METRICS = '$(pulse) Waiting metrics...';

  private MISSING_POD_NAME = "Failure to get workspace metrics. Workspace pod name is not configured.";
  private MISSING_POD_NAME_WARNING = "Failure to get workspace metrics. Developer workspace pod name should be configured by setting DEVWORKSPACE_POD_NAME environment variable.";

  private warningMessage = '';

  private statusBarItem: vscode.StatusBarItem;
  private containers: Container[] = [];
  private storageInfo?: StorageInfo;

  // whether a storage update is currently in flight; statfs on an
  // unresponsive mount may never settle, so a new update is not started
  // while one is pending, and polling ticks do not stack storage reads
  private storageUpdatePending = false;

  // whether the last metrics poll succeeded; a storage read settling
  // after a failed poll must not replace the waiting or error
  // presentation with resource values
  private metricsReady = false;

  private namespace!: string;
  private podName!: string;
  private projectsRoot!: string;

  constructor() {
    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  }

  async start(context: vscode.ExtensionContext, namespace: string, podName: string): Promise<void> {
    context.subscriptions.push(
      vscode.commands.registerCommand(SHOW_RESOURCES_INFORMATION_COMMAND, () => this.showDetailedInfo()),
      vscode.commands.registerCommand(SHOW_WARNING_MESSAGE_COMMAND, () => this.showWarningMessage())
    );

    this.namespace = namespace;
    this.podName = podName;
    this.projectsRoot = process.env.PROJECTS_ROOT || DEFAULT_PROJECTS_ROOT;
    
    if (!podName) {
      this.displayWithError(this.MISSING_POD_NAME, this.MISSING_POD_NAME_WARNING);
      return;
    }

    // await: a floating promise here would surface errors (e.g. a failing
    // metrics-server check) as unhandled rejections
    await this.show();

    // register the polling timer for disposal, so it does not outlive the
    // extension (and does not keep test workers alive)
    const metricsTimer = setInterval(() => this.getMetrics(), 5000);
    context.subscriptions.push({ dispose: () => clearInterval(metricsTimer) });
  }

  async show(): Promise<void> {
    await this.updateContainers();
    await this.requestMetricsServer();

    this.statusBarItem.text = this.MONITOR_WAIT_METRICS;
    this.statusBarItem.tooltip = 'Loading...';
    this.statusBarItem.show();
  }

  async displayWithError(tooltip: string, warning: string) {
    this.statusBarItem.text = this.MONITOR_BANNED;
    this.statusBarItem.tooltip = tooltip;
    this.statusBarItem.command = SHOW_WARNING_MESSAGE_COMMAND;
    this.statusBarItem.show();
    
    this.warningMessage = warning;
  }

  async updateContainers(): Promise<void> {
    try {
      const body = await this.k8sHelper
        .getCoreApi()
        .listNamespacedPod({namespace: this.namespace});
      for (const item of body.items) {
        if (item.metadata?.name === this.podName) {
          item.spec?.containers.forEach(element => {
            this.containers.push({
              name: element.name,
              cpuLimit: convertToMilliCPU(element.resources?.limits?.cpu),
              memoryLimit: convertToBytes(element.resources?.limits?.memory),
            });
          });

          return;
        }
      }

      throw new Error(`Pod ${this.podName} is not found.`);
    } catch (e) {
      const msg = 'Failure to get workspace pod. ' + e.message;
      this.displayWithError('Failure to get workspace pod', msg);
      throw new Error(msg);
    }
  }

  async requestMetricsServer(): Promise<void> {
    const result = await this.k8sHelper.sendRawQuery(this.METRICS_SERVER_ENDPOINT, { url: this.METRICS_SERVER_ENDPOINT });
    if (result.statusCode !== 200) {
      this.displayWithError('Metrics Server is not enabled', 'Resource monitor won\'t be displayed. Metrics Server is not enabled on the cluster.');
      throw new Error(`Cannot connect to Metrics Server. Status code: ${result.statusCode}. Error: ${result.data}`);
    }
  }

  async getMetrics(): Promise<Container[]> {
    const requestURL = `${this.METRICS_SERVER_ENDPOINT}/namespaces/${this.namespace}/pods/${this.podName}`;
    const response = await this.k8sHelper.sendRawQuery(requestURL, { url: this.METRICS_SERVER_ENDPOINT });

    if (response.statusCode !== 200) {
      this.metricsReady = false;
      // wait when workspace pod's metrics will be available
      if (response.statusCode === 404) {
        this.statusBarItem.text = this.MONITOR_WAIT_METRICS;
      } else {
        this.statusBarItem.text = this.MONITOR_BANNED;
        this.warningMessage = `Resource monitor won't be displayed. Cannot read metrics: ${response.data}.`;
        this.statusBarItem.command = SHOW_WARNING_MESSAGE_COMMAND;
      }
      return this.containers;
    }

    this.metricsReady = true;

    this.statusBarItem.command = SHOW_RESOURCES_INFORMATION_COMMAND;
    const metrics: Metrics = JSON.parse(response.data);
    metrics.containers.forEach(element => {
      this.setUsedResources(element);
    });

    // the storage read must never block the status bar refresh (a statfs
    // on an unresponsive mount may never settle): the status bar is
    // updated right away from the latest CPU and memory values, and the
    // disk segment refreshes when the read settles; updateStorageInfo
    // skips new reads while one is still pending, so ticks do not stack
    void this.updateStorageInfo();
    this.updateStatusBar();
    return this.containers;
  }

  async updateStorageInfo(): Promise<void> {
    // do not start another update while one is pending; later polls retry
    // once the guard is released
    if (this.storageUpdatePending) {
      return;
    }
    this.storageUpdatePending = true;
    try {
      // undefined just means the storage is not displayed
      this.storageInfo = await this.storageHelper.getStorageInfo(this.projectsRoot);
      // re-render so the disk segment reflects the fresh value without
      // waiting for the next polling tick; when a later poll failed, keep
      // its waiting or error presentation until metrics recover — the
      // stored value is picked up by the next successful poll
      if (this.metricsReady) {
        this.updateStatusBar();
      }
    } finally {
      this.storageUpdatePending = false;
    }
  }

  setUsedResources(element: MetricContainer): void {
    this.containers.map(container => {
      if (container.name === element.name) {
        container.cpuUsed = convertToMilliCPU(element.usage.cpu);
        container.memoryUsed = convertToBytes(element.usage.memory);
        return;
      }
    });
  }

  updateStatusBar(): void {
    let memTotal = 0;
    let memUsed = 0;
    let cpuUsed = 0;

    let warning = false;
    let tooltip = this.DEFAULT_TOOLTIP;

    this.containers.forEach(element => {
      if (element.memoryLimit) {
        memTotal += element.memoryLimit;
      }

      if (element.memoryUsed) {
        memUsed += element.memoryUsed;
      }

      if (element.cpuUsed) {
        cpuUsed += element.cpuUsed;
      }

      // highlight the statusbar item if a container uses more than 90% of memory
      if (element.memoryLimit && element.memoryUsed && element.memoryUsed / element.memoryLimit > 0.9) {
        tooltip = `${element.name} container is using more than 90% of the available memory`;
        warning = true;
      }
    });

    // highlight the statusbar item if the projects storage is more than 90% full
    if (this.storageInfo && !warning && this.storageInfo.total > 0 && this.storageInfo.used / this.storageInfo.total > 0.9) {
      tooltip = `The '${this.projectsRoot}' storage is using more than 90% of the available disk space`;
      warning = true;
    }

    this.statusBarItem.text = this.buildStatusBarMessage(memUsed, memTotal, cpuUsed, this.storageInfo);
    
    if (warning) {
      this.statusBarItem.color = new vscode.ThemeColor('statusBarItem.warningForeground');
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.statusBarItem.color = undefined;
      this.statusBarItem.backgroundColor = undefined;
    }
        
    this.statusBarItem.tooltip = tooltip;
  }

  buildStatusBarMessage(memoryUsed: number, memoryLimit: number, cpuUsed: number | undefined, storageInfo?: StorageInfo): string {
    let message = `$(ellipsis) Mem: ${formatUsedOverTotal(memoryUsed, memoryLimit)}`;
    if (cpuUsed) {
      message = `${message} $(pulse) CPU: ${cpuUsed} m`;
    }
    if (storageInfo) {
      message = `${message} $(database) Disk: ${formatUsedOverTotal(storageInfo.used, storageInfo.total)}`;
    }
    return message;
  }

  showDetailedInfo(): void {
    const items: vscode.QuickPickItem[] = [];
    this.containers.forEach(element => {
      const memUsed = element.memoryUsed ? Math.floor(element.memoryUsed / Units.M) : '';
      const memLimited = element.memoryLimit ? Math.floor(element.memoryLimit / Units.M) : '';
      const cpuUsed = element.cpuUsed;
      const cpuLimited = element.cpuLimit ? `${element.cpuLimit}m` : 'not set';

      items.push(<vscode.QuickPickItem>{
        label: element.name,
        detail: `Mem (MB): ${memUsed} (Used) / ${memLimited} (Limited) | CPU : ${cpuUsed}m (Used) / ${cpuLimited} (Limited)`,
      });
    });

    if (this.storageInfo) {
      const diskUsed = (this.storageInfo.used / Units.G).toFixed(1);
      const diskAvailable = (this.storageInfo.available / Units.G).toFixed(1);
      items.push(<vscode.QuickPickItem>{
        label: this.projectsRoot,
        detail: `Disk (GB): ${diskUsed} (Used) / ${diskAvailable} (Available)`,
      });
    }

    vscode.window.showQuickPick(items, {});
  }

  showWarningMessage(): void {
    vscode.window.showWarningMessage(this.warningMessage);
  }
}

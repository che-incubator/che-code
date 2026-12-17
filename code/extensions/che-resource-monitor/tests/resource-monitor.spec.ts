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
/* eslint-disable @typescript-eslint/no-non-null-assertion */
/* eslint-disable @typescript-eslint/no-explicit-any */

// Mock @kubernetes/client-node to avoid ESM issues in Jest
jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: jest.fn(),
  CoreV1Api: jest.fn(),
  AppsV1Api: jest.fn(),
  RbacAuthorizationV1Api: jest.fn(),
  CustomObjectsApi: jest.fn(),
}));

import 'reflect-metadata';

import * as fs from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';

import { SHOW_WARNING_MESSAGE_COMMAND } from '../src/constants';

import { Container } from 'inversify';
import { K8sHelper, K8SRawResponse } from '../src/k8s-helper';
import { StorageInfo } from '../src/objects';
import { ResourceMonitor } from '../src/resource-monitor';
import { StorageHelper } from '../src/storage-helper';

// import { ResMon } from '../src/resource-monitor-plugin';

describe('Test Resource Monitor Plugin', () => {
  let container: Container;
  const sendRawQueryMethod = jest.fn();
  const getStorageInfoMethod = jest.fn();
  const createStatusBar = jest.fn();
  process.env.HOSTNAME = 'workspace';
  process.env.PROJECTS_ROOT = '/projects';

  const namespace = 'che-namespace';

  const uri: vscode.Uri = {
    authority: '',
    fragment: '',
    fsPath: '',
    path: '',
    query: '',
    scheme: '',
    toJSON: jest.fn(),
    toString: jest.fn(),
    with: jest.fn(),
  };
  const context: vscode.ExtensionContext = {
    environmentVariableCollection: {
      persistent: false,
      append: jest.fn(),
      clear: jest.fn(),
      delete: jest.fn(),
      forEach: jest.fn(),
      get: jest.fn(),
      prepend: jest.fn(),
      replace: jest.fn(),
      getScoped: jest.fn(),
      description: undefined,
      [Symbol.iterator]: jest.fn(),
    },
    secrets: {
      keys: jest.fn(),
      get: jest.fn(),
      delete: jest.fn(),
      store: jest.fn(),
      onDidChange: jest.fn(),
    },
    extensionPath: '',
    extensionUri: uri,
    logUri: uri,
    storageUri: uri,
    globalStorageUri: uri,
    globalState: {
      keys: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
      setKeysForSync: jest.fn(),
    },
    globalStoragePath: '',
    logPath: '',
    storagePath: '',
    subscriptions: [],
    workspaceState: {
      keys: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
    },
    asAbsolutePath: jest.fn(),
    extensionMode: 3,
    extension: {
      id: '',
      extensionUri: uri,
      extensionPath: '',
      isActive: true,
      packageJSON: {},
      extensionKind: 2,
      exports: {},
      activate: jest.fn(),
    },
    languageModelAccessInformation: {
      onDidChange: jest.fn(),
      canSendRequest: jest.fn(),
    } as any,
  };

const statusBarItem: vscode.StatusBarItem = {
    id: '',
    name: '',
    backgroundColor: undefined,
    accessibilityInformation: undefined,
    alignment: 1,
    color: '',
    text: '',
    tooltip: '',
    command: '',
    priority: 0,
    dispose: jest.fn(),
    hide: jest.fn(),
    show: jest.fn(),
  };

  let coreApiMock;
  const mockListNamespacedPodMethod = jest.fn();

  // getMetrics() does not await the storage read (a slow read must not
  // block the status bar refresh); let the pending read settle before
  // asserting on the status bar text
  const settleStorageRead = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

  afterAll(() => {
    // dispose what start() registered (e.g. the metrics polling timer),
    // so no live timer keeps the jest worker from exiting; the mocked
    // registerCommand pushes undefined entries, hence the filter
    context.subscriptions.filter(Boolean).forEach(disposable => disposable.dispose());
  });

  beforeEach(() => {
    container = new Container();
    jest.restoreAllMocks();
    jest.resetAllMocks();

    coreApiMock = {
      listNamespacedPod: mockListNamespacedPodMethod,
    };
    const getCoreApiMethod = jest.fn();
    const k8sHelper = {
      getCoreApi: getCoreApiMethod,
      sendRawQuery: sendRawQueryMethod,
    } as any;
    getCoreApiMethod.mockReturnValue(coreApiMock);

    const storageHelper = {
      getStorageInfo: getStorageInfoMethod,
    } as any;
    // default: 100 GB total, 25 GB used, 75 GB available
    getStorageInfoMethod.mockResolvedValue({ total: 100 * 1000 * 1000 * 1000, used: 25 * 1000 * 1000 * 1000, available: 75 * 1000 * 1000 * 1000 });

    container.bind(ResourceMonitor).toSelf().inSingletonScope();
    container.bind(K8sHelper).toConstantValue(k8sHelper);
    container.bind(StorageHelper).toConstantValue(storageHelper);

    // Prepare StatusBarItem
    vscode.window.createStatusBarItem = createStatusBar;
    createStatusBar.mockReturnValue(statusBarItem);
    // reset the shared mock so tests do not depend on each other
    statusBarItem.text = '';
    statusBarItem.tooltip = '';
    statusBarItem.color = undefined;
    statusBarItem.backgroundColor = undefined;
  });

  describe('show', () => {
    test('Read Pod and Metrics information', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const resMonitor = container.get(ResourceMonitor);
      const podName = 'workspace';
      const requestMetricServer: K8SRawResponse = {
        data: '',
        error: '',
        statusCode: 200,
      };
      sendRawQueryMethod.mockReturnValue(requestMetricServer);
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });

      await resMonitor.start(context, namespace, podName);

      expect(sendRawQueryMethod).toBeCalled();
    });
  });

  describe('updateContainers', () => {
    test('Read Pod information', async () => {
      const json = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const resMonitor = container.get(ResourceMonitor);
      const podName = 'workspace';
      const metricsInfo: K8SRawResponse = {
        data: JSON.stringify({ containers: [] }),
        error: '',
        statusCode: 200,
      };
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(json)],
      });

      await resMonitor.start(context, namespace, podName);

      // Access private containers field via getMetrics
      const containers = await resMonitor.getMetrics();
      expect(containers.length).toBe(5);
      expect(containers[0]).toEqual({ name: 'che-jwtproxy7yc7hvrc', cpuLimit: 500, memoryLimit: 2000000000 });
      expect(containers[1]).toEqual({ name: 'maven', cpuLimit: 0, memoryLimit: 1000000000 });
      expect(containers[2]).toEqual({ name: 'vscode-javauil', cpuLimit: 0, memoryLimit: 200000 });
      expect(containers[3]).toEqual({ name: 'che-machine-exec122', cpuLimit: 5000, memoryLimit: 20000 });
      expect(containers[4]).toEqual({ name: 'theia-idewf0', cpuLimit: 0, memoryLimit: 536870912 });
    });
  });

  describe('getMetrics', () => {
    test('Read metrics information', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      const containers = await resMonitor.getMetrics();
      await settleStorageRead();
      expect(containers.length).toBe(5);
      expect(containers[0]).toEqual({
        name: 'che-jwtproxy7yc7hvrc',
        cpuLimit: 500,
        memoryLimit: 2000000000,
        cpuUsed: 250,
        memoryUsed: 100000000,
      });
      expect(containers[1]).toEqual({
        name: 'maven',
        cpuLimit: 0,
        memoryLimit: 1000000000,
        cpuUsed: 100,
        memoryUsed: 153600000,
      });
      expect(containers[2]).toEqual({
        name: 'vscode-javauil',
        cpuLimit: 0,
        memoryLimit: 200000,
        cpuUsed: 20,
        memoryUsed: 100000,
      });
      expect(containers[3]).toEqual({
        name: 'che-machine-exec122',
        cpuLimit: 5000,
        memoryLimit: 20000,
        cpuUsed: 15,
        memoryUsed: 10,
      });
      expect(containers[4]).toEqual({
        name: 'theia-idewf0',
        cpuLimit: 0,
        memoryLimit: 536870912,
        cpuUsed: 10,
        memoryUsed: 5242880,
      });
      // Check status bar
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m $(database) Disk: 25.00/100.00 GB 25%');
      expect(statusBarItem.color).toBe(undefined);
      expect(statusBarItem.tooltip).toBe('Workspace resources');
    });

    test('Cannot read metrics', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsServerResponse: K8SRawResponse = {
        data: '',
        error: '',
        statusCode: 200,
      };
      const metricsInfo: K8SRawResponse = {
        data: 'Error from server (Forbidden)',
        error: 'Error from server (Forbidden)',
        statusCode: 403,
      };
      const podName = 'workspace';

      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod
        .mockReturnValueOnce(metricsServerResponse)
        .mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();

      // Check status bar
      expect(statusBarItem.text).toBe('$(error) Resources');
      expect(statusBarItem.color).toBe(undefined);
    });

    test('Pod metrics are not ready (Metrics server returns 404)', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsServerResponse: K8SRawResponse = {
        data: '',
        error: '',
        statusCode: 200,
      };
      const metricsInfo: K8SRawResponse = {
        data: 'No resource available',
        error: 'No resource available',
        statusCode: 404,
      };
      const podName = 'workspace';

      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod
        .mockReturnValueOnce(metricsServerResponse)
        .mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();

      // Check status bar
      expect(statusBarItem.text).toBe('$(pulse) Waiting metrics...');
    });

    test('Status bar should be marked as warning with container information', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'limitedMemoryMetrics.json'), 'utf8');
      const metricsServerResponse: K8SRawResponse = {
        data: '',
        error: '',
        statusCode: 200,
      };
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod
        .mockReturnValueOnce(metricsServerResponse)
        .mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();
      await settleStorageRead();

      // Check status bar: totals across all containers, highlighted as warning
      // because the maven container exceeds 90% of its memory limit
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 1.06/3.54 GB 29% $(pulse) CPU: 395 m $(database) Disk: 25.00/100.00 GB 25%');
      expect(statusBarItem.color).toEqual({ id: 'statusBarItem.warningForeground' });
      expect(statusBarItem.tooltip).toBe('maven container is using more than 90% of the available memory');
    });
  });

  describe('showDetailedInfo', () => {
    test('Show detailed infot in quick pick window', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();
      await settleStorageRead();

      resMonitor.showDetailedInfo();

      const item1: vscode.QuickPickItem = {
        label: 'che-jwtproxy7yc7hvrc',
        detail: 'Mem (MB): 100 (Used) / 2000 (Limited) | CPU : 250m (Used) / 500m (Limited)',
      };
      const item2: vscode.QuickPickItem = {
        label: 'maven',
        detail: 'Mem (MB): 153 (Used) / 1000 (Limited) | CPU : 100m (Used) / not set (Limited)',
      };
      const item3: vscode.QuickPickItem = {
        label: 'vscode-javauil',
        detail: 'Mem (MB): 0 (Used) / 0 (Limited) | CPU : 20m (Used) / not set (Limited)',
      };
      const item4: vscode.QuickPickItem = {
        label: 'che-machine-exec122',
        detail: 'Mem (MB): 0 (Used) / 0 (Limited) | CPU : 15m (Used) / 5000m (Limited)',
      };
      const item5: vscode.QuickPickItem = {
        label: 'theia-idewf0',
        detail: 'Mem (MB): 5 (Used) / 536 (Limited) | CPU : 10m (Used) / not set (Limited)',
      };
      const item6: vscode.QuickPickItem = {
        label: '/projects',
        detail: 'Disk (GB): 25.0 (Used) / 75.0 (Available)',
      };
      expect(vscode.window.showQuickPick).toHaveBeenCalledWith([item1, item2, item3, item4, item5, item6], {});
    });
  });

  describe('storage', () => {
    test('Disk is not displayed when storage information cannot be read', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'limitedMemoryMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      getStorageInfoMethod.mockResolvedValue(undefined);
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();
      await settleStorageRead();

      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 1.06/3.54 GB 29% $(pulse) CPU: 395 m');
    });

    test('A storage read that never settles does not block the status bar refresh', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      // e.g. statfs on an unresponsive mount: the read never settles
      getStorageInfoMethod.mockReturnValue(new Promise(() => { /* never settles */ }));
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();

      // the status bar still shows the CPU and memory values, without
      // the disk segment, instead of being stuck on 'Waiting metrics...'
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m');
    });

    test('Do not stack storage reads while one is pending', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      // a storage read that only settles when the test decides
      let resolveStorage!: (info: StorageInfo | undefined) => void;
      getStorageInfoMethod.mockImplementation(() => new Promise<StorageInfo | undefined>(resolve => {
        resolveStorage = resolve;
      }));
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);

      await resMonitor.getMetrics();
      await resMonitor.getMetrics();
      // the second poll did not start another storage read...
      expect(getStorageInfoMethod).toHaveBeenCalledTimes(1);
      // ...but still refreshed the CPU and memory values
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m');

      // once the pending read settles, later polls read the storage again
      resolveStorage({ total: 100 * 1000 * 1000 * 1000, used: 25 * 1000 * 1000 * 1000, available: 75 * 1000 * 1000 * 1000 });
      await settleStorageRead();
      await resMonitor.getMetrics();
      await settleStorageRead();
      expect(getStorageInfoMethod).toHaveBeenCalledTimes(2);
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m $(database) Disk: 25.00/100.00 GB 25%');
    });

    test('A late-settling storage read does not replace the waiting presentation', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsServerResponse: K8SRawResponse = { data: '', error: '', statusCode: 200 };
      const metricsInfo: K8SRawResponse = { data: metricsJson, error: '', statusCode: 200 };
      const notFoundInfo: K8SRawResponse = { data: 'No resource available', error: 'No resource available', statusCode: 404 };
      const podName = 'workspace';

      let resolveStorage!: (info: StorageInfo | undefined) => void;
      getStorageInfoMethod.mockImplementation(() => new Promise<StorageInfo | undefined>(resolve => {
        resolveStorage = resolve;
      }));
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod
        .mockReturnValueOnce(metricsServerResponse) // start() metrics-server check
        .mockReturnValueOnce(metricsInfo)            // first poll: metrics available
        .mockReturnValue(notFoundInfo);              // second poll: metrics not ready

      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);

      await resMonitor.getMetrics(); // starts the storage read
      await resMonitor.getMetrics(); // 404 → waiting presentation
      expect(statusBarItem.text).toBe('$(pulse) Waiting metrics...');

      // the storage read settles after the failed poll
      resolveStorage({ total: 100 * 1000 * 1000 * 1000, used: 25 * 1000 * 1000 * 1000, available: 75 * 1000 * 1000 * 1000 });
      await settleStorageRead();

      // the waiting presentation is kept until metrics recover
      expect(statusBarItem.text).toBe('$(pulse) Waiting metrics...');

      // a recovered poll renders the stored storage value
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      await resMonitor.getMetrics();
      await settleStorageRead();
      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m $(database) Disk: 25.00/100.00 GB 25%');
    });

    test('A late-settling storage read does not replace the error presentation', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsServerResponse: K8SRawResponse = { data: '', error: '', statusCode: 200 };
      const metricsInfo: K8SRawResponse = { data: metricsJson, error: '', statusCode: 200 };
      const forbiddenInfo: K8SRawResponse = { data: 'Error from server (Forbidden)', error: 'Error from server (Forbidden)', statusCode: 403 };
      const podName = 'workspace';

      let resolveStorage!: (info: StorageInfo | undefined) => void;
      getStorageInfoMethod.mockImplementation(() => new Promise<StorageInfo | undefined>(resolve => {
        resolveStorage = resolve;
      }));
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod
        .mockReturnValueOnce(metricsServerResponse) // start() metrics-server check
        .mockReturnValueOnce(metricsInfo)            // first poll: metrics available
        .mockReturnValue(forbiddenInfo);             // second poll: metrics unreadable

      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);

      await resMonitor.getMetrics(); // starts the storage read
      await resMonitor.getMetrics(); // 403 → error presentation

      // the storage read resolves to undefined after the failed poll
      resolveStorage(undefined);
      await settleStorageRead();

      // the error presentation and its warning action are preserved
      expect(statusBarItem.text).toBe('$(error) Resources');
      expect(statusBarItem.command).toBe(SHOW_WARNING_MESSAGE_COMMAND);
    });

    test('Status bar is marked as warning when projects storage is more than 90% full', async () => {
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');
      const metricsJson = await fs.readFile(path.join(__dirname, '_data', 'podMetrics.json'), 'utf8');
      const metricsInfo: K8SRawResponse = {
        data: metricsJson,
        error: '',
        statusCode: 200,
      };
      const podName = 'workspace';

      getStorageInfoMethod.mockResolvedValue({ total: 100 * 1000 * 1000 * 1000, used: 95 * 1000 * 1000 * 1000, available: 5 * 1000 * 1000 * 1000 });
      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsInfo);
      const resMonitor = container.get(ResourceMonitor);
      await resMonitor.start(context, namespace, podName);
      await resMonitor.getMetrics();
      await settleStorageRead();

      expect(statusBarItem.text).toBe('$(ellipsis) Mem: 0.26/3.54 GB 7% $(pulse) CPU: 395 m $(database) Disk: 95.00/100.00 GB 95%');
      expect(statusBarItem.color).toEqual({ id: 'statusBarItem.warningForeground' });
      expect(statusBarItem.tooltip).toBe("The '/projects' storage is using more than 90% of the available disk space");
    });
  });
  describe('start', () => {
    test('Resource Monitor initialization', async () => {
      const resMonitor = container.get(ResourceMonitor);
      const podName = 'workspace';
      const metricsServerResponse: K8SRawResponse = {
        data: '',
        error: '',
        statusCode: 200,
      };
      const podJson = await fs.readFile(path.join(__dirname, '_data', 'podInfo.json'), 'utf8');

      mockListNamespacedPodMethod.mockResolvedValue({
        items: [JSON.parse(podJson)],
      });
      sendRawQueryMethod.mockReturnValue(metricsServerResponse);

      const spyShow = jest.spyOn(resMonitor, 'show');
      spyShow.mockResolvedValue(undefined);

      await resMonitor.start(context, namespace, podName);

      expect(vscode.commands.registerCommand).toHaveBeenCalledWith('resources-monitor-show-resources-information', expect.any(Function));
      expect(vscode.window.createStatusBarItem).toHaveBeenCalledWith(1);
      expect(statusBarItem.alignment).toBe(1);
      expect(statusBarItem.color).toBe(undefined);
      expect(spyShow).toHaveBeenCalled();
    });
  });

  describe('showWarningMessage', () => {
    test('Show warning notification with a message', async () => {
      const resMonitor = container.get(ResourceMonitor);

      resMonitor.showWarningMessage();

      expect(vscode.window.showWarningMessage).toBeCalledWith(expect.any(String));
    });
  });

  describe('requestMetricsServer', () => {
    test('Throw an exception if Metrics server is not available', async () => {
      const response: K8SRawResponse = {
        data: 'service unavailable',
        error: 'service unavailable',
        statusCode: 503,
      };

      const newContainer = new Container();
      newContainer.bind(ResourceMonitor).toSelf().inSingletonScope();
      const mockSendQueryMethod = jest.fn();
      const k8sHelper = {
        sendRawQuery: mockSendQueryMethod,
      } as any;
      mockSendQueryMethod.mockReturnValue(response);
      newContainer.bind(K8sHelper).toConstantValue(k8sHelper);
      newContainer.bind(StorageHelper).toConstantValue({ getStorageInfo: getStorageInfoMethod } as any);

      const resMonitor = newContainer.get(ResourceMonitor);
      await expect(resMonitor.requestMetricsServer()).rejects.toThrow('Cannot connect to Metrics Server. Status code: 503. Error: service unavailable');
        expect(statusBarItem.text).toBe('$(error) Resources');
        expect(statusBarItem.command).toBe(SHOW_WARNING_MESSAGE_COMMAND);
      expect(mockSendQueryMethod).toBeCalledTimes(1);
      expect(mockSendQueryMethod).toBeCalledWith('/apis/metrics.k8s.io/v1beta1', {
        url: '/apis/metrics.k8s.io/v1beta1',
      });
    });

  });
});

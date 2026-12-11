/* eslint-disable header/header */
/**********************************************************************
 * Copyright (c) 2022 Red Hat, Inc.
 *
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 ***********************************************************************/

// Mock vscode module FIRST, before any imports
jest.mock('vscode', () => ({
  window: {
    showErrorMessage: jest.fn(),
    showWarningMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    // plain function (not jest.fn): jest.resetAllMocks() in beforeEach would
    // otherwise strip the implementation and make it return undefined
    createOutputChannel: () => ({
      appendLine: jest.fn(),
      append: jest.fn(),
      show: jest.fn(),
      dispose: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      trace: jest.fn(),
    }),
  },
  Uri: {
    parse: jest.fn(),
  },
}), { virtual: true });

// Mock @kubernetes/client-node
jest.mock('@kubernetes/client-node', () => {
  return {
    __esModule: true,
    KubeConfig: jest.fn().mockImplementation(() => {
      return {
        loadFromCluster: jest.fn(),
        loadFromDefault: jest.fn(),
        makeApiClient: jest.fn(),
      };
    }),
    CoreV1Api: jest.fn(),
    CustomObjectsApi: jest.fn(),
    V1ConfigMap: class {},
    V1Pod: class {},
    V1PodList: class {},
  };
});

import 'reflect-metadata';

import * as fs from 'fs-extra';

import { Container } from 'inversify';
import { GithubServiceImpl } from '../src/impl/github-service-impl';
import { GithubUser } from '../src/api/github-service';
import { Logger } from '../src/logger';
import { K8SServiceImpl } from '../src/impl/k8s-service-impl';

// With esModuleInterop, `import * as fs` compiles to a namespace object whose
// properties are non-configurable getters, which jest.spyOn cannot redefine.
// The getters delegate to the raw module, so spying on that object instead is
// visible through every `import * as fs from 'fs-extra'` namespace.
const fsExtra = require('fs-extra') as typeof fs;

describe('Test GithubServiceImpl', () => {
  let container: Container;

  let githubServiceImpl: GithubServiceImpl;

  const k8sServiceMock = {
    makeApiClient: jest.fn(),
    // no device-authentication secret: fall back to the credentials file
    getSecret: async () => [],
  } as any;

  beforeEach(async () => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    container = new Container();
    container.bind(GithubServiceImpl).toSelf().inSingletonScope();
    container.bind(Logger).toSelf().inSingletonScope();
    container.bind(K8SServiceImpl).toConstantValue(k8sServiceMock);

    // the source reads /.git-credentials/credentials (the in-container mount
    // point), so serve the fixture content through fs mocks
    jest.spyOn(fsExtra, 'existsSync').mockReturnValue(true);
    jest.spyOn(fsExtra, 'readFileSync').mockReturnValue('https://oauth2:token@github.com\n');
    // the source fetches the user with the global fetch API
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ id: 1, name: 'name', login: 'login', email: 'email' }),
      text: async () => '',
      headers: { get: () => '' },
    } as any);
    // the source passes AbortSignal.timeout(60s) to fetch; a real 60s timer
    // would keep the jest worker alive after the suite has finished
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());

    githubServiceImpl = container.get(GithubServiceImpl);
  });

  test('get token', async () => {
    await githubServiceImpl.whenReady;
    const token = await githubServiceImpl.getToken();

    expect(token).toEqual('token');
  });

  test('get user', async () => {
    const data: GithubUser = { id: 1, name: 'name', login: 'login', email: 'email' };
    await githubServiceImpl.whenReady;

    const user = await githubServiceImpl.getUser();

    expect(global.fetch).toBeCalledWith('https://api.github.com/user', expect.objectContaining({
      headers: { Authorization: 'Bearer token' },
    }));
    expect(user).toEqual(data);
  });

  test('throw error when token is not setup', async () => {
    container.rebind(GithubServiceImpl).toSelf().inSingletonScope();
    jest.spyOn(fsExtra, 'existsSync').mockReturnValue(false);

    githubServiceImpl = container.get(GithubServiceImpl);
    await githubServiceImpl.whenReady;

    await expect(githubServiceImpl.getToken()).rejects.toThrow('GitHub authentication token is not setup');
  });

});

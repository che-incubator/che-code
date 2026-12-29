/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { normalizeForwardedPrefix } from '../../node/che/webClientServer.js';

suite('che/webClientServer normalizeForwardedPrefix', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('reassembles a comma-separated list of stripped prefixes', () => {
		// chained proxies (e.g. the OpenShift router and the Che gateway) each
		// append the prefix they stripped to x-forwarded-prefix
		assert.strictEqual(
			normalizeForwardedPrefix('/romannikitenko/gitlab-vscode-extension-t4ds, /3100'),
			'/romannikitenko/gitlab-vscode-extension-t4ds/3100'
		);
	});

	test('keeps a single prefix unchanged', () => {
		assert.strictEqual(normalizeForwardedPrefix('/romannikitenko/gitlab-e2e/3100'), '/romannikitenko/gitlab-e2e/3100');
		assert.strictEqual(normalizeForwardedPrefix('/'), '/');
	});

	test('normalizes trailing slashes and empty parts', () => {
		assert.strictEqual(normalizeForwardedPrefix('/workspaces/ns/, /3100/'), '/workspaces/ns/3100');
		assert.strictEqual(normalizeForwardedPrefix('/a, , /b'), '/a/b');
	});

	test('prepends a slash to parts that lost it', () => {
		// defensive: a malformed part must never produce a relative path
		assert.strictEqual(normalizeForwardedPrefix('/a, b'), '/a/b');
	});
});

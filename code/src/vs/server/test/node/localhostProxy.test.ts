/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { parseProxyPath, parseProxyRequestUrl } from '../../node/che/localhostProxy.js';

suite('che/localhostProxy', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('parses a proxy path with a target path', () => {
		assert.deepStrictEqual(parseProxyPath('/proxy/3000/foo/bar'), { port: 3000, targetPath: '/foo/bar' });
	});

	test('parses a proxy path without a target path', () => {
		assert.deepStrictEqual(parseProxyPath('/proxy/3000'), { port: 3000, targetPath: '/' });
		assert.deepStrictEqual(parseProxyPath('/proxy/3000/'), { port: 3000, targetPath: '/' });
	});

	test('rejects non-proxy pathnames', () => {
		assert.strictEqual(parseProxyPath('/'), undefined);
		assert.strictEqual(parseProxyPath('/proxy'), undefined);
		assert.strictEqual(parseProxyPath('/proxy3000/foo'), undefined);
		assert.strictEqual(parseProxyPath('/static/out/vs/code/browser/workbench/workbench.js'), undefined);
		assert.strictEqual(parseProxyPath('/callback'), undefined);
		assert.strictEqual(parseProxyPath('/web-extension-resource/authority/path'), undefined);
	});

	test('rejects invalid ports', () => {
		assert.strictEqual(parseProxyPath('/proxy//foo'), undefined); // empty port segment
		assert.strictEqual(parseProxyPath('/proxy/abc/foo'), undefined);
		assert.strictEqual(parseProxyPath('/proxy/3000x/foo'), undefined);
		assert.strictEqual(parseProxyPath('/proxy/-1/foo'), undefined);
		assert.strictEqual(parseProxyPath('/proxy/0/foo'), undefined);
		assert.strictEqual(parseProxyPath('/proxy/65536/foo'), undefined);
	});

	test('passes the target path through unchanged', () => {
		// the proxied application owns its path semantics; the proxy route
		// only strips its own `/proxy/<port>` prefix
		assert.deepStrictEqual(parseProxyPath('/proxy/3000/a/../b'), { port: 3000, targetPath: '/a/../b' });
		assert.deepStrictEqual(parseProxyPath('/proxy/3000/%2e%2e'), { port: 3000, targetPath: '/%2e%2e' });
		assert.deepStrictEqual(parseProxyPath('/proxy/3000/webview/index.html'), { port: 3000, targetPath: '/webview/index.html' });
	});

	test('parses a proxy upgrade URL without a server base path', () => {
		assert.deepStrictEqual(
			parseProxyRequestUrl('/proxy/34601/webview/socket.io/?EIO=4&transport=websocket', undefined, ''),
			{ port: 34601, targetPath: '/webview/socket.io/?EIO=4&transport=websocket' }
		);
		assert.deepStrictEqual(parseProxyRequestUrl('/', undefined, ''), undefined);
		assert.deepStrictEqual(parseProxyRequestUrl('/', undefined, '/'), undefined);
	});

	test('parses a proxy upgrade URL behind a server base and product path', () => {
		// path-based routing: workspace served under a forwarded prefix
		assert.deepStrictEqual(
			parseProxyRequestUrl('/workspaces/ns/proxy/34601/webview', '/workspaces/ns', ''),
			{ port: 34601, targetPath: '/webview' }
		);
		// product path right after the base path
		assert.deepStrictEqual(
			parseProxyRequestUrl('/workspaces/ns/stable-abc/proxy/34601', '/workspaces/ns', '/stable-abc'),
			{ port: 34601, targetPath: '/' }
		);
		// base path that does not prefix the URL stays untouched
		assert.deepStrictEqual(
			parseProxyRequestUrl('/proxy/34601/x', '/workspaces/ns', ''),
			{ port: 34601, targetPath: '/x' }
		);
	});
});

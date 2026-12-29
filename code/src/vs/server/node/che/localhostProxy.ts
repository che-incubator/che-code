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

import * as http from 'http';
import * as net from 'net';

import { CharCode } from '../../../base/common/charCode.js';

/**
 * The route under which localhost ports of the workspace container are exposed
 * to the browser: `/proxy/<port>/<path>` forwards to `http://127.0.0.1:<port>/<path>`.
 *
 * Extensions that run local HTTP servers (e.g. GitLab Duo webviews) resolve
 * their URLs through `vscode.env.asExternalUri()`; the browser-side
 * `resolveExternalUri` option (see workbench-che-config.ts) rewrites localhost
 * URIs to this route, and this server-side proxy makes them reachable.
 */
const PROXY_PATH = '/proxy';

/**
 * Warns when a pathname looks like it addresses the proxy route but does not
 * match it - typically a workspace URL prefix that a reverse proxy did not
 * strip before forwarding to this server.
 */
function warnIfProxyLikeButUnmatched(pathname: string): void {
	if (pathname.includes(`${PROXY_PATH}/`)) {
		console.warn(`[LocalhostProxy] Proxy-like path did not match the proxy route (server base or product path not stripped?): ${pathname}`);
	}
}

/**
 * Parses a proxy pathname of the form `/proxy/<port>/<rest>` (after the server
 * base and product path have been stripped) and returns the validated target
 * port together with the remaining target path (with a leading `/`).
 * Returns `undefined` when the pathname does not address the proxy route.
 */
export function parseProxyPath(pathname: string): { port: number; targetPath: string } | undefined {
	if (!pathname.startsWith(`${PROXY_PATH}/`)) {
		return undefined;
	}
	const afterProxy = pathname.substring(PROXY_PATH.length + 1);
	const slashIndex = afterProxy.indexOf('/');
	const portSegment = slashIndex === -1 ? afterProxy : afterProxy.substring(0, slashIndex);
	if (!/^[0-9]+$/.test(portSegment)) {
		return undefined;
	}
	const port = parseInt(portSegment, 10);
	if (port < 1 || port > 65535) {
		return undefined;
	}
	return { port, targetPath: slashIndex === -1 ? '/' : afterProxy.substring(slashIndex) };
}

/**
 * Forwards an HTTP request to a localhost port of the workspace container.
 * The request path and query are passed through unchanged (the `/proxy/<port>`
 * prefix is stripped), headers are forwarded as-is so applications that build
 * absolute URLs from the Host header keep working.
 */
function proxyHttpRequest(req: http.IncomingMessage, res: http.ServerResponse, port: number, targetPath: string): void {
	console.info(`[LocalhostProxy] HTTP ${req.method} -> 127.0.0.1:${port}${targetPath}`);
	const headers: http.IncomingHttpHeaders = { ...req.headers };
	// hop-by-hop headers must not be forwarded
	delete headers.connection;
	delete headers['keep-alive'];
	delete headers['transfer-encoding'];
	delete headers.upgrade;

	const proxyReq = http.request(
		{
			host: '127.0.0.1',
			port,
			path: targetPath,
			method: req.method,
			headers,
		},
		proxyRes => {
			res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
			proxyRes.pipe(res);
		}
	);
	proxyReq.on('error', error => {
		console.error(`[LocalhostProxy] Failed to proxy request to port ${port}: ${error}`);
		if (!res.headersSent) {
			res.writeHead(502, { 'Content-Type': 'text/plain' });
		}
		res.end('Bad Gateway');
	});
	req.on('error', () => proxyReq.destroy());
	req.pipe(proxyReq);
}

/**
 * Handles an HTTP request when its pathname addresses the proxy route
 * (`/proxy/<port>`; the server base and product path are expected to be
 * stripped already, as `RemoteExtensionHostAgentServer.handleRequest` does).
 * Returns `true` when the request was proxied, `false` when the caller should
 * keep handling it.
 */
export function tryProxyHttpRequest(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, search: string): boolean {
	const proxyTarget = parseProxyPath(pathname);
	if (!proxyTarget) {
		warnIfProxyLikeButUnmatched(pathname);
		return false;
	}
	proxyHttpRequest(req, res, proxyTarget.port, proxyTarget.targetPath + search);
	return true;
}

/**
 * Forwards a WebSocket upgrade request to a localhost port of the workspace
 * container by piping the raw sockets, keeping the original request headers
 * (rawHeaders preserves the header casing of the WebSocket handshake).
 * Required for Socket.IO connections of extension-hosted webviews.
 */
function proxyWebSocketUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer | undefined, port: number, targetPath: string): void {
	console.info(`[LocalhostProxy] WebSocket upgrade -> 127.0.0.1:${port}${targetPath}`);
	const target = net.connect(port, '127.0.0.1', () => {
		let request = `${req.method} ${targetPath} HTTP/${req.httpVersion}\r\n`;
		for (let i = 0; i < req.rawHeaders.length; i += 2) {
			request += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
		}
		request += '\r\n';
		target.write(request);
		if (head && head.length > 0) {
			target.write(head);
		}
		socket.pipe(target);
		target.pipe(socket);
	});
	target.on('error', error => {
		console.error(`[LocalhostProxy] Failed to proxy WebSocket connection to port ${port}: ${error}`);
		socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
	});
	socket.on('error', () => target.destroy());
}

/**
 * Parses a request URL against the proxy route: resolves relative URLs,
 * strips the server base and product path the same way
 * `RemoteExtensionHostAgentServer.handleRequest` does, and returns the proxy
 * target (port plus target path with query), or `undefined` when the URL does
 * not address the proxy route. Used both for plain HTTP requests (e.g. to
 * allow non-GET methods) and for WebSocket upgrades.
 */
export function parseProxyRequestUrl(requestUrl: string, serverBasePath: string | undefined, serverProductPath: string): { port: number; targetPath: string } | undefined {
	let parsedUrl: URL;
	try {
		parsedUrl = requestUrl.startsWith('/')
			? new URL(`http://localhost${requestUrl}`)
			: new URL(requestUrl);
	} catch {
		return undefined;
	}
	let pathname = parsedUrl.pathname;
	if (!pathname) {
		pathname = '/';
	}
	// Serve from both '/' and serverBasePath
	if (serverBasePath !== undefined && pathname.startsWith(serverBasePath)) {
		pathname = pathname.substring(serverBasePath.length) || '/';
	}
	if (pathname.startsWith(serverProductPath) && pathname.charCodeAt(serverProductPath.length) === CharCode.Slash) {
		pathname = pathname.substring(serverProductPath.length);
	}
	const proxyTarget = parseProxyPath(pathname);
	if (!proxyTarget) {
		warnIfProxyLikeButUnmatched(pathname);
		return undefined;
	}
	return { port: proxyTarget.port, targetPath: proxyTarget.targetPath + parsedUrl.search };
}

/**
 * Handles a WebSocket upgrade request when its URL addresses the proxy route.
 * Returns `true` when the connection was proxied, `false` when the caller
 * should keep handling it.
 */
export function tryProxyWebSocketUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer | undefined, requestUrl: string, serverBasePath: string | undefined, serverProductPath: string): boolean {
	const proxyTarget = parseProxyRequestUrl(requestUrl, serverBasePath, serverProductPath);
	if (!proxyTarget) {
		return false;
	}
	proxyWebSocketUpgrade(req, socket, head, proxyTarget.port, proxyTarget.targetPath);
	return true;
}

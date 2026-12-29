/**********************************************************************
 * Copyright (c) 2021-2026 Red Hat, Inc.
 *
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 ***********************************************************************/
/* eslint-disable header/header */

import { createReadStream } from 'fs';
import { access, constants as fsConstants, readFile } from 'fs/promises';
import * as http from 'http';
import * as url from 'url';

const CHE_CONFIG_KEYBINDINGS_PATH = '/checode-config/keybindings.json';

/**
 * Reads keybindings.json content from the ConfigMap mount path.
 *
 * Returns:
 * - the raw file content if the file was read;
 * - `undefined` if the file does not exist (no keybindings in the ConfigMap);
 * - `null` if the file exists but could not be read (EACCES, EISDIR, ...),
 *   so that the browser skips the merge instead of treating the ConfigMap
 *   as absent and removing the previously injected keybindings.
 *
 * `null` (unlike `undefined`) survives the JSON serialization of the
 * workbench configuration, so the browser can tell the two cases apart.
 */
export async function getCheInitialKeybindings(): Promise<string | null | undefined> {
	try {
		return await readFile(CHE_CONFIG_KEYBINDINGS_PATH, 'utf-8');
	} catch (error) {
		// An absent file is the normal "no ConfigMap" case: stay silent.
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		// Any other error is worth a line in the server log, which ends up
		// in the container log.
		console.warn(`[WebClientServer] Failed to read ${CHE_CONFIG_KEYBINDINGS_PATH}: ${error}`);
		return null;
	}
}

/**
 * Reassembles a possibly comma-separated `x-forwarded-prefix` value into a
 * single base path. Chained reverse proxies (e.g. the OpenShift router and
 * the Che gateway) each append the prefix they stripped, producing a list
 * like `/namespace/workspace, /port`; the actual base path is the
 * concatenation of all parts. Single-value prefixes pass through unchanged.
 */
export function normalizeForwardedPrefix(forwardedPrefix: string): string {
	const joined = forwardedPrefix
		.split(',')
		.map(part => part.trim().replace(/\/+$/, ''))
		.filter(part => part.length > 0)
		.map(part => part.startsWith('/') ? part : `/${part}`)
		.join('');
	return joined.length > 0 ? joined : '/';
}

const compressibleMimeTypes = new Set([
	'text/html', 'text/javascript', 'text/css', 'text/plain',
	'application/json', 'image/svg+xml',
]);

const disableCompression = process.env['CODE_DISABLE_STATIC_GZIP'] === '1';

/**
 * Attempts to serve a pre-compressed .gz version of the file.
 * Returns true if the compressed file was served, false otherwise.
 * Falls back gracefully: if .gz file doesn't exist or any error occurs, returns false
 * so the caller can serve the original uncompressed file.
 *
 * Set CODE_DISABLE_STATIC_GZIP=1 to bypass and always serve uncompressed files.
 */
export async function tryServeCompressedFile(
	filePath: string,
	contentType: string,
	fileSize: number,
	req: http.IncomingMessage,
	res: http.ServerResponse,
	responseHeaders: Record<string, string>,
): Promise<boolean> {
	if (disableCompression) {
		return false;
	}

	if (!compressibleMimeTypes.has(contentType) || fileSize <= 1024) {
		return false;
	}

	const acceptEncoding = req.headers['accept-encoding'] || '';
	if (!/\bgzip\b/.test(acceptEncoding) || /\bgzip\s*;\s*q=0(\.0{0,3})?\s*(?:,|$)/i.test(acceptEncoding)) {
		return false;
	}

	const gzFilePath = filePath + '.gz';
	try {
		await access(gzFilePath, fsConstants.R_OK);
		const gzStream = createReadStream(gzFilePath);
		await new Promise<void>((resolve, reject) => {
			gzStream.on('error', reject);
			gzStream.on('open', () => {
				responseHeaders['Content-Encoding'] = 'gzip';
				responseHeaders['Vary'] = 'Accept-Encoding';
				res.writeHead(200, responseHeaders);
				gzStream.pipe(res);
				gzStream.on('end', resolve);
				gzStream.removeAllListeners('error');
				gzStream.on('error', () => { res.destroy(); resolve(); });
				res.once('close', () => { gzStream.destroy(); resolve(); });
			});
		});
		return true;
	} catch {
		return false;
	}
}

export function getCheRedirectLocation(req: http.IncomingMessage, newQuery: any): string {
	let newLocation;
	// Grab headers
	const xForwardedProto = req.headers['x-forwarded-proto'];
	const xForwardedHost = req.headers['x-forwarded-host'];
	const xForwardedPort = req.headers['x-forwarded-port'];
	const xForwardedPrefix = req.headers['x-forwarded-prefix'];

	if (xForwardedProto && typeof xForwardedProto === 'string' && xForwardedHost && typeof xForwardedHost === 'string') {
		// use protocol
		newLocation = `${xForwardedProto}://`;

		// add host
		newLocation = newLocation.concat(xForwardedHost);

		// add port only if it's not the default one
		if (xForwardedPort && typeof xForwardedPort === 'number' && xForwardedPort !== 443) {
			newLocation = newLocation.concat(`:${xForwardedPort}`);
		}

		// add all prefixes
		if (xForwardedPrefix && typeof xForwardedPrefix === 'string') {
			const items = xForwardedPrefix.split(',').map(item => item.trim());
			newLocation = newLocation.concat(...items);
		}

		// add missing / if any
		if (!newLocation.endsWith('/')) {
			newLocation = `${newLocation}/`;
		}

		// add query
		const urlSearchParams = new URLSearchParams(newQuery);
		const queryAppendix = urlSearchParams.toString();
		if (queryAppendix.length > 0) {
			newLocation = `${newLocation}?${queryAppendix}`;
		}
	} else {
		newLocation = url.format({ pathname: '/', query: newQuery })
	}
	return newLocation;
}

/*
 * Copyright (c) 2026 Red Hat, Inc.
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Contributors:
 *   Red Hat, Inc. - initial API and implementation
 */

// Prepares the VS Code sources for `npm install` on architectures that have no
// prebuilt binaries for some native dependencies (ppc64le, s390x).
//
// Usage: node disable-unsupported-install-scripts.mjs [<code-dir>]   (default: cwd)
//
// Install scripts are disabled by flipping `hasInstallScript` in package-lock.json:
// when installing from a lockfile, npm only reads a package's own package.json
// (to look for install scripts) if that flag is set.

import fs from 'node:fs';
import path from 'node:path';

const codeDir = path.resolve(process.argv[2] ?? '.');

function editJson(file, fn) {
	const filePath = path.join(codeDir, file);
	const text = fs.readFileSync(filePath, 'utf8');
	const indent = /^\s+/.exec(text.split('\n')[1] ?? '')?.[0] ?? 2;
	const json = JSON.parse(text);
	fn(json);
	fs.writeFileSync(filePath, JSON.stringify(json, null, indent) + '\n');
}

function disableInstallScript(lockfile, pkg) {
	editJson(lockfile, lock => {
		const entry = lock.packages?.[`node_modules/${pkg}`];
		if (!entry?.hasInstallScript) {
			throw new Error(`${lockfile}: '${pkg}' not found or has no install script`);
		}
		entry.hasInstallScript = false;
	});
	console.log(`${lockfile}: disabled install script of '${pkg}'`);
}

// @vscode/vsce-sign has no binary for ppc64le/s390x.
disableInstallScript('build/package-lock.json', '@vscode/vsce-sign');
disableInstallScript('extensions/copilot/package-lock.json', '@vscode/vsce-sign');

// The copilot extension's postinstall copies files from the platform-specific
// @github/copilot-<platform> package, which does not exist for ppc64le/s390x.
editJson('extensions/copilot/package.json', pkg => {
	if (!pkg.scripts?.postinstall) {
		throw new Error(`extensions/copilot/package.json: no postinstall script`);
	}
	delete pkg.scripts.postinstall;
});
console.log(`extensions/copilot/package.json: removed postinstall script`);

// No prebuilt @parcel/watcher exists for ppc64le/s390x.
disableInstallScript('remote/package-lock.json', '@parcel/watcher');

// build_from_source makes node-gyp download headers from nodejs.org, which times out.
// Must be removed from the file: build/npm/postinstall.ts re-exports remote/.npmrc
// into npm_config_* env vars, overriding anything set in the environment.
const npmrc = path.join(codeDir, 'remote/.npmrc');
const lines = fs.readFileSync(npmrc, 'utf8').split('\n');
const kept = lines.filter(line => !/^\s*build_from_source\s*=/.test(line));
if (kept.length !== lines.length) {
	fs.writeFileSync(npmrc, kept.join('\n'));
	console.log(`remote/.npmrc: removed build_from_source`);
}

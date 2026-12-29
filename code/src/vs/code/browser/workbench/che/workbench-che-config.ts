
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

import { Emitter } from '../../../../base/common/event.js';
import { URI } from '../../../../base/common/uri.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { ColorScheme } from '../../../../platform/theme/common/theme.js';
import { extractLocalHostUriMetaDataForPortMapping } from '../../../../platform/tunnel/common/tunnel.js';
import { IExternalUriResolver, IInitialColorTheme, ITunnel, ITunnelFactory, ITunnelOptions, ITunnelProvider, IWindowIndicator, IWorkbenchConstructionOptions, TunnelCreationOptions } from '../../../../workbench/browser/web.api.js';

/**
 * Built time configuration (do NOT modify the value below)
 * Modify workbench-config.json file to apply a change for the configuration
 */
const workbenchConfiguration = { /*BUILD->INSERT_WORKBENCH_CONFIGURATION*/ } as IWorkbenchConstructionOptions;

/**
 * The route under which the server exposes localhost ports of the workspace
 * container; see parseProxyPath in code/src/vs/server/node/che/webClientServer.ts.
 */
const PROXY_PATH = 'proxy';

/**
 * Rewrites localhost URIs to the server-side proxy route so that webviews of
 * extensions running local HTTP servers (e.g. GitLab Duo) can reach them from
 * the browser. Desktop VS Code tunnels such ports automatically; browser
 * embedders are expected to provide this via the `resolveExternalUri`
 * construction option, which `asExternalUri()` consults.
 */
function createResolveExternalUri(serverBasePath: string | undefined): IExternalUriResolver {
	return (uri: URI): Promise<URI> => {
		const localhostMatch = extractLocalHostUriMetaDataForPortMapping(uri);
		if (!localhostMatch) {
			// not a localhost URI - return it unmodified
			return Promise.resolve(uri);
		}
		if (uri.authority === mainWindow.location.host) {
			// the workbench itself is served from localhost (development setup)
			console.info(`[LocalhostProxy] Keeping localhost URI because it matches the workbench host: ${uri.toString(true)}`);
			return Promise.resolve(uri);
		}
		const base = (serverBasePath ?? '').replace(/\/+$/, '');
		const proxyUrl = new URL(`${base}/${PROXY_PATH}/${localhostMatch.port}/`, mainWindow.location.href);
		const proxyUri = URI.parse(proxyUrl.toString());
		const resolved = proxyUri.with({
			path: proxyUri.path.replace(/\/$/, '') + uri.path,
			query: uri.query,
			fragment: uri.fragment,
		});
		console.info(`[LocalhostProxy] Rewrote ${uri.toString(true)} -> ${resolved.toString(true)} (serverBasePath=${JSON.stringify(serverBasePath)})`);
		return Promise.resolve(resolved);
	};
}

/**
 * A minimal tunnel factory that reports forwarded ports as plain localhost
 * addresses. The workbench resolves them through `resolveExternalUri` (see
 * TunnelFactoryContribution), which rewrites them to the proxy route, so ports
 * forwarded from the built-in Ports view get working public URLs.
 */
function createTunnelProvider(): ITunnelProvider {
	const tunnelFactory: ITunnelFactory = (tunnelOptions: ITunnelOptions, _tunnelCreationOptions: TunnelCreationOptions) => {
		console.info(`[LocalhostProxy] Tunnel factory: port ${tunnelOptions.remoteAddress.port}`);
		const onDidDispose = new Emitter<void>();
		let isDisposed = false;
		return Promise.resolve({
			remoteAddress: tunnelOptions.remoteAddress,
			// the workbench rewrites this address through resolveExternalUri
			// into a proxy URL, see TunnelFactoryContribution.forwardPort
			localAddress: `localhost:${tunnelOptions.remoteAddress.port}`,
			onDidDispose: onDidDispose.event,
			dispose: () => {
				if (!isDisposed) {
					isDisposed = true;
					onDidDispose.fire();
					onDidDispose.dispose();
				}
			},
		} satisfies ITunnel);
	};
	return {
		tunnelFactory,
		features: {
			elevation: false,
			public: true,
			privacyOptions: [],
			protocol: true,
		},
	};
}

const windowIndicator: IWindowIndicator = {
	label: `$(eclipse-che) Eclipse Che`,
	tooltip: 'Eclipse Che'
};

const statusBarColorCustomizations: { [colorId: string]: string } = {
	// use colors from che logo: yellow/#FDB940 and blue/#525C86
	'statusBarItem.remoteBackground': '#FDB940',
	'statusBarItem.remoteForeground': '#525C86',
}

const configurationDefaults: Record<string, any> = {
	'workbench.colorTheme': 'Dark',
	'workbench.colorCustomizations': statusBarColorCustomizations,
	// the Modern UI derives modernUI.shellBackground from titleBar.activeBackground,
	// which leaks the title bar color (e.g. customer warning banners set via
	// window.header) into all workbench gutters; users can still enable it explicitly
	'workbench.experimental.modernUI': false,
	// the terminal initial hint only advertises the `copilot` command (Copilot CLI is not
	// preinstalled in workspace containers); users can still enable it explicitly
	'terminal.integrated.initialHint': false
}

const initialColorTheme: IInitialColorTheme = {
	themeType: ColorScheme.DARK,
	colors: statusBarColorCustomizations
}

// the configuration should be applied if built time configuration is not handled
// the values are the same as in the workbench-config.json file
const defaultWorkbenchConfiguration = {
	windowIndicator,
	configurationDefaults,
	initialColorTheme
};

export function getCheConfig(serverBasePath?: string): IWorkbenchConstructionOptions {
	if (Object.keys(workbenchConfiguration).length === 0) {
		Object.assign(workbenchConfiguration, defaultWorkbenchConfiguration);
	}
	// localhost port proxy support (e.g. GitLab Duo webviews): rewrite
	// asExternalUri() results to the server-side proxy route and enable
	// the built-in Ports view with working proxy URLs
	console.info(`[LocalhostProxy] Enabled with serverBasePath=${JSON.stringify(serverBasePath ?? null)}`);
	return {
		...workbenchConfiguration,
		resolveExternalUri: createResolveExternalUri(serverBasePath),
		tunnelProvider: createTunnelProvider(),
	};
}

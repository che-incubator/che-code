/* eslint-disable header/header */
/*
 * Copyright (c) 2022 Red Hat, Inc.
 * All rights reserved. This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * Contributors:
 *   Red Hat, Inc. - initial API and implementation
 */

/**
 * Mock of vscode module
 * @author Florent Benoit
 */
const vscode: any = {};
export class EventEmitter {
  constructor() { }
  fire() { }
}

export enum TreeItemCollapsibleState {
  None,
  Collapsed,
  Expanded,
}

export class Uri {
  constructor(
    readonly scheme: string,
    readonly authority: string,
    readonly path: string,
    readonly query: string,
    readonly fragment: string,
  ) { }

  static parse(value: string): Uri {
    const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?/.exec(value);
    if (match) {
      return new Uri(match[1].toLowerCase(), match[2], match[3], match[4] ?? '', match[5] ?? '');
    }
    // plain filesystem path, e.g. icon paths resolved from __dirname
    return new Uri('file', '', value, '', '');
  }

  static file(path: string): Uri {
    return new Uri('file', '', path, '', '');
  }

  toString(): string {
    return `${this.scheme}://${this.authority}${this.path}`;
  }
}

vscode.extensions = {};
const extensionsExports = {};

vscode.extensions.setExtensionExport = (name: string, value: any): void => {
  (extensionsExports as any)[name] = value;
};

vscode.extensions.getExtension = (name: string): any => {
  return {
    activate: jest.fn(),
    exports: (extensionsExports as any)[name],
  };
};


vscode.EventEmitter = EventEmitter;
vscode.TreeItemCollapsibleState = TreeItemCollapsibleState;
vscode.Uri = Uri;
vscode.commands = {
  executeCommand: jest.fn(),
  registerCommand: jest.fn(),
};
vscode.window = {
  createTreeView: jest.fn(),
};
module.exports = vscode;

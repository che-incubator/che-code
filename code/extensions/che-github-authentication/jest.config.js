const path = require('path');

module.exports = {
	displayName: 'che-github-authentication',
	testEnvironment: 'node',
	collectCoverageFrom: [
		'<rootDir>/src/**/*.ts'
	],
	transform: {
		'^.+\\.tsx?$': [
			'ts-jest',
			{
				// Absolute path: ts-jest resolves relative paths against the
				// root config's rootDir when run from the repo root.
				tsconfig: path.join(__dirname, 'tests', 'tsconfig.json')
			}
		]
	},
	modulePathIgnorePatterns: [
		'<rootDir>/dist'
	],
	testRegex: '(/__tests__/.*|(\\.|/)(test|spec))\\.(jsx?|tsx?)$',
	moduleFileExtensions: [
		'ts',
		'tsx',
		'js',
		'jsx',
		'json'
	],
	transformIgnorePatterns: [
		'node_modules/(?!@kubernetes/client-node)'
	]
};

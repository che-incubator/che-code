module.exports = {
	displayName: 'che-resource-monitor',
	testEnvironment: 'node',
	collectCoverageFrom: [
		'<rootDir>/src/**/*.ts'
	],
	transform: {
		'^.+\\.tsx?$': 'ts-jest'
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

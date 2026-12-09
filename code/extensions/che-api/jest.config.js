module.exports = {
	displayName: 'che-api',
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

module.exports = {
	displayName: 'che-remote',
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
	]
};

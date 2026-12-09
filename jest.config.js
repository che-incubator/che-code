// Root jest config: runs the jest test suites of all Che extensions that have
// one. Each project resolves ts-jest and its transforms from its own
// node_modules (relative to the project's rootDir), so no jest install is
// needed at the repo root. Invoke via `npm run test` — the script uses one of
// the extensions' local jest binaries; `npx jest` from here would fetch an
// unrelated copy from the registry.
module.exports = {
	projects: [
		'<rootDir>/code/extensions/che-api',
		'<rootDir>/code/extensions/che-github-authentication',
		'<rootDir>/code/extensions/che-port',
		'<rootDir>/code/extensions/che-remote',
		'<rootDir>/code/extensions/che-resource-monitor',
	],
	// Coverage options are global-only: they must live here, not in the
	// project configs. The combined report for all projects lands in
	// ./coverage at the repo root.
	collectCoverage: true,
	collectCoverageFrom: ['src/**/*.ts'],
	coverageDirectory: '<rootDir>/coverage',
	coverageReporters: ['json', 'lcov', 'text', 'clover'],
};

// root jest.config.js
module.exports = {
  projects: [
    'code/extensions/che-*',
  ],
  collectCoverage: true,
  coverageDirectory: './coverage',
  coverageReporters: ['json', 'lcov', 'text', 'clover'],
};

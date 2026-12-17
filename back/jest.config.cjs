module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test-*.test.ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  // Firebase Admin's JWT dependency loads ESM through CommonJS on Node 22.
  transformIgnorePatterns: ['/node_modules/(?!jose/)'],
  transform: {
    '^.+\\.[jt]s$': ['ts-jest', {
      compiler: require.resolve('typescript'),
      tsconfig: {
        allowJs: true,
        module: 'CommonJS',
        moduleResolution: 'Node',
        isolatedModules: true,
        esModuleInterop: true,
      },
    }],
  },
};

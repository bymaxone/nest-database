// Commit messages follow Conventional Commits and never name an AI tool as author or reviewer; the
// configuration is a tool file and stays CommonJS so commitlint loads it the same way under every
// package manager.
module.exports = {
  extends: ['@commitlint/config-conventional'],
  plugins: [require('./scripts/commitlint-no-ai-attribution.cjs')],
  rules: { 'no-ai-attribution': [2, 'always'] }
}

import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import vue from 'eslint-plugin-vue'
import ts from 'typescript-eslint'

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', 'test-results/', 'playwright-report/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,vue}'],
    extends: [ts.configs.recommended, vue.configs['flat/essential']],
    languageOptions: {
      parserOptions: { parser: ts.parser },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_$' }],
    },
  },
  {
    files: ['**/*.vue'],
    rules: {
      // 和 .ts 一样，Vue 脚本中的未定义标识符由 vue-tsc 检查。
      'no-undef': 'off',
      'vue/multi-word-component-names': ['error', { ignores: ['Annotations', 'Modal', 'Reader'] }],
    },
  },
  prettier,
)

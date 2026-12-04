// ESLint flat config. Run: npx eslint .
export default [
    {
        ignores: ['dist/**'],
    },
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                // GJS / GNOME Shell globals
                ARGV: 'readonly',
                console: 'readonly',
                global: 'readonly',
                imports: 'readonly',
                log: 'readonly',
                logError: 'readonly',
                print: 'readonly',
                TextDecoder: 'readonly',
                TextEncoder: 'readonly',
            },
        },
        rules: {
            'no-unused-vars': ['error', {argsIgnorePattern: '^_', varsIgnorePattern: '^_'}],
            'no-undef': 'error',
            'prefer-const': 'error',
            'no-var': 'error',
            eqeqeq: ['error', 'always'],
            semi: ['error', 'always'],
            quotes: ['error', 'single', {avoidEscape: true}],
        },
    },
    {
        files: ['extension/legacy/**/*.js'],
        languageOptions: {sourceType: 'script'},
        rules: {'no-unused-vars': ['error', {varsIgnorePattern: '^(_|init|fillPreferencesWindow)', argsIgnorePattern: '^_'}]},
    },
];

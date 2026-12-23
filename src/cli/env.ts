// The target project's own commands (install, dev server) get only what programs need to start: tokens
// and keys in the user's environment stay out. The user names any other variable in EKORIN_PASS_ENV; it
// is not read from the workspace because the project's code could write itself a permission there.
const PASS = 'EKORIN_PASS_ENV';
const BASIC = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TZ', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR', 'TMPDIR', 'TMP', 'TEMP',
  'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
  // Windows
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'PROGRAMDATA', 'ALLUSERSPROFILE', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)',
  'COMMONPROGRAMW6432', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  // Network
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  // Node version and package managers
  'NVM_DIR', 'NVM_HOME', 'NVM_SYMLINK', 'VOLTA_HOME', 'FNM_DIR', 'FNM_MULTISHELL_PATH', 'ASDF_DIR', 'ASDF_DATA_DIR', 'PNPM_HOME', 'COREPACK_HOME',
]);

/** For the error of a project command that failed. */
export const ENV_HINT = `it only gets the basic environment variables: if it needs another, name it in ${PASS} (comma-separated)`;

export function projectEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const named = new Set((env[PASS] ?? '').split(',').map((n) => n.trim().toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter(([k]) => {
    const name = k.toUpperCase(); // Windows spells them "Path", "SystemRoot"
    return BASIC.has(name) || name.startsWith('LC_') || named.has(name);
  }));
}

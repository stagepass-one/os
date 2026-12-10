import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseLsofListenOutput,
  assessResolverContent,
  assessCaddyfileStructure,
  runDoctor,
} from '../doctor.js';
import {
  RECOMMENDED_CDN_SNIPPETS,
  findUnpinnedCdnSnippets,
} from '../cdn-snippets.js';
import {
  formatSecurityFindCertificate,
  makeSelfSignedCertificate,
} from './helpers/make-test-cert.js';

describe('doctor helpers', () => {
  it('parses lsof listen lines', () => {
    const out = `COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
caddy   1234 me    8u  IPv6 0x1      0t0  TCP *:443 (LISTEN)
`;
    expect(parseLsofListenOutput(out)).toEqual([
      { command: 'caddy', pid: '1234', name: 'caddy' },
    ]);
  });

  it('assesses resolver content', () => {
    expect(assessResolverContent('nameserver 127.0.0.1\n').status).toBe('ok');
    expect(assessResolverContent('nameserver 8.8.8.8\n').status).toBe('fail');
  });

  it('assesses caddyfile structure', () => {
    const ok = `# START: my-project.sp
# stagepass-block: v2
# stagepass-options: allowAllOrigins=false
my-project.sp {
    tls internal
    handle {
        root * "/Users/me/Sites/my-project"
        file_server
    }
}
# END: my-project.sp
`;
    expect(assessCaddyfileStructure(ok).status).toBe('ok');
    expect(assessCaddyfileStructure('').status).toBe('warn');
  });

  // F-11: `missingRoot.length > 0` must not become `> 1` — a single missing root is a fail.
  it('[F-11] fails when exactly one Caddyfile block lacks a parseable root', () => {
    const oneMissing = `# START: broken.sp
# stagepass-block: v2
broken.sp {
    tls internal
    handle {
        file_server
    }
}
# END: broken.sp
`;
    const r = assessCaddyfileStructure(oneMissing);
    expect(r.status).toBe('fail');
    expect(r.message).toMatch(/1 block\(s\) without a parseable root/);
    expect(r.detail).toBe('broken.sp');
  });

  it('flags @latest, @1, and bare package in recommended snippets', () => {
    expect(findUnpinnedCdnSnippets().ok).toBe(true);
    expect(
      findUnpinnedCdnSnippets([
        'https://cdn.jsdelivr.net/npm/@stagepass/loader@latest/dist/loader.min.js',
      ]).ok
    ).toBe(false);
    expect(
      findUnpinnedCdnSnippets([
        'https://cdn.jsdelivr.net/npm/@stagepass/loader@1/dist/loader.min.js',
      ]).ok
    ).toBe(false);
    expect(
      findUnpinnedCdnSnippets([
        'https://cdn.jsdelivr.net/npm/@stagepass/loader/dist/loader.min.js',
      ]).ok
    ).toBe(false);
  });

  it('recommended CDN snippets use the Stagepass CDN major alias @2', () => {
    expect(RECOMMENDED_CDN_SNIPPETS).toEqual([
      'https://cdn.stagepass.one/loader@2',
      'https://cdn.stagepass.one/modules@2/inject.min.js',
      'https://cdn.stagepass.one/modules@2/cookies.min.js',
      'https://cdn.stagepass.one/modules@2/maintenance.min.js',
      'https://cdn.stagepass.one/modules@2/all.min.js',
      'https://cdn.stagepass.one/modules@2/webflow.min.js',
      'https://cdn.stagepass.one/modules@2/params.min.js',
      'https://cdn.stagepass.one/modules@2/format.min.js',
    ]);
    for (const url of RECOMMENDED_CDN_SNIPPETS) {
      expect(url).toMatch(/^https:\/\/cdn\.stagepass\.one\//);
      expect(url).not.toMatch(/unpkg/i);
      expect(url).not.toMatch(/\/dist\//);
    }
  });
  it('runDoctor is read-only and uses execFile-style arrays', async () => {
    const calls = [];
    const files = new Map([
      ['/etc/resolver/sp', 'nameserver 127.0.0.1\n'],
      [
        '/tmp/Caddyfile',
        `# START: demo.sp
# stagepass-block: v2
# stagepass-options: allowAllOrigins=false
demo.sp {
    tls internal
    handle {
        root * "/tmp/demo-site"
        file_server
    }
}
# END: demo.sp
`,
      ],
      [
        '/tmp/projects.json',
        JSON.stringify({
          version: 1,
          projects: { 'demo.sp': { root: '/tmp/demo-site', origins: [] } },
        }),
      ],
      ['/tmp/root.crt', null],
    ]);

    const result = await runDoctor({
      resolverPath: '/etc/resolver/sp',
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      rootCaPath: '/tmp/missing-root.crt',
      plistPath: '/tmp/missing.plist',
      skipHandshake: true,
      projectChecks: false,
      projectCdnResult: { ok: true, offenders: [] },
      pathExists: async (p) => {
        if (p === '/tmp/demo-site') return true;
        if (p === '/tmp/missing-root.crt') return false;
        if (p === '/tmp/missing.plist') return false;
        return files.has(p) || p.includes('php-fpm') || p.includes('dnsmasq');
      },
      readFile: async (p) => {
        const v = files.get(p);
        if (v == null) throw new Error(`missing ${p}`);
        return v;
      },
      exec: async (file, args = []) => {
        calls.push({ file, args });
        if (file === '/usr/bin/env' && args[0] === 'which') {
          const name = args[1];
          if (['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'].includes(name)) {
            return { stdout: `/usr/local/bin/${name}\n`, stderr: '', code: 0 };
          }
          throw Object.assign(new Error('not found'), { code: 1 });
        }
        if (file === 'brew' && args[0] === '--prefix') {
          return { stdout: '/usr/local\n', stderr: '', code: 0 };
        }
        if (file === 'lsof') {
          return {
            stdout:
              'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\ncaddy 9 me 8u IPv6 0x1 0t0 TCP *:443 (LISTEN)\n',
            stderr: '',
            code: 0,
          };
        }
        if (file === 'security') {
          return { stdout: '', stderr: '', code: 0 };
        }
        if (file === 'launchctl') {
          throw Object.assign(new Error('not loaded'), { code: 1 });
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    });

    expect(calls.every((c) => Array.isArray(c.args))).toBe(true);
    expect(calls.some((c) => c.file === 'sudo')).toBe(false);
    expect(result.checks.some((c) => c.id === 'homebrew' && c.status === 'ok')).toBe(
      true
    );
    expect(result.hints.length).toBeGreaterThan(0);
    expect(result.exitCode).toBe(1); // missing root CA / trust fail
  });
});

const DOCTOR_CADDY = `# START: demo.sp
# stagepass-block: v2
# stagepass-options: allowAllOrigins=false
demo.sp {
    tls internal
    handle {
        root * "/tmp/demo-site"
        file_server
    }
}
# END: demo.sp
`;

function agentPlist(nodePath, cliPath) {
  return `<plist><dict><key>ProgramArguments</key><array><string>${nodePath}</string><string>${cliPath}</string><string>daemon</string></array></dict></plist>`;
}

async function runLaunchAgentDoctor({ nodePath, cliPath, exists, stateVersion }) {
  const plistPath = '/tmp/sp74-agent.plist';
  const statePath = '/tmp/sp74-daemon.json';
  const files = new Map([
    ['/etc/resolver/sp', 'nameserver 127.0.0.1\n'],
    ['/tmp/Caddyfile', DOCTOR_CADDY],
    [plistPath, agentPlist(nodePath, cliPath)],
    [statePath, JSON.stringify({ version: stateVersion, pid: process.pid })],
  ]);
  return runDoctor({
    platform: 'darwin',
    cliVersion: '2.3.1',
    plistPath,
    daemonStatePath: statePath,
    resolverPath: '/etc/resolver/sp',
    caddyfilePath: '/tmp/Caddyfile',
    projectsPath: '/tmp/sp-doctor-74-no-projects.json',
    rootCaPath: '/tmp/missing-root.crt',
    skipHandshake: true,
    projectChecks: false,
    projectCdnScan: false,
    pathExists: async (p) => {
      if (p === '/tmp/missing-root.crt') return false;
      if (p === plistPath || p === '/etc/resolver/sp' || p === '/tmp/Caddyfile') return true;
      return exists(p);
    },
    readFile: async (p) => {
      if (!files.has(p)) throw new Error(`missing ${p}`);
      return files.get(p);
    },
    exec: async (file, args = []) => {
      if (file === '/usr/bin/env' && args[0] === 'which') {
        const name = args[1];
        if (['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'].includes(name)) {
          return { stdout: `/usr/local/bin/${name}\n`, stderr: '', code: 0 };
        }
        throw Object.assign(new Error('not found'), { code: 1 });
      }
      if (file === 'brew' && args[0] === '--prefix') {
        return { stdout: '/usr/local\n', stderr: '', code: 0 };
      }
      if (file === 'lsof') {
        return {
          stdout:
            'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\ncaddy 9 me 8u IPv6 0x1 0t0 TCP *:443 (LISTEN)\n',
          stderr: '',
          code: 0,
        };
      }
      if (file === 'launchctl') {
        return { stdout: 'state = running\npid = 1\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    },
  });
}

function byId(result, id) {
  return result.checks.find((c) => c.id === id);
}

describe('[#74] LaunchAgent doctor checks', () => {
  const node = '/opt/homebrew/bin/node';
  const cli = '/opt/homebrew/bin/stagepass';

  it('[#74] fails when a LaunchAgent node or CLI path is missing', async () => {
    const missingNode = await runLaunchAgentDoctor({
      nodePath: node,
      cliPath: cli,
      exists: (p) => p === cli,
      stateVersion: '2.3.1',
    });
    const nodeFail = byId(missingNode, 'autostart.paths');
    expect(nodeFail?.status).toBe('fail');
    expect(nodeFail?.detail).toBe('stagepass autostart on');
    expect(nodeFail?.message).toMatch(/node/);

    const missingCli = await runLaunchAgentDoctor({
      nodePath: node,
      cliPath: cli,
      exists: (p) => p === node,
      stateVersion: '2.3.1',
    });
    const cliFail = byId(missingCli, 'autostart.paths');
    expect(cliFail?.status).toBe('fail');
    expect(cliFail?.detail).toBe('stagepass autostart on');
    expect(cliFail?.message).toMatch(/CLI/);
  });

  it('[#74] warns when the LaunchAgent node path is a versioned Cellar path', async () => {
    const cellar = '/opt/homebrew/Cellar/node/25.2.1/bin/node';
    const result = await runLaunchAgentDoctor({
      nodePath: cellar,
      cliPath: cli,
      exists: (p) => p === cellar || p === cli,
      stateVersion: '2.3.1',
    });
    expect(byId(result, 'autostart.paths')?.status).toBe('ok');
    const warn = byId(result, 'autostart.node');
    expect(warn?.status).toBe('warn');
    expect(warn?.detail).toBe('stagepass autostart on');
    expect(byId(result, 'autostart.version')?.status).toBe('ok');
  });

  it('[#74] warns when the daemon version differs from the CLI', async () => {
    const result = await runLaunchAgentDoctor({
      nodePath: node,
      cliPath: cli,
      exists: (p) => p === node || p === cli,
      stateVersion: '2.2.7',
    });
    expect(byId(result, 'autostart.paths')?.status).toBe('ok');
    expect(byId(result, 'autostart.node')?.status).toBe('ok');
    const warn = byId(result, 'autostart.version');
    expect(warn?.status).toBe('warn');
    expect(warn?.detail).toBe('stagepass autostart on');
    expect(warn?.message).toMatch(/2\.2\.7/);
    expect(warn?.message).toMatch(/2\.3\.1/);
  });

  it('[#74] reports ok when LaunchAgent paths and daemon version match', async () => {
    const result = await runLaunchAgentDoctor({
      nodePath: node,
      cliPath: cli,
      exists: (p) => p === node || p === cli,
      stateVersion: '2.3.1',
    });
    expect(byId(result, 'autostart.paths')).toMatchObject({ status: 'ok' });
    expect(byId(result, 'autostart.node')).toMatchObject({ status: 'ok' });
    expect(byId(result, 'autostart.version')).toMatchObject({ status: 'ok' });
    for (const id of ['autostart.paths', 'autostart.node', 'autostart.version']) {
      expect(byId(result, id)?.status).not.toMatch(/warn|fail/);
    }
  });
});

describe('[caddy-2.9] doctor Caddy version', () => {
  function execFor(version) {
    return async (file, args = []) => {
      if (file === '/usr/bin/env' && args[0] === 'which') {
        const name = args[1];
        if (['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'].includes(name)) {
          return { stdout: `/usr/local/bin/${name}\n`, stderr: '', code: 0 };
        }
        throw Object.assign(new Error('not found'), { code: 1 });
      }
      if (file === 'caddy' && args[0] === 'version') {
        if (version == null) throw new Error('caddy version failed');
        return { stdout: version, stderr: '', code: 0 };
      }
      if (file === 'brew' && args[0] === '--prefix') {
        return { stdout: '/usr/local\n', stderr: '', code: 0 };
      }
      if (String(file).endsWith('/php') && args[0] === '-v') {
        return { stdout: 'PHP 8.3.1 (cli)\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    };
  }

  async function caddyCheck(version) {
    const result = await runDoctor({
      platform: 'darwin',
      exec: execFor(version),
      projectChecks: false,
      projectCdnScan: false,
      skipHandshake: true,
      resolverPath: '/tmp/sp-caddy-ver-resolver',
      caddyfilePath: '/tmp/sp-caddy-ver-Caddyfile',
      projectsPath: '/tmp/sp-caddy-ver-projects.json',
      rootCaPath: '/tmp/sp-caddy-ver-ca.crt',
      plistPath: '/tmp/sp-caddy-ver-agent.plist',
      pathExists: async () => false,
      readFile: async () => {
        throw new Error('missing');
      },
    });
    const payload = {
      ok: result.exitCode === 0,
      summary: result.summary,
      checks: result.checks,
      hints: result.hints,
    };
    const parsed = JSON.parse(JSON.stringify(payload));
    return parsed.checks.find((item) => item.id === 'caddy');
  }

  it('[caddy-2.9] warns below 2.9 with brew upgrade caddy and stays valid JSON', async () => {
    const caddy = await caddyCheck('v2.8.4 h1:old\n');
    expect(caddy).toMatchObject({
      status: 'warn',
      detail: 'brew upgrade caddy',
    });
    expect(caddy.message).toContain('2.8.4');
    expect(caddy.status).not.toBe('fail');
  });

  it('[caddy-2.9] reports an ok version at 2.9.0 and 2.10.2', async () => {
    const min = await caddyCheck('v2.9.0 h1:min\n');
    expect(min).toMatchObject({ status: 'ok' });
    expect(min.message).toContain('2.9.0');
    const current = await caddyCheck('v2.10.2 h1:new\n');
    expect(current).toMatchObject({ status: 'ok' });
    expect(current.message).toContain('2.10.2');
    expect(current.message).toContain('/usr/local/bin/caddy');
  });

  it('[caddy-2.9] keeps the previous ok check when the version cannot be read', async () => {
    const unknown = await caddyCheck('not a version\n');
    expect(unknown).toEqual({
      id: 'caddy',
      status: 'ok',
      message: 'Caddy found (/usr/local/bin/caddy)',
    });
    const missing = await caddyCheck(null);
    expect(missing).toEqual(unknown);
  });
});

const CDN_SNIPPET_WARN =
  'Recommended CDN snippets include unpinned refs (@latest, @1, or bare package; use an exact version, or @2 on jsDelivr)';
const CDN_SNIPPET_OK =
  'Recommended CDN snippets are pinned (exact version or major @2), not @latest/@1/bare';
const CDN_PROJECT_WARN =
  'Project files contain unpinned Stagepass CDN URLs (@latest, @1, or bare; use an exact version, or @2 on jsDelivr)';

function doctorCdnText(overrides = {}) {
  return runDoctor({
    platform: 'linux',
    projectChecks: false,
    skipHandshake: true,
    resolverPath: '/tmp/sp-doctor-text-resolver',
    caddyfilePath: '/tmp/sp-doctor-text-Caddyfile',
    projectsPath: '/tmp/sp-doctor-text-projects.json',
    rootCaPath: '/tmp/sp-doctor-text-ca.crt',
    plistPath: '/tmp/sp-doctor-text-agent.plist',
    pathExists: async () => false,
    readFile: async () => {
      throw new Error('missing');
    },
    exec: async (file, args = []) => {
      if (file === '/usr/bin/env' && args[0] === 'which') {
        throw Object.assign(new Error('not found'), { code: 1 });
      }
      if (file === 'lsof' || file === 'launchctl') {
        throw Object.assign(new Error('not available'), { code: 1 });
      }
      return { stdout: '', stderr: '', code: 0 };
    },
    ...overrides,
  });
}

describe('[2.6.0 doctor-text] CDN hint copy', () => {
  it('[2.6.0 doctor-text] warns when a snippet set uses @latest', async () => {
    const result = await doctorCdnText({
      cdnSnippets: ['https://cdn.stagepass.one/loader@latest/loader.min.js'],
      projectCdnScan: false,
    });
    const cdn = result.checks.find((c) => c.id === 'cdn');
    expect(cdn?.status).toBe('warn');
    expect(cdn?.message).toBe(CDN_SNIPPET_WARN);
    expect(cdn?.message).toContain('exact version');
  });

  it('[2.6.0 doctor-text] reports the ok text for default RECOMMENDED_CDN_SNIPPETS', async () => {
    const result = await doctorCdnText({
      cdnSnippets: RECOMMENDED_CDN_SNIPPETS,
      projectCdnScan: false,
    });
    const cdn = result.checks.find((c) => c.id === 'cdn');
    expect(cdn).toEqual({ id: 'cdn', status: 'ok', message: CDN_SNIPPET_OK });
  });

  it('[2.6.0 doctor-text] warns when a project file has an unpinned Stagepass CDN URL', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sp-doctor-text-'));
    const url = 'https://cdn.stagepass.one/loader@latest/loader.min.js';
    const full = path.join(dir, 'README.md');
    try {
      await fs.writeFile(full, `${url}\n`);
      const result = await doctorCdnText({
        cwd: dir,
        pathExists: async (p) => p === full,
        readFile: async (p) => {
          if (p === full) return fs.readFile(full, 'utf8');
          throw new Error(`missing ${p}`);
        },
      });
      const project = result.checks.find((c) => c.id === 'cdn.project');
      expect(project?.status).toBe('warn');
      expect(project?.message).toBe(CDN_PROJECT_WARN);
      expect(project?.detail).toContain(url);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

const ISOLATED = {
  resolverPath: '/tmp/sp-doc-resolver',
  caddyfilePath: '/tmp/sp-doc-Caddyfile',
  projectsPath: '/tmp/sp-doc-projects.json',
  rootCaPath: '/tmp/sp-doc-root.crt',
  plistPath: '/tmp/sp-doc-agent.plist',
};

function whichExec(present, extra = {}) {
  return async (file, args = []) => {
    extra.calls?.push({ file, args });
    if (file === 'sudo') throw new Error('doctor must never call sudo');
    if (file === '/usr/bin/env' && args[0] === 'which') {
      const name = args[1];
      if (present.includes(name)) {
        return { stdout: `/usr/local/bin/${name}\n`, stderr: '', code: 0 };
      }
      throw Object.assign(new Error('not found'), { code: 1 });
    }
    if (file === 'brew' && args[0] === '--prefix') {
      return { stdout: '/usr/local\n', stderr: '', code: 0 };
    }
    if (file === 'caddy' && args[0] === 'version') {
      return { stdout: 'v2.10.2 h1:ok\n', stderr: '', code: 0 };
    }
    if (String(file).endsWith('/php') && args[0] === '-v') {
      return { stdout: 'PHP 8.3.1 (cli)\n', stderr: '', code: 0 };
    }
    if (file === 'lsof') {
      if (extra.lsofError) throw extra.lsofError;
      return {
        stdout: extra.lsofStdout ?? '',
        stderr: '',
        code: 0,
      };
    }
    if (file === 'security') {
      return { stdout: extra.securityStdout ?? '', stderr: '', code: 0 };
    }
    if (file === 'launchctl') {
      if (extra.launchctlError) throw extra.launchctlError;
      return {
        stdout: extra.launchctlStdout ?? '',
        stderr: '',
        code: 0,
      };
    }
    return { stdout: '', stderr: '', code: 0 };
  };
}

async function isolatedDoctor(overrides = {}) {
  const files = overrides.files || new Map();
  const exists = overrides.exists || new Set();
  return runDoctor({
    platform: 'darwin',
    skipHandshake: true,
    projectChecks: false,
    projectCdnScan: false,
    ...ISOLATED,
    pathExists: async (p) => exists.has(p) || files.has(p),
    readFile: async (p) => {
      if (!files.has(p)) throw new Error(`missing ${p}`);
      return files.get(p);
    },
    loadProjects: async (p) => {
      if (!files.has(p)) return { version: 1, projects: {} };
      return JSON.parse(files.get(p));
    },
    exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq']),
    ...overrides,
  });
}

describe('doctor checks (injectable exec, no keychain)', () => {
  it('fails when Homebrew, Caddy, or dnsmasq are missing', async () => {
    const result = await isolatedDoctor({
      exec: whichExec([]),
    });
    expect(byId(result, 'homebrew')?.status).toBe('fail');
    expect(byId(result, 'caddy')?.status).toBe('fail');
    expect(byId(result, 'dnsmasq')?.status).toBe('fail');
    expect(result.exitCode).toBe(1);
  });

  it('fails when /etc/resolver/sp is missing', async () => {
    const result = await isolatedDoctor();
    expect(byId(result, 'resolver')?.status).toBe('fail');
    expect(byId(result, 'resolver')?.message).toMatch(/missing/);
  });

  it('fails when resolver exists but does not point at 127.0.0.1', async () => {
    const files = new Map([[ISOLATED.resolverPath, 'nameserver 8.8.8.8\n']]);
    const result = await isolatedDoctor({ files });
    expect(byId(result, 'resolver')?.status).toBe('fail');
    expect(byId(result, 'resolver')?.message).toMatch(/does not point/);
  });

  it('warns when nothing listens on 443 or a non-caddy process owns it', async () => {
    const empty = await isolatedDoctor({
      exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'], {
        lsofError: Object.assign(new Error('no match'), { code: 1 }),
      }),
    });
    expect(byId(empty, 'port443')?.status).toBe('warn');
    expect(byId(empty, 'port443')?.message).toMatch(/Nothing listening/);

    const foreign = await isolatedDoctor({
      exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'], {
        lsofStdout:
          'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnginx 9 me 8u IPv6 0x1 0t0 TCP *:443 (LISTEN)\n',
      }),
    });
    expect(byId(foreign, 'port443')?.status).toBe('warn');
    expect(byId(foreign, 'port443')?.message).toMatch(/no caddy/);
  });

  it('warns when lsof is permission-denied (never sudo)', async () => {
    const calls = [];
    const err = Object.assign(new Error('Permission denied'), { code: 'EPERM' });
    const result = await isolatedDoctor({
      exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'], {
        calls,
        lsofError: err,
      }),
    });
    expect(byId(result, 'port443')?.status).toBe('warn');
    expect(byId(result, 'port443')?.message).toMatch(/permission denied/i);
    expect(calls.some((c) => c.file === 'sudo')).toBe(false);
  });

  it('warns when LaunchAgent is not installed', async () => {
    const result = await isolatedDoctor({
      exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'], {
        launchctlError: Object.assign(new Error('not loaded'), { code: 1 }),
      }),
    });
    expect(byId(result, 'autostart')?.status).toBe('warn');
    expect(byId(result, 'autostart')?.message).toMatch(/not installed/);
  });

  it('warns when no projects are linked and fails when a folder is missing', async () => {
    const none = await isolatedDoctor({
      files: new Map([
        [ISOLATED.projectsPath, JSON.stringify({ version: 1, projects: {} })],
      ]),
    });
    expect(byId(none, 'projects')?.status).toBe('warn');

    const missing = await isolatedDoctor({
      files: new Map([
        [
          ISOLATED.projectsPath,
          JSON.stringify({
            version: 1,
            projects: { 'gone.sp': { root: '/tmp/does-not-exist', origins: [] } },
          }),
        ],
      ]),
    });
    expect(byId(missing, 'projects')?.status).toBe('fail');
    expect(missing.exitCode).toBe(1);
  });

  it('always prints the Chrome Local Network Access hint', async () => {
    const result = await isolatedDoctor();
    expect(result.hints.some((h) => /Local Network Access/i.test(h))).toBe(
      true
    );
  });

  it('always prints the ?stagepass= opt-out hint (#33)', async () => {
    const result = await isolatedDoctor();
    expect(
      result.hints.some((h) => /data-stagepass-disable-url-param="true"/.test(h))
    ).toBe(true);
    expect(result.hints.some((h) => /sp\.connect/.test(h))).toBe(true);
    expect(result.hints.some((h) => /sp\.disconnect/.test(h))).toBe(true);
  });

  it('exits 0 when the only issues are warnings (LaunchAgent absent)', async () => {
    const root = makeSelfSignedCertificate({ cn: 'Caddy Local Authority' });
    const now = new Date(
      new Date(root.cert.validFrom).getTime() + 24 * 60 * 60 * 1000
    );
    const files = new Map([
      [ISOLATED.resolverPath, 'nameserver 127.0.0.1\n'],
      [ISOLATED.caddyfilePath, DOCTOR_CADDY],
      [
        ISOLATED.projectsPath,
        JSON.stringify({
          version: 1,
          projects: { 'demo.sp': { root: '/tmp/demo-site', origins: [] } },
        }),
      ],
      [ISOLATED.rootCaPath, root.pem],
    ]);
    const result = await isolatedDoctor({
      files,
      now,
      skipHandshake: true,
      exec: whichExec(['brew', 'caddy', 'php', 'php-fpm', 'dnsmasq'], {
        lsofStdout:
          'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\ncaddy 9 me 8u IPv6 0x1 0t0 TCP *:443 (LISTEN)\n',
        securityStdout: formatSecurityFindCertificate([root]),
        launchctlError: Object.assign(new Error('not loaded'), { code: 1 }),
      }),
      pathExists: async (p) => {
        if (p === '/tmp/demo-site') return true;
        if (p === ISOLATED.plistPath) return false;
        return files.has(p);
      },
    });
    expect(byId(result, 'autostart')?.status).toBe('warn');
    expect(result.summary.fail).toBe(0);
    expect(result.exitCode).toBe(0);
  });
});

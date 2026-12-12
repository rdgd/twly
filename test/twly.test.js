const twly = require('../index');
const stripAnsi = require('strip-ansi');
const constants = require('../constants');

function normalize (txt) {
  return stripAnsi(txt).trim();
}

test('Detects duplicate files', () => {
  return twly({ files: 'test/mocks/images/**.*', logLevel: 'TEST' })
    .then((report) => {
      let messages = report.messages;
      expect(messages.length).toBe(1);
      let message = normalize(messages[0]);
      expect(message).toContain('towelie.jpeg');
      expect(message).toContain('towelie-1.jpeg');
      expect(message).toContain('are IDENTICAL WTF !!!')
    });
});

test('Detects duplicates in a file', () => {
  return twly({ files: 'test/mocks/css/dribble.css', logLevel: 'TEST' })
    .then((report) => {
      let messages = report.messages;
      expect(messages.length).toBe(1);
      expect(normalize(messages[0])).toContain('dribble.css, repeats the following within the file:')
    });
});

test('Detects duplicates between files even when that matched content is duplicated WITHIN one of those files', () => {
  return twly({ files: 'test/mocks/css/*ibble.css', logLevel: 'TEST' })
    .then(report => {
      let messages = report.messages;
      expect(messages.length).toBe(2);
      let message1 = normalize(messages[0]);
      expect(message1).toContain('dribble.css, repeats the following within the file:');
      let message2 = normalize(messages[1]);
      expect(message2).toContain('dribble.css');
      expect(message2).toContain('fibble.css');
      expect(message2).toContain('repeat the following: ');
    });
});

test('Detects files with multiple duplicates of different blocks', () => {
  return twly({ files: 'test/mocks/css/foo.css', logLevel: 'TEST' })
    .then(report => {
      let messages = report.messages;
      let message = messages[0];
      expect(messages.length).toEqual(1);
      expect(messages[0]).toContain('1.)');
      expect(messages[0]).toContain('2.)');
    });
});

test('Does not carry state over between runs', () => {
  const opts = { files: 'test/mocks/css/foo.css', logLevel: 'TEST' };
  return twly(opts)
    .then(first => twly(opts).then(second => expect(second.summary).toEqual(first.summary)));
});

test('Resolves with an empty report when the glob matches nothing', () => {
  return twly({ files: 'test/mocks/nothing-here/*.zzz', logLevel: 'TEST' })
    .then(report => {
      expect(report.messages).toEqual([]);
      expect(report.pass).toBe(true);
    });
});

test('Compares score and threshold as numbers', () => {
  return twly({ files: 'test/mocks/css/*.css', logLevel: 'TEST', threshold: '9' })
    .then(report => expect(report.pass).toBe(true));
});

test('CLI rejects a number passed to -t', () => {
  const { spawnSync } = require('child_process');
  const result = spawnSync(process.execPath, [require.resolve('../index'), '-b', '-t', '90', 'test/mocks/css/foo.css'], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(stripAnsi(result.stderr)).toContain('use -T 90');
});

test('CLI analyzes every file when the shell expands the glob', () => {
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  const cssDir = 'test/mocks/css';
  const files = fs.readdirSync(cssDir).filter(f => f.endsWith('.css'));
  const result = spawnSync(process.execPath, [require.resolve('../index'), '-b', ...files], { cwd: cssDir, encoding: 'utf8' });
  const filesAnalyzed = stripAnsi(result.stdout).match(/│ 0\s+│ (\d+)/)[1];
  expect(Number(filesAnalyzed)).toBe(files.length);
});

test('CLI prints its version', () => {
  const { spawnSync } = require('child_process');
  const result = spawnSync(process.execPath, [require.resolve('../index'), '--version'], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe(require('../package.json').version);
});

test('Keeps blocks shared by different sets of files in separate messages', () => {
  return twly({ files: 'test/mocks/overlap/*.css', logLevel: 'TEST' })
    .then(report => {
      let messages = report.messages.map(normalize);
      expect(messages.length).toBe(2);
      let twoFiles = messages.find(m => !m.includes('c.css'));
      let threeFiles = messages.find(m => m.includes('c.css'));
      expect(twoFiles).toContain('.x {');
      expect(twoFiles).not.toContain('.y {');
      expect(threeFiles).toContain('a.css');
      expect(threeFiles).toContain('b.css');
      expect(threeFiles).toContain('.y {');
    });
});

test('CLI reports a missing config file', () => {
  const { spawnSync } = require('child_process');
  const result = spawnSync(process.execPath, [require.resolve('../index'), '-b', '-t', 'test/missing.trc', 'test/mocks/css/foo.css'], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(stripAnsi(result.stderr)).toContain('file not found');
});

test('Lists identical files in the blocks their twin shares with other files', () => {
  return twly({ files: 'test/mocks/identical/*.css', logLevel: 'TEST' })
    .then(report => {
      let messages = report.messages.map(normalize);
      expect(messages.length).toBe(2);
      let shared = messages.find(m => m.includes('repeat the following'));
      expect(shared).toContain('file1.css');
      expect(shared).toContain('file2.css');
      expect(shared).toContain('file3.css');
      expect(messages.find(m => m.includes('IDENTICAL'))).toBeDefined();
    });
});

const posixTest = process.platform === 'win32' ? test.skip : test;

posixTest('Reads more files than the open file limit allows at once', () => {
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twly-emfile-'));
  try {
    for (let i = 0; i < 1000; i++) { fs.writeFileSync(path.join(dir, `f${i}.txt`), `line ${i}\n`); }
    const script = `ulimit -Sn 128 && ulimit -Hn 128 && exec "${process.execPath}" "${require.resolve('../index')}" -b '*.txt'`;
    const result = spawnSync('sh', ['-c', script], { cwd: dir, encoding: 'utf8' });
    expect(result.stderr).not.toContain('EMFILE');
    expect(stripAnsi(result.stdout)).toMatch(/│ 0\s+│ 1000\s/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Files ignored by git', () => {
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twly-gitignore-'));
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.mkdirSync(path.join(dir, 'dist'));
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n');
    fs.writeFileSync(path.join(dir, 'sub', '.gitignore'), 'secret.css\n');
    ['dist/built.js', 'kept.js', 'sub/secret.css', 'sub/kept.css'].forEach(f => fs.writeFileSync(path.join(dir, f), `${f}\n`));
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const filesAnalyzed = args => {
    const result = spawnSync(process.execPath, [require.resolve('../index'), '-b', ...args], { cwd: dir, encoding: 'utf8' });
    return Number(stripAnsi(result.stdout).match(/│ 0\s+│ (\d+)/)[1]);
  };

  test('are skipped by default, including nested .gitignore files', () => {
    expect(filesAnalyzed([])).toBe(2);
  });

  test('are analyzed with --no-gitignore', () => {
    expect(filesAnalyzed(['--no-gitignore'])).toBe(4);
  });
});

describe('Targets', () => {
  test('each target from the config file gets its own report and settings', () => {
    return twly({ trc: 'test/targets.trc', logLevel: 'TEST' })
      .then(reports => {
        expect(reports.length).toBe(2);
        expect(reports[0].summary['Files Analyzed']).toBe(6);
        expect(reports[0].threshold).toBe(50);
        expect(reports[0].pass).toBe(true);
        expect(reports[1].summary['Files Analyzed']).toBe(3);
        expect(reports[1].threshold).toBe(95);
        expect(reports[1].pass).toBe(false);
      });
  });

  test('files passed at runtime override targets from the config file', () => {
    return twly({ trc: 'test/targets.trc', files: 'test/mocks/css/foo.css', logLevel: 'TEST' })
      .then(report => expect(report.summary['Files Analyzed']).toBe(1));
  });

  test('a target without files is rejected', () => {
    return expect(twly({ targets: [{ threshold: 50 }], logLevel: 'TEST' })).rejects.toThrow('"files"');
  });

  test('CLI fails when any --target fails', () => {
    const { spawnSync } = require('child_process');
    const result = spawnSync(process.execPath, [require.resolve('../index'), '-b', '--target', 'test/mocks/css/*.css', '--target', 'test/mocks/images/*'], { encoding: 'utf8' });
    const out = stripAnsi(result.stdout);
    expect(out).toContain('Target: test/mocks/css/*.css');
    expect(out).toContain('Target: test/mocks/images/*');
    expect(out).toContain('1 of 2 targets failed their threshold');
    expect(result.status).toBe(1);
  });
});

test('Counts every file in each group of identical files', () => {
  return twly({ files: 'test/mocks/identical-groups/*.txt', logLevel: 'TEST' })
    .then(report => {
      expect(report.messages.length).toBe(2);
      expect(report.summary['Duplicate Files']).toBe(5);
    });
});

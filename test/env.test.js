import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeEnvFile, loadEnv, parseEnv } from '../src/env.js';

test('parseEnv 处理注释、引号、空值和 export 前缀', () => {
  const text = [
    '# 注释',
    '',
    'ANTHROPIC_API_KEY=abc-123',
    '  PORT = 5174  ',
    'EMPTY=',
    'QUOTED="has # hash and spaces " # 注释',
    "SINGLE='x=y'",
    'INLINE=value # 注释',
    'HASH=no#comment',
    'export EXPORTED=yes',
    '# COMMENTED=no',
    'not a valid line',
    '1BAD=no',
  ].join('\r\n');
  assert.deepEqual(parseEnv(text), {
    ANTHROPIC_API_KEY: 'abc-123',
    PORT: '5174',
    EMPTY: '',
    QUOTED: 'has # hash and spaces ',
    SINGLE: 'x=y',
    INLINE: 'value',
    HASH: 'no#comment',
    EXPORTED: 'yes',
  });
});

test('decodeEnvFile 兼容带 BOM 的 UTF-8 和 PowerShell 写出的 UTF-16', () => {
  const text = 'KEY=值\r\n';
  assert.equal(decodeEnvFile(Buffer.from(text, 'utf8')), text);
  assert.equal(decodeEnvFile(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])), text);
  assert.equal(decodeEnvFile(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])), text);
  assert.equal(decodeEnvFile(Buffer.alloc(0)), '');
});

test('loadEnv 不覆盖已有的环境变量，文件不存在时不报错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tsm-env-'));
  try {
    const file = join(dir, '.env');
    assert.deepEqual(loadEnv(file, {}), { found: false, applied: [], kept: [] });

    // 带 BOM 的文件：第一行的变量名不能被 BOM 污染。
    // 留空的项不算设置，不会出现在 applied 里。
    writeFileSync(file, '\ufeffANTHROPIC_API_KEY=from-file\nPORT=6000\nSAME=1\nHOST=0.0.0.0\nANALYSIS_MODEL=\n', 'utf8');
    const env = { PORT: '5173', SAME: '1' };
    const result = loadEnv(file, env);
    assert.deepEqual(result, { found: true, applied: ['ANTHROPIC_API_KEY', 'HOST'], kept: ['PORT'] });
    assert.deepEqual(env, { PORT: '5173', SAME: '1', ANTHROPIC_API_KEY: 'from-file', HOST: '0.0.0.0' });
    assert.ok(!JSON.stringify(result).includes('from-file'), '返回值里不能带变量的值');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

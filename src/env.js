// 从 .env 文件读取环境变量（API 密钥等），不依赖第三方库。
// 系统里已经设置的环境变量优先，.env 只补上没有设置的那些。
import { readFileSync } from 'node:fs';

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const QUOTED = /^(["'])(.*)\1\s*(?:#.*)?$/;

/** Windows 上常见两种编码：PowerShell 的 > 重定向写出 UTF-16，Out-File -Encoding utf8 和旧版记事本会加 BOM。 */
export function decodeEnvFile(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  const text = buffer.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** 解析 KEY=VALUE 格式：支持 # 注释、空行、可选的引号和 export 前缀。 */
export function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = ASSIGNMENT.exec(line);
    if (!match) continue;
    const raw = match[2].trim();
    const quoted = QUOTED.exec(raw);
    // 没加引号的值，空格加 # 之后的内容算注释。
    values[match[1]] = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '').trim();
  }
  return values;
}

/**
 * @param {string} file .env 文件路径；文件不存在不算错误
 * @param {Record<string, string | undefined>} [env]
 * @returns {{found: boolean, applied: string[], kept: string[]}} 只返回变量名，不返回值，方便安全地写进日志
 */
export function loadEnv(file, env = process.env) {
  let buffer;
  try {
    buffer = readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return { found: false, applied: [], kept: [] };
    throw error;
  }
  const applied = [];
  const kept = [];
  for (const [key, value] of Object.entries(parseEnv(decodeEnvFile(buffer)))) {
    // 模板里留空的项（例如还没填的密钥）等于没有设置。
    if (value === '') continue;
    if (env[key] === undefined) {
      env[key] = value;
      applied.push(key);
    } else if (env[key] !== value) {
      kept.push(key);
    }
  }
  return { found: true, applied, kept };
}

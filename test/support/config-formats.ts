// Strict readers for the config formats Settings' "Connect your agents" hands
// people (test/web/connect-agents.test.ts): a shell command split into words
// as a POSIX shell splits it, and the parts of TOML and YAML those setups use.
// Each throws on anything outside what it knows, so a setup that leans on a
// rule they don't model fails here rather than passing by accident.

/** Splits one command line into words: spaces separate, quotes group, a backslash escapes. Throws on shell syntax a pasted command shouldn't carry. */
export function shellWords(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (char === " ") {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
      continue;
    }
    inWord = true;
    if (char === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new Error(`unclosed ' in: ${line}`);
      word += line.slice(i + 1, end);
      i = end;
    } else if (char === '"') {
      let j = i + 1;
      for (; j < line.length && line.charAt(j) !== '"'; j += 1) {
        const inner = line.charAt(j);
        if (inner === "\\" && /["\\$`]/.test(line.charAt(j + 1))) {
          word += line.charAt(j + 1);
          j += 1;
        } else if (inner === "$" || inner === "`") {
          throw new Error(`an unescaped ${inner} inside quotes would expand: ${line}`);
        } else {
          word += inner;
        }
      }
      if (j >= line.length) throw new Error(`unclosed " in: ${line}`);
      i = j;
    } else if (char === "\\") {
      word += line.charAt(i + 1);
      i += 1;
    } else if (/[|&;<>()$`*?[\]{}~#!\n\t]/.test(char)) {
      throw new Error(`shell syntax ${JSON.stringify(char)} outside quotes: ${line}`);
    } else {
      word += char;
    }
  }
  if (inWord) words.push(word);
  return words;
}

type Table = Record<string, unknown>;

function tomlBasicString(text: string): { value: string; rest: string } {
  if (!text.startsWith('"')) throw new Error(`expected a "string": ${text}`);
  let value = "";
  for (let i = 1; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === '"') return { value, rest: text.slice(i + 1).trimStart() };
    if (char === "\\") {
      const next = text.charAt(i + 1);
      if (next !== '"' && next !== "\\") throw new Error(`escape \\${next} isn't one these setups use: ${text}`);
      value += next;
      i += 1;
    } else {
      value += char;
    }
  }
  throw new Error(`unclosed string: ${text}`);
}

function tomlValue(text: string): { value: unknown; rest: string } {
  if (text.startsWith('"')) return tomlBasicString(text);
  if (text.startsWith("[")) {
    const items: string[] = [];
    let rest = text.slice(1).trimStart();
    while (!rest.startsWith("]")) {
      const item = tomlBasicString(rest);
      items.push(item.value);
      rest = item.rest;
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith("]")) throw new Error(`expected , or ] in an array: ${text}`);
    }
    return { value: items, rest: rest.slice(1).trimStart() };
  }
  if (text.startsWith("{")) {
    const table: Table = {};
    let rest = text.slice(1).trimStart();
    while (!rest.startsWith("}")) {
      const key = /^([A-Za-z0-9_-]+)\s*=\s*/.exec(rest);
      if (!key?.[1]) throw new Error(`expected key = in an inline table: ${text}`);
      if (key[1] in table) throw new Error(`key ${key[1]} twice`);
      const item = tomlBasicString(rest.slice(key[0].length));
      table[key[1]] = item.value;
      rest = item.rest;
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith("}")) throw new Error(`expected , or } in an inline table: ${text}`);
    }
    return { value: table, rest: rest.slice(1).trimStart() };
  }
  throw new Error(`a value these setups don't use: ${text}`);
}

/** Reads TOML's tables, `key = "string"`, arrays of strings and inline tables of strings. */
export function parseToml(text: string): Table {
  const root: Table = {};
  let current = root;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const header = /^\[([A-Za-z0-9_.-]+)\]$/.exec(line);
    if (header?.[1]) {
      current = root;
      for (const part of header[1].split(".")) {
        const next = current[part] ?? {};
        if (typeof next !== "object" || Array.isArray(next)) throw new Error(`table ${header[1]} clashes with a value`);
        current[part] = next;
        current = next as Table;
      }
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!pair?.[1] || pair[2] === undefined) throw new Error(`a line TOML wouldn't read: ${raw}`);
    if (pair[1] in current) throw new Error(`key ${pair[1]} twice`);
    const { value, rest } = tomlValue(pair[2]);
    if (rest) throw new Error(`text after the value: ${raw}`);
    current[pair[1]] = value;
  }
  return root;
}

function yamlScalar(text: string): unknown {
  if (text.startsWith('"')) return JSON.parse(text) as unknown;
  if (text === "true" || text === "false") return text === "true";
  if (/^\d+$/.test(text)) return Number(text);
  if (/^[A-Za-z][A-Za-z0-9_.-]*$/.test(text)) return text;
  throw new Error(`a scalar these setups don't use: ${text}`);
}

interface YamlLine {
  indent: number;
  text: string;
}

function yamlNode(lines: YamlLine[], start: number, indent: number): { value: unknown; next: number } {
  const first = lines[start];
  if (!first || first.indent !== indent) throw new Error(`expected a block at indent ${indent}`);
  if (first.text.startsWith("- ")) {
    const items: unknown[] = [];
    let i = start;
    for (; lines[i]?.indent === indent && lines[i]?.text.startsWith("- "); i += 1) items.push(yamlScalar(lines[i]?.text.slice(2) ?? ""));
    return { value: items, next: i };
  }
  const map: Table = {};
  let i = start;
  while (i < lines.length && lines[i]?.indent === indent) {
    const line = lines[i]?.text ?? "";
    const pair = /^([A-Za-z0-9_]+):(?: (.+))?$/.exec(line);
    if (!pair?.[1]) throw new Error(`a line YAML wouldn't read here: ${line}`);
    if (pair[1] in map) throw new Error(`key ${pair[1]} twice`);
    if (pair[2] !== undefined) {
      map[pair[1]] = yamlScalar(pair[2]);
      i += 1;
      continue;
    }
    const child = lines[i + 1];
    if (!child || child.indent <= indent) throw new Error(`key ${pair[1]} has no value`);
    const node = yamlNode(lines, i + 1, child.indent);
    map[pair[1]] = node.value;
    i = node.next;
  }
  const after = lines[i];
  if (after && after.indent > indent) throw new Error(`a line indented further than its block: ${after.text}`);
  return { value: map, next: i };
}

/** Reads YAML's block mappings and sequences, with quoted strings, booleans, numbers and plain words. */
export function parseYaml(text: string): Table {
  if (text.includes("\t")) throw new Error("YAML can't indent with tabs");
  const lines = text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const indent = line.length - line.trimStart().length;
      if (indent % 2) throw new Error(`an odd indent: ${line}`);
      return { indent, text: line.trim() };
    });
  const { value, next } = yamlNode(lines, 0, 0);
  if (next !== lines.length) throw new Error("lines after the document");
  return value as Table;
}

/** Reads an app form's fields: `Field: value` lines, and the KEY=VALUE lines under a field that ends its line with a colon. */
export function parseForm(text: string): { fields: Record<string, string>; env: Record<string, string> } {
  const fields: Record<string, string> = {};
  const env: Record<string, string> = {};
  let inEnv = false;
  for (const line of text.split("\n")) {
    const field = /^([A-Z][A-Za-z ]+):(?: (.*))?$/.exec(line);
    if (field?.[1] && !inEnv) {
      if (field[2] === undefined) inEnv = true;
      else fields[field[1]] = field[2];
      continue;
    }
    const pair = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!inEnv || !pair?.[1] || pair[2] === undefined) throw new Error(`a line the form wouldn't take: ${line}`);
    env[pair[1]] = pair[2];
  }
  return { fields, env };
}
